const express = require('express');
const { getSupabaseAdmin } = require('../config/supabase');
const { ensureStudentSession } = require('../middleware/studentSession');
const { requireTeacher } = require('../middleware/teacherAuth');

const router = express.Router();

// Get active (or latest) poll + vote counts for a lecture
router.get('/:lectureId/active', ensureStudentSession, async (req, res) => {
  try {
    const { lectureId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: poll } = await admin
      .from('polls')
      .select('*')
      .eq('lecture_id', lectureId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!poll) return res.json({ poll: null });

    const { data: votes } = await admin
      .from('poll_votes')
      .select('option_index, session_hash')
      .eq('poll_id', poll.id);

    const counts = (poll.options || []).map((_, idx) =>
      (votes || []).filter((v) => v.option_index === idx).length
    );

    const myVote = (votes || []).find((v) => v.session_hash === req.studentSessionHash);

    res.json({
      poll: {
        ...poll,
        counts,
        totalVotes: (votes || []).length,
        myOptionIndex: myVote ? myVote.option_index : null,
      },
    });
  } catch (err) {
    console.error('Get active poll error:', err);
    res.status(500).json({ error: 'Failed to load poll.' });
  }
});

// Teacher launches a 10s Check-In or 1-Click AI Micro-Quiz
router.post('/:lectureId', requireTeacher, async (req, res) => {
  try {
    const { lectureId } = req.params;
    const { poll_type, question, options, correct_index, duration_seconds } = req.body;
    const admin = getSupabaseAdmin();

    // Verify ownership
    const { data: lec } = await admin
      .from('lectures')
      .select('id')
      .eq('id', lectureId)
      .eq('teacher_id', req.teacher.id)
      .single();

    if (!lec) return res.status(403).json({ error: 'Not authorized.' });

    // Close any previous active polls in this lecture
    await admin.from('polls').update({ is_active: false }).eq('lecture_id', lectureId).eq('is_active', true);

    const duration = Math.min(Math.max(Number(duration_seconds) || 15, 5), 120);
    const expiresAt = new Date(Date.now() + duration * 1000).toISOString();

    const { data: poll, error } = await admin
      .from('polls')
      .insert({
        lecture_id: lectureId,
        poll_type: poll_type === 'ai_quiz' ? 'ai_quiz' : 'quick_checkin',
        question: question || 'Ready to move on to the next topic?',
        options: Array.isArray(options) && options.length >= 2 ? options : ['Yes, crystal clear!', 'Need one more example'],
        correct_index: Number.isInteger(correct_index) ? correct_index : null,
        is_active: true,
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ poll });
  } catch (err) {
    console.error('Launch poll error:', err);
    res.status(500).json({ error: 'Failed to launch poll.' });
  }
});

// Teacher closes the active poll
router.post('/:pollId/close', requireTeacher, async (req, res) => {
  try {
    const { pollId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: poll, error } = await admin
      .from('polls')
      .update({ is_active: false })
      .eq('id', pollId)
      .select()
      .single();

    if (error) throw error;
    res.json({ poll });
  } catch (err) {
    console.error('Close poll error:', err);
    res.status(500).json({ error: 'Failed to close poll.' });
  }
});

// Student votes in a poll
router.post('/:pollId/vote', ensureStudentSession, async (req, res) => {
  try {
    const { pollId } = req.params;
    const optionIndex = Number(req.body.option_index);
    const sessionHash = req.studentSessionHash;

    if (!Number.isInteger(optionIndex) || optionIndex < 0) {
      return res.status(400).json({ error: 'Invalid option selected.' });
    }

    const admin = getSupabaseAdmin();
    const { error } = await admin.from('poll_votes').upsert(
      {
        poll_id: pollId,
        option_index: optionIndex,
        session_hash: sessionHash,
      },
      { onConflict: 'poll_id,session_hash' }
    );

    if (error) throw error;
    res.json({ voted: true, option_index: optionIndex });
  } catch (err) {
    console.error('Poll vote error:', err);
    res.status(500).json({ error: 'Failed to submit vote.' });
  }
});

module.exports = router;
