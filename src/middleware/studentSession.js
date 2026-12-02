const crypto = require('crypto');

const COOKIE_NAME = 'cp_sid';

function getSecret() {
  return process.env.SESSION_SECRET || 'classpulse-dev-secret-change-in-prod';
}

function signSessionId(sid) {
  const hmac = crypto.createHmac('sha256', getSecret()).update(sid).digest('hex');
  return `${sid}.${hmac}`;
}

function verifySignedToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [sid, sig] = token.split('.');
  if (!sid || !sig) return null;
  const expected = crypto.createHmac('sha256', getSecret()).update(sid).digest('hex');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  return crypto.timingSafeEqual(sigBuf, expBuf) ? sid : null;
}

function hashSessionId(sid) {
  return crypto.createHmac('sha256', getSecret()).update(`hash:${sid}`).digest('hex');
}

/**
 * Issues an anonymous, passwordless HttpOnly cookie so 1 phone = 1 vote/upvote
 * without requiring student signup.
 */
function ensureStudentSession(req, res, next) {
  const rawCookie = req.cookies?.[COOKIE_NAME];
  let sid = verifySignedToken(rawCookie);

  if (!sid) {
    sid = crypto.randomUUID();
    res.cookie(COOKIE_NAME, signSessionId(sid), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    });
  }

  req.studentSessionHash = hashSessionId(sid);
  next();
}

module.exports = {
  ensureStudentSession,
  verifySignedToken,
  hashSessionId,
};
