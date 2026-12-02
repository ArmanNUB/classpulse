const express = require('express');
const { getSupabaseAdmin } = require('../config/supabase');
const { ensureStudentSession } = require('../middleware/studentSession');
const { requireTeacher } = require('../middleware/teacherAuth');
const { checkCooldown, isSessionMuted } = require('../middleware/moderation');

const router = express.Router();

// Time window for active confusion (3 minutes)
const DECAY_MS = 3 * 60 * 1000;

async function getActiveConfusionCount(admin, lectureId, confusionResetAt) {
  const decayCutoff = new Date(Date.now() - DECAY_MS);
  const resetDate = confusionResetAt ? new Date(confusionResetAt) : new Date(0);
  const effectiveSince = decayCutoff > resetDate ? decayCutoff : resetDate;

  const { data, error } = await admin
    .from('confusion_logs')
    .select('session_hash')
    .eq('lecture_id', lectureId)
    .gte('created_at', effectiveSince.toISOString());

  if (error) throw error;
  const uniqueStudents = new Set((data || []).map((row) => row.session_hash));
  return uniqueStudents.size;
}

// Student taps "I'm Confused" (with 20s cooldown & shadow-mute protection)
router.post('/:lectureId/confused', ensureStudentSession, async (req, res) => {
  try {
    const { lectureId } = req.params;
    const sessionHash = req.studentSessionHash;

    const cooldown = checkCooldown('confused', sessionHash, lectureId, 20 * 1000);
    if (!cooldown.allowed) {
      return res.status(429).json({
        error: `Please wait ${cooldown.waitSeconds}s before tapping again.`,
        waitSeconds: cooldown.waitSeconds,
      });
    }

    const muted = await isSessionMuted(lectureId, sessionHash);
    if (muted) {
      // Shadow-mute: return 200 OK silently without recording spam
      return res.json({ ok: true, activeCount: null });
    }

    const admin = getSupabaseAdmin();
    const { data: lecture } = await admin
      .from('lectures')
      .select('id, current_slide, current_topic_id, confusion_reset_at, status')
      .eq('id', lectureId)
      .single();

    if (!lecture || lecture.status !== 'live') {
      return res.status(400).json({ error: 'Lecture is not live.' });
    }

    const { error } = await admin.from('confusion_logs').insert({
      lecture_id: lectureId,
      topic_id: lecture.current_topic_id,
      slide_number: lecture.current_slide || 1,
      session_hash: sessionHash,
    });

    if (error) throw error;

    const activeCount = await getActiveConfusionCount(admin, lectureId, lecture.confusion_reset_at);
    res.json({ ok: true, activeCount });
  } catch (err) {
    console.error('Confusion tap error:', err);
    res.status(500).json({ error: 'Failed to record confusion signal.' });
  }
});

// Get current decaying confusion count
router.get('/:lectureId/confusion-count', async (req, res) => {
  try {
    const { lectureId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: lecture } = await admin
      .from('lectures')
      .select('confusion_reset_at')
      .eq('id', lectureId)
      .single();

    const activeCount = await getActiveConfusionCount(admin, lectureId, lecture?.confusion_reset_at);
    res.json({ activeCount });
  } catch (err) {
    console.error('Confusion count error:', err);
    res.status(500).json({ error: 'Failed to fetch confusion count.' });
  }
});

// Teacher clicks "Reset & Pulse Check" after re-explaining
router.post('/:lectureId/reset-confusion', requireTeacher, async (req, res) => {
  try {
    const { lectureId } = req.params;
    const admin = getSupabaseAdmin();

    const { data, error } = await admin
      .from('lectures')
      .update({ confusion_reset_at: new Date().toISOString() })
      .eq('id', lectureId)
      .eq('teacher_id', req.teacher.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ ok: true, lecture: data });
  } catch (err) {
    console.error('Reset confusion error:', err);
    res.status(500).json({ error: 'Failed to reset confusion meter.' });
  }
});

module.exports = router;
