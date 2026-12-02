const { getSupabaseAdmin, getSupabasePublic } = require('../config/supabase');

/**
 * Verifies the Bearer JWT issued by Supabase Auth and attaches req.teacher.
 */
async function requireTeacher(req, res, next) {
  try {
    if (process.env.DISABLE_TEACHER_AUTH === 'true') {
      const admin = getSupabaseAdmin();
      const { data: firstTeacher } = await admin
        .from('teachers')
        .select('id, email, name')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (!firstTeacher) {
        return res.status(500).json({ error: 'No instructor profile found in teachers table.' });
      }
      req.teacher = firstTeacher;
      return next();
    }

    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ error: 'Teacher authentication required.' });
    }

    const supabasePublic = getSupabasePublic();
    const { data, error } = await supabasePublic.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid or expired teacher session.' });
    }

    const admin = getSupabaseAdmin();
    const { data: teacherRow } = await admin
      .from('teachers')
      .select('id, email, name')
      .eq('id', data.user.id)
      .maybeSingle();

    if (!teacherRow) {
      const fallbackName = data.user.user_metadata?.name || data.user.email?.split('@')[0] || 'Instructor';
      await admin.from('teachers').upsert({
        id: data.user.id,
        email: data.user.email,
        name: fallbackName,
      });
      req.teacher = { id: data.user.id, email: data.user.email, name: fallbackName };
    } else {
      req.teacher = teacherRow;
    }

    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

module.exports = { requireTeacher };
