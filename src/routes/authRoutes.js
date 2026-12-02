const express = require('express');
const { getSupabaseAdmin, getSupabasePublic, isConfigured } = require('../config/supabase');

const router = express.Router();

// Public Supabase config for browser Realtime & PDF.js client
router.get('/config', (req, res) => {
  res.json({
    configured: isConfigured(),
    authDisabled: process.env.DISABLE_TEACHER_AUTH === 'true',
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  });
});

// Teacher Sign Up
router.post('/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password || !name) {
      return res.status(400).json({ error: 'Name, email, and password are required.' });
    }

    const supabase = getSupabasePublic();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    if (data.user) {
      const admin = getSupabaseAdmin();
      await admin.from('teachers').upsert({
        id: data.user.id,
        email: data.user.email,
        name,
      });
    }

    res.json({
      user: data.user,
      session: data.session,
      needsEmailConfirmation: !data.session,
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed.' });
  }
});

// Teacher Sign In
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const supabase = getSupabasePublic();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      return res.status(401).json({ error: error.message });
    }

    res.json({
      user: data.user,
      accessToken: data.session?.access_token,
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed.' });
  }
});

module.exports = router;
