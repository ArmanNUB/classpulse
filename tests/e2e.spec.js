require('dotenv').config();
const { test, expect } = require('@playwright/test');
const { getSupabaseAdmin, isConfigured } = require('../src/config/supabase');

let createdLectureId = null;
let createdRoomCode = null;

function attachErrorListeners(page, errors) {
  page.on('pageerror', (err) => errors.push(`PageError: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`ConsoleError: ${msg.text()}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
      errors.push(`HTTP ${res.status()}: ${res.url()}`);
    }
  });
}

test.afterAll(async () => {
  if ((createdLectureId || createdRoomCode) && isConfigured()) {
    try {
      const admin = getSupabaseAdmin();
      if (createdLectureId) {
        await admin.from('lectures').delete().eq('id', createdLectureId);
      } else if (createdRoomCode) {
        await admin.from('lectures').delete().eq('room_code', createdRoomCode);
      }
    } catch (err) {
      console.warn('Cleanup warning:', err.message);
    }
  }
});

test('Full ClassPulse E2E flow with zero console or HTTP errors', async ({ browser }) => {
  const errors = [];
  const context = await browser.newContext();
  const page = await context.newPage();
  attachErrorListeners(page, errors);

  // 1. Landing page
  await page.goto('/');
  await expect(page.locator('#roomCode')).toBeVisible();

  // 2. Instructor Dashboard -> Create lecture
  await page.goto('/dashboard.html');
  await expect(page.locator('#lectureTitle')).toBeVisible();
  await page.fill('#lectureTitle', 'E2E_PLAYWRIGHT_TEST');
  await page.click('#createBtn');

  await page.waitForURL(/\/teacher\.html\?code=\d+/);
  const teacherUrl = new URL(page.url());
  const roomCode = teacherUrl.searchParams.get('code');
  createdRoomCode = roomCode;
  expect(roomCode).toMatch(/^\d{6}$/);

  // 3. Student View -> Tap Confused & Ask Question
  const studentPage = await context.newPage();
  attachErrorListeners(studentPage, errors);
  await studentPage.goto(`/student.html?code=${roomCode}`);
  await expect(studentPage.locator('#lectureTitle')).toContainText('E2E_PLAYWRIGHT_TEST');

  await studentPage.click('#confusedBtn');
  await expect(studentPage.locator('#confusedBtn')).toContainText('Signal Sent');

  await studentPage.fill('#questionInput', 'How does Playwright catch broken CDNs?');
  await studentPage.click('#askBtn');
  await expect(studentPage.locator('#questionsFeed')).toContainText('How does Playwright catch broken CDNs?');

  // 4. Projector View -> Verify Question & QR Modal
  const projectorPage = await context.newPage();
  attachErrorListeners(projectorPage, errors);
  await projectorPage.goto(`/projector.html?code=${roomCode}`);
  await expect(projectorPage.locator('#topQuestions')).toContainText('How does Playwright catch broken CDNs?');

  await projectorPage.click('#toggleQrBtn');
  await expect(projectorPage.locator('#qrModal')).toBeVisible();
  await expect(projectorPage.locator('#qrCanvas img')).toBeVisible();

  // 5. Teacher Remote -> End Class -> Study Report
  await page.reload();
  await expect(page.locator('#questionsList')).toContainText('How does Playwright catch broken CDNs?');
  page.once('dialog', (dialog) => dialog.accept());
  await page.click('#endClassBtn');

  await page.waitForURL(/\/report\.html\?id=/);
  const reportUrl = new URL(page.url());
  createdLectureId = reportUrl.searchParams.get('id');
  expect(createdLectureId).toBeTruthy();

  await expect(page.locator('#lectureTitle')).toContainText('E2E_PLAYWRIGHT_TEST');
  await expect(page.locator('#qaSummary')).toContainText('How does Playwright catch broken CDNs?');
  await expect(page.locator('#heatmapChart')).toBeVisible();

  // Assert zero console errors, zero uncaught exceptions, and zero >=400 HTTP responses
  expect(errors).toEqual([]);
  await context.close();
});
