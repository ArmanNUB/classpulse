const { getSupabaseAdmin } = require('../config/supabase');

// Lightweight classroom profanity / spam word list
const BLOCKED_WORDS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'pussy', 'slut',
  'whore', 'nigger', 'faggot', 'retard', 'idiot', 'stupid', 'dumbass',
];

function containsProfanity(text) {
  if (!text) return false;
  const normalized = text.toLowerCase();
  return BLOCKED_WORDS.some((word) => new RegExp(`\\b${word}\\b`, 'i').test(normalized));
}

// Per-instance cooldown map (key: `${action}:${sessionHash}:${lectureId}` -> timestamp)
const cooldownMap = new Map();

/**
 * Enforces a short per-student cooldown to stop button spamming.
 */
function checkCooldown(action, sessionHash, lectureId, cooldownMs) {
  const key = `${action}:${sessionHash}:${lectureId}`;
  const now = Date.now();
  const last = cooldownMap.get(key);
  if (last && now - last < cooldownMs) {
    const waitSeconds = Math.ceil((cooldownMs - (now - last)) / 1000);
    return { allowed: false, waitSeconds };
  }
  cooldownMap.set(key, now);
  return { allowed: true, waitSeconds: 0 };
}

/**
 * Checks if a student's anonymous session_hash was shadow-muted by the teacher.
 */
async function isSessionMuted(lectureId, sessionHash) {
  const admin = getSupabaseAdmin();
  const { data } = await admin
    .from('muted_sessions')
    .select('id')
    .eq('lecture_id', lectureId)
    .eq('session_hash', sessionHash)
    .maybeSingle();

  return Boolean(data);
}

module.exports = {
  containsProfanity,
  checkCooldown,
  isSessionMuted,
};
