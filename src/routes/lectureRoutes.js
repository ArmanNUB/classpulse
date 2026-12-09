const express = require('express');
const multer = require('multer');
const { getSupabaseAdmin } = require('../config/supabase');
const { requireTeacher } = require('../middleware/teacherAuth');
const { ensureStudentSession } = require('../middleware/studentSession');
const { extractTopicsAndQuizzes } = require('../services/aiLectureParser');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 }, // 4 MB limit for serverless memory upload
});

function generateRoomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

// List all lectures for the logged-in teacher
router.get('/', requireTeacher, async (req, res) => {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('lectures')
      .select('id, room_code, title, status, total_slides, current_slide, created_at')
      .eq('teacher_id', req.teacher.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json({ lectures: data || [] });
  } catch (err) {
    console.error('List lectures error:', err);
    res.status(500).json({ error: 'Failed to load lectures.' });
  }
});

// 1-Minute Setup: Upload PDF -> Store in Supabase Storage -> Extract Topics & AI Quizzes
router.post('/', requireTeacher, upload.single('pdf'), async (req, res) => {
  try {
    const title = (req.body.title || '').trim() || 'Untitled Lecture';
    const admin = getSupabaseAdmin();

    let pdfUrl = null;
    let totalSlides = 1;
    let usedAi = false;
    let usedVisionOcr = false;
    let extractedTopics = [
      {
        order_index: 1,
        title: `${title} — Introduction`,
        start_slide: 1,
        end_slide: 1,
        micro_quiz: {
          question: `Ready to begin "${title}"?`,
          options: ['Yes, let us start!', 'Need a quick recap first', 'Looking forward to examples', 'All clear'],
          correct_index: 0,
        },
      },
    ];

    if (req.file) {
      const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `pdfs/${req.teacher.id}/${Date.now()}_${safeName}`;

      const { error: uploadError } = await admin.storage
        .from('lecture-assets')
        .upload(storagePath, req.file.buffer, {
          contentType: 'application/pdf',
          upsert: false,
        });

      if (!uploadError) {
        const { data: pub } = admin.storage.from('lecture-assets').getPublicUrl(storagePath);
        pdfUrl = pub.publicUrl;
      }

      const parsed = await extractTopicsAndQuizzes(req.file.buffer, title);
      totalSlides = parsed.totalSlides;
      usedAi = parsed.usedAi;
      usedVisionOcr = parsed.usedVisionOcr;
      if (parsed.topics.length > 0) {
        extractedTopics = parsed.topics;
      }
    }

    // Generate unique 6-digit room code
    let roomCode = generateRoomCode();
    for (let i = 0; i < 5; i++) {
      const { data: exists } = await admin.from('lectures').select('id').eq('room_code', roomCode).maybeSingle();
      if (!exists) break;
      roomCode = generateRoomCode();
    }

    const { data: lecture, error: lecErr } = await admin
      .from('lectures')
      .insert({
        teacher_id: req.teacher.id,
        room_code: roomCode,
        title,
        pdf_url: pdfUrl,
        total_slides: totalSlides,
        current_slide: 1,
        status: 'live',
      })
      .select()
      .single();

    if (lecErr) throw lecErr;

    const topicRows = extractedTopics.map((t) => ({
      lecture_id: lecture.id,
      order_index: t.order_index,
      title: t.title,
      start_slide: t.start_slide,
      end_slide: t.end_slide,
      micro_quiz: t.micro_quiz,
    }));

    const { data: insertedTopics, error: topErr } = await admin
      .from('topics')
      .insert(topicRows)
      .select()
      .order('order_index', { ascending: true });

    if (topErr) throw topErr;

    if (insertedTopics?.length > 0) {
      await admin
        .from('lectures')
        .update({ current_topic_id: insertedTopics[0].id })
        .eq('id', lecture.id);
      lecture.current_topic_id = insertedTopics[0].id;
    }

    res.status(201).json({
      lecture,
      topics: insertedTopics || [],
      usedAi,
      usedVisionOcr,
    });
  } catch (err) {
    console.error('Create lecture error:', err);
    res.status(500).json({ error: 'Failed to create lecture session.' });
  }
});

// Public / Student 3-second join by 6-digit room code
router.get('/join/:code', ensureStudentSession, async (req, res) => {
  try {
    const code = String(req.params.code || '').trim();
    const admin = getSupabaseAdmin();

    const { data: lecture, error } = await admin
      .from('lectures')
      .select('id, room_code, title, pdf_url, total_slides, current_slide, current_topic_id, spotlight_question_id, status, confusion_reset_at')
      .eq('room_code', code)
      .maybeSingle();

    if (error) throw error;
    if (!lecture) {
      return res.status(404).json({ error: 'Invalid room code. Please check with your teacher.' });
    }

    const { data: topics } = await admin
      .from('topics')
      .select('id, order_index, title, start_slide, end_slide, micro_quiz')
      .eq('lecture_id', lecture.id)
      .order('order_index', { ascending: true });

    res.json({ lecture, topics: topics || [] });
  } catch (err) {
    console.error('Join lecture error:', err);
    res.status(500).json({ error: 'Failed to join lecture.' });
  }
});

// Decoupled Privacy-Safe Attendance Check-in (NO link to session_hash!)
router.post('/:id/attendance', ensureStudentSession, async (req, res) => {
  try {
    const { id } = req.params;
    const studentRoll = String(req.body.student_roll || '').trim().slice(0, 50);
    const studentName = String(req.body.student_name || '').trim().slice(0, 100);

    if (!studentRoll) {
      return res.status(400).json({ error: 'Student ID / Roll is required.' });
    }

    const admin = getSupabaseAdmin();
    const { error } = await admin
      .from('attendance')
      .upsert(
        {
          lecture_id: id,
          student_roll: studentRoll,
          student_name: studentName || null,
        },
        { onConflict: 'lecture_id,student_roll' }
      );

    if (error) throw error;
    res.json({ recorded: true, message: 'Attendance recorded! Your questions remain 100% anonymous.' });
  } catch (err) {
    console.error('Attendance error:', err);
    res.status(500).json({ error: 'Failed to record attendance.' });
  }
});

// Teacher updates current slide, topic, spotlight question, or ends class
router.patch('/:id/state', requireTeacher, async (req, res) => {
  try {
    const { id } = req.params;
    const { current_slide, current_topic_id, spotlight_question_id, status } = req.body;

    const updates = {};
    if (Number.isInteger(current_slide)) updates.current_slide = current_slide;
    if (current_topic_id !== undefined) updates.current_topic_id = current_topic_id;
    if (spotlight_question_id !== undefined) updates.spotlight_question_id = spotlight_question_id;
    if (status === 'live' || status === 'ended') updates.status = status;

    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('lectures')
      .update(updates)
      .eq('id', id)
      .eq('teacher_id', req.teacher.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ lecture: data });
  } catch (err) {
    console.error('Update lecture state error:', err);
    res.status(500).json({ error: 'Failed to update lecture state.' });
  }
});

module.exports = router;
