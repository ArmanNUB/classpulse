const test = require('node:test');
const assert = require('node:assert/strict');
const { verifySignedToken, hashSessionId } = require('../src/middleware/studentSession');
const { containsProfanity, checkCooldown } = require('../src/middleware/moderation');
const { buildOfflineTopics, isLikelyScannedPdf, DEFAULT_GEMINI_MODEL } = require('../src/services/aiLectureParser');
const app = require('../src/app');

test('HMAC session signing and verification', () => {
  const crypto = require('crypto');
  const sid = 'test-student-uuid-123';
  const secret = process.env.SESSION_SECRET || 'classpulse-dev-secret-change-in-prod';
  const hmac = crypto.createHmac('sha256', secret).update(sid).digest('hex');
  const token = `${sid}.${hmac}`;

  assert.equal(verifySignedToken(token), sid);
  assert.equal(verifySignedToken(`${sid}.tampered`), null);
  assert.equal(hashSessionId(sid).length, 64);
});

test('Profanity filter and cooldown rate limiter', () => {
  assert.equal(containsProfanity('Why is Big-O O(n log n)?'), false);
  assert.equal(containsProfanity('This is stupid'), true);

  const first = checkCooldown('confused', 'hash1', 'lec1', 5000);
  assert.equal(first.allowed, true);
  const second = checkCooldown('confused', 'hash1', 'lec1', 5000);
  assert.equal(second.allowed, false);
  assert.ok(second.waitSeconds >= 1);
});

test('Offline PDF topic & micro-quiz fallback generator', () => {
  const pages = [
    'Introduction to Binary Trees and Node Structure',
    'Inorder Preorder Postorder Tree Traversals',
    'Binary Search Tree Insertion and Deletion',
    'Time Complexity Analysis of Balanced Trees',
  ];
  const topics = buildOfflineTopics(pages, 4, 'Data Structures');
  assert.ok(topics.length >= 2);
  assert.ok(topics[0].title.length > 0);
  assert.ok(Array.isArray(topics[0].micro_quiz.options));
});

test('Default Gemini model and scanned PDF detection', () => {
  assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(isLikelyScannedPdf(['', '   ', '1'], 3), true);
  assert.equal(
    isLikelyScannedPdf(
      [
        'Lecture 4: Binary Trees, Nodes, Height, and Depth Definitions in Data Structures',
        'Inorder, Preorder, and Postorder Tree Traversal Algorithms with Complexity O(n)',
      ],
      2
    ),
    false
  );
});

test('Express health endpoint responds 200 OK', async () => {
  const server = app.listen(0);
  const port = server.address().port;
  try {
    const res = await fetch(`http://localhost:${port}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'ClassPulse API');
  } finally {
    server.close();
  }
});
