const express = require('express');
const { getSupabaseAdmin } = require('../config/supabase');
const { requireTeacher } = require('../middleware/teacherAuth');

const router = express.Router();

// Public Post-Class Study Report (for students & teachers)
router.get('/:lectureId', async (req, res) => {
  try {
    const { lectureId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: lecture, error: lecErr } = await admin
      .from('lectures')
      .select('id, room_code, title, total_slides, status, created_at')
      .eq('id', lectureId)
      .single();

    if (lecErr || !lecture) {
      return res.status(404).json({ error: 'Lecture not found.' });
    }

    const [{ data: topics }, { data: confusionLogs }, { data: questions }] = await Promise.all([
      admin.from('topics').select('*').eq('lecture_id', lectureId).order('order_index', { ascending: true }),
      admin.from('confusion_logs').select('topic_id, slide_number, session_hash').eq('lecture_id', lectureId),
      admin
        .from('questions')
        .select('id, topic_id, slide_number, content, image_url, upvote_count, status, created_at, answers(id, content, author_type, is_verified, created_at)')
        .eq('lecture_id', lectureId)
        .neq('status', 'hidden')
        .order('upvote_count', { ascending: false }),
    ]);

    // Build Muddiest Slide Heatmap (unique students per slide)
    const slideMap = new Map();
    for (let s = 1; s <= (lecture.total_slides || 1); s++) {
      slideMap.set(s, new Set());
    }
    for (const log of confusionLogs || []) {
      const slide = log.slide_number || 1;
      if (!slideMap.has(slide)) slideMap.set(slide, new Set());
      slideMap.get(slide).add(log.session_hash);
    }

    const slideHeatmap = Array.from(slideMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([slide, set]) => ({ slide, confusionCount: set.size }));

    // Build Topic Confusion Summary
    const topicSummary = (topics || []).map((t) => {
      const uniqueForTopic = new Set(
        (confusionLogs || []).filter((l) => l.topic_id === t.id).map((l) => l.session_hash)
      );
      return {
        ...t,
        confusionCount: uniqueForTopic.size,
      };
    });

    const muddiestTopics = [...topicSummary]
      .sort((a, b) => b.confusionCount - a.confusionCount)
      .slice(0, 3);

    res.json({
      lecture,
      topics: topicSummary,
      muddiestTopics,
      slideHeatmap,
      questions: questions || [],
    });
  } catch (err) {
    console.error('Report error:', err);
    res.status(500).json({ error: 'Failed to generate study report.' });
  }
});

// Teacher-only Attendance CSV Export
router.get('/:lectureId/attendance.csv', requireTeacher, async (req, res) => {
  try {
    const { lectureId } = req.params;
    const admin = getSupabaseAdmin();

    const { data: lec } = await admin
      .from('lectures')
      .select('id, title, room_code')
      .eq('id', lectureId)
      .eq('teacher_id', req.teacher.id)
      .single();

    if (!lec) return res.status(403).json({ error: 'Not authorized.' });

    const { data: rows } = await admin
      .from('attendance')
      .select('student_roll, student_name, joined_at')
      .eq('lecture_id', lectureId)
      .order('student_roll', { ascending: true });

    const header = 'Student_Roll,Student_Name,Joined_At\n';
    const csvBody = (rows || [])
      .map((r) => `"${(r.student_roll || '').replace(/"/g, '""')}","${(r.student_name || '').replace(/"/g, '""')}","${r.joined_at}"`)
      .join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${lec.room_code}.csv"`);
    res.send(header + csvBody);
  } catch (err) {
    console.error('Attendance CSV error:', err);
    res.status(500).json({ error: 'Failed to export attendance.' });
  }
});

module.exports = router;
