const express = require('express');
const multer = require('multer');
const { getSupabaseAdmin } = require('../config/supabase');
const { ensureStudentSession } = require('../middleware/studentSession');
const { requireTeacher } = require('../middleware/teacherAuth');
const { containsProfanity, checkCooldown, isSessionMuted } = require('../middleware/moderation');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
});

// List questions (with answers) for a lecture, sorted by upvotes
router.get('/:lectureId', ensureStudentSession, async (req, res) => {
  try {
    const { lectureId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: questions, error } = await admin
      .from('questions')
      .select(`
        id, lecture_id, topic_id, slide_number, content, image_url, upvote_count, status, created_at,
        answers (id, content, author_type, is_verified, created_at)
      `)
      .eq('lecture_id', lectureId)
      .neq('status', 'hidden')
      .order('upvote_count', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Mark which questions this anonymous student already upvoted
    const { data: myUpvotes } = await admin
      .from('question_upvotes')
      .select('question_id')
      .eq('session_hash', req.studentSessionHash);

    const upvotedSet = new Set((myUpvotes || []).map((u) => u.question_id));

    const enriched = (questions || []).map((q) => ({
      ...q,
      has_upvoted: upvotedSet.has(q.id),
      answers: (q.answers || []).sort((a, b) => new Date(a.created_at) - new Date(b.created_at)),
    }));

    res.json({ questions: enriched });
  } catch (err) {
    console.error('List questions error:', err);
    res.status(500).json({ error: 'Failed to load questions.' });
  }
});

// Submit a new anonymous question (with optional photo)
router.post('/:lectureId', ensureStudentSession, upload.single('image'), async (req, res) => {
  try {
    const { lectureId } = req.params;
    const content = String(req.body.content || '').trim();
    const sessionHash = req.studentSessionHash;

    if (!content || content.length < 3) {
      return res.status(400).json({ error: 'Please enter a clear question (at least 3 characters).' });
    }
    if (content.length > 500) {
      return res.status(400).json({ error: 'Question must be under 500 characters.' });
    }
    if (containsProfanity(content)) {
      return res.status(400).json({ error: 'Your message was flagged by the classroom filter. Please rephrase respectfully.' });
    }

    const cooldown = checkCooldown('question', sessionHash, lectureId, 15 * 1000);
    if (!cooldown.allowed) {
      return res.status(429).json({ error: `Please wait ${cooldown.waitSeconds}s before asking another question.` });
    }

    const muted = await isSessionMuted(lectureId, sessionHash);
    if (muted) {
      // Shadow-mute: pretend it succeeded without posting publicly
      return res.status(201).json({
        question: {
          id: 'muted-local',
          content,
          upvote_count: 1,
          status: 'open',
          answers: [],
          created_at: new Date().toISOString(),
        },
      });
    }

    const admin = getSupabaseAdmin();
    const { data: lecture } = await admin
      .from('lectures')
      .select('id, current_slide, current_topic_id, status')
      .eq('id', lectureId)
      .single();

    if (!lecture || lecture.status !== 'live') {
      return res.status(400).json({ error: 'Lecture has ended.' });
    }

    let imageUrl = null;
    if (req.file) {
      const ext = req.file.mimetype === 'image/png' ? 'png' : 'jpg';
      const storagePath = `doubts/${lectureId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await admin.storage
        .from('lecture-assets')
        .upload(storagePath, req.file.buffer, { contentType: req.file.mimetype });

      if (!upErr) {
        const { data: pub } = admin.storage.from('lecture-assets').getPublicUrl(storagePath);
        imageUrl = pub.publicUrl;
      }
    }

    const { data: question, error } = await admin
      .from('questions')
      .insert({
        lecture_id: lectureId,
        topic_id: lecture.current_topic_id,
        slide_number: lecture.current_slide || 1,
        content,
        image_url: imageUrl,
        session_hash: sessionHash,
        upvote_count: 1,
      })
      .select()
      .single();

    if (error) throw error;

    await admin.from('question_upvotes').insert({
      question_id: question.id,
      session_hash: sessionHash,
    });

    res.status(201).json({ question: { ...question, answers: [], has_upvoted: true } });
  } catch (err) {
    console.error('Post question error:', err);
    res.status(500).json({ error: 'Failed to submit question.' });
  }
});

// Upvote a question (1 phone = 1 upvote)
router.post('/:questionId/upvote', ensureStudentSession, async (req, res) => {
  try {
    const { questionId } = req.params;
    const sessionHash = req.studentSessionHash;
    const admin = getSupabaseAdmin();

    const { data: existing } = await admin
      .from('question_upvotes')
      .select('id')
      .eq('question_id', questionId)
      .eq('session_hash', sessionHash)
      .maybeSingle();

    if (existing) {
      return res.json({ alreadyUpvoted: true });
    }

    const { error: insertErr } = await admin.from('question_upvotes').insert({
      question_id: questionId,
      session_hash: sessionHash,
    });
    if (insertErr) throw insertErr;

    const { count } = await admin
      .from('question_upvotes')
      .select('*', { count: 'exact', head: true })
      .eq('question_id', questionId);

    const { data: updated, error: updErr } = await admin
      .from('questions')
      .update({ upvote_count: count || 1 })
      .eq('id', questionId)
      .select()
      .single();

    if (updErr) throw updErr;
    res.json({ question: updated, alreadyUpvoted: false });
  } catch (err) {
    console.error('Upvote error:', err);
    res.status(500).json({ error: 'Failed to upvote question.' });
  }
});

// Peer Micro-Answer (by a classmate)
router.post('/:questionId/peer-reply', ensureStudentSession, async (req, res) => {
  try {
    const { questionId } = req.params;
    const content = String(req.body.content || '').trim();
    if (!content || content.length < 2) {
      return res.status(400).json({ error: 'Reply cannot be empty.' });
    }
    if (containsProfanity(content)) {
      return res.status(400).json({ error: 'Reply flagged by profanity filter.' });
    }

    const admin = getSupabaseAdmin();
    const { data: q } = await admin.from('questions').select('lecture_id').eq('id', questionId).single();
    if (!q) return res.status(404).json({ error: 'Question not found.' });

    const muted = await isSessionMuted(q.lecture_id, req.studentSessionHash);
    if (muted) {
      return res.status(201).json({ answer: { id: 'muted-local', content, author_type: 'peer', is_verified: false } });
    }

    const { data: answer, error } = await admin
      .from('answers')
      .insert({
        question_id: questionId,
        content: content.slice(0, 500),
        author_type: 'peer',
        is_verified: false,
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ answer });
  } catch (err) {
    console.error('Peer reply error:', err);
    res.status(500).json({ error: 'Failed to post reply.' });
  }
});

// Teacher Zero-Typing Answer (Mic-to-Text, Typed, or "Discussed in Class")
router.post('/:questionId/teacher-answer', requireTeacher, async (req, res) => {
  try {
    const { questionId } = req.params;
    const { content, author_type, mark_discussed } = req.body;
    const admin = getSupabaseAdmin();

    const { data: question } = await admin
      .from('questions')
      .select('id, lecture_id')
      .eq('id', questionId)
      .single();

    if (!question) return res.status(404).json({ error: 'Question not found.' });

    // Verify lecture ownership
    const { data: lec } = await admin
      .from('lectures')
      .select('id')
      .eq('id', question.lecture_id)
      .eq('teacher_id', req.teacher.id)
      .single();

    if (!lec) return res.status(403).json({ error: 'Not authorized for this lecture.' });

    let createdAnswer = null;
    if (content && String(content).trim()) {
      const { data: ans, error: ansErr } = await admin
        .from('answers')
        .insert({
          question_id: questionId,
          content: String(content).trim(),
          author_type: author_type === 'teacher_mic' ? 'teacher_mic' : 'teacher_text',
          is_verified: true,
        })
        .select()
        .single();
      if (ansErr) throw ansErr;
      createdAnswer = ans;
    }

    const nextStatus = mark_discussed && !createdAnswer ? 'discussed' : 'answered';
    const { data: updatedQ } = await admin
      .from('questions')
      .update({ status: nextStatus })
      .eq('id', questionId)
      .select()
      .single();

    res.json({ question: updatedQ, answer: createdAnswer });
  } catch (err) {
    console.error('Teacher answer error:', err);
    res.status(500).json({ error: 'Failed to save answer.' });
  }
});

// Teacher verifies a Peer Micro-Answer
router.post('/answers/:answerId/verify', requireTeacher, async (req, res) => {
  try {
    const { answerId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: answer, error } = await admin
      .from('answers')
      .update({ is_verified: true })
      .eq('id', answerId)
      .select()
      .single();

    if (error) throw error;

    await admin.from('questions').update({ status: 'answered' }).eq('id', answer.question_id);
    res.json({ answer });
  } catch (err) {
    console.error('Verify answer error:', err);
    res.status(500).json({ error: 'Failed to verify answer.' });
  }
});

// Teacher hides a spam question & shadow-mutes the sender
router.post('/:questionId/shadow-mute', requireTeacher, async (req, res) => {
  try {
    const { questionId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: q } = await admin
      .from('questions')
      .select('id, lecture_id, session_hash')
      .eq('id', questionId)
      .single();

    if (!q) return res.status(404).json({ error: 'Question not found.' });

    await admin.from('questions').update({ status: 'hidden' }).eq('id', questionId);
    await admin.from('muted_sessions').upsert(
      { lecture_id: q.lecture_id, session_hash: q.session_hash },
      { onConflict: 'lecture_id,session_hash' }
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('Shadow mute error:', err);
    res.status(500).json({ error: 'Failed to mute user.' });
  }
});

module.exports = router;
