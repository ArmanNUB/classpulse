import { subscribeToLecture } from './realtime.js';
import {
  findTopicForSlide,
  sortQuestionsByCurrentTopic,
  isQuestionInCurrentTopic,
  formatTopicAndSlideBadge,
} from './topicHelpers.js';

const params = new URLSearchParams(window.location.search);
const roomCode = params.get('code');
if (!roomCode) {
  alert('Missing room code.');
  window.location.href = '/';
}

let lecture = null;
let topics = [];
let pdfDoc = null;

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
}

async function renderSlide(slideNum) {
  if (!pdfDoc) return;
  const clamped = Math.max(1, Math.min(slideNum, pdfDoc.numPages));
  const page = await pdfDoc.getPage(clamped);
  const canvas = document.getElementById('pdfCanvas');
  const ctx = canvas.getContext('2d');
  const viewport = page.getViewport({ scale: 1.5 });
  canvas.height = viewport.height;
  canvas.width = viewport.width;
  await page.render({ canvasContext: ctx, viewport }).promise;

  document.getElementById('slideNum').textContent = clamped;
  document.getElementById('totalSlides').textContent = pdfDoc.numPages;
}

async function changeSlide(delta) {
  if (!lecture) return;
  const maxSlides = pdfDoc ? pdfDoc.numPages : (lecture.total_slides || 1);
  const next = Math.max(1, Math.min((lecture.current_slide || 1) + delta, maxSlides));
  if (next === lecture.current_slide) return;

  const matchedTopic = findTopicForSlide(topics, next);
  const nextTopicId = matchedTopic ? matchedTopic.id : lecture.current_topic_id;

  lecture.current_slide = next;
  lecture.current_topic_id = nextTopicId;
  updateHeaderState();
  renderQuestions();
  await renderSlide(next);

  const token = localStorage.getItem('cp_teacher_token');
  const headers = token
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    : { 'Content-Type': 'application/json' };

  try {
    await fetch(`/api/lectures/${lecture.id}/state`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ current_slide: next, current_topic_id: nextTopicId }),
    });
  } catch (err) {
    console.warn('Slide state sync warning:', err);
  }
}

let cachedQuestions = [];
let hasActivePoll = false;

function updateTopicQuizPreview() {
  const preview = document.getElementById('topicQuizPreview');
  if (!preview) return;
  const currentTopic = topics.find((t) => t.id === lecture?.current_topic_id) || findTopicForSlide(topics, lecture?.current_slide || 1);
  if (hasActivePoll || !currentTopic?.micro_quiz) {
    preview.classList.add('hidden');
    return;
  }
  preview.classList.remove('hidden');
  document.getElementById('topicQuizBadge').textContent =
    `⚡ Topic ${currentTopic.order_index} Quiz (Slides ${currentTopic.start_slide}–${currentTopic.end_slide})`;
  document.getElementById('topicQuizQuestion').textContent = currentTopic.micro_quiz.question;
}

function updateHeaderState() {
  if (!lecture) return;
  document.getElementById('lectureTitle').textContent = lecture.title;
  document.getElementById('roomCodeBadge').textContent = lecture.room_code;
  document.getElementById('qrRoomCode').textContent = lecture.room_code;

  const currentTopic = topics.find((t) => t.id === lecture.current_topic_id) || findTopicForSlide(topics, lecture.current_slide || 1);
  if (currentTopic) {
    document.getElementById('topicLabel').textContent =
      `Topic ${currentTopic.order_index}/${topics.length}: ${currentTopic.title} (Slides ${currentTopic.start_slide}–${currentTopic.end_slide})`;
  } else {
    document.getElementById('topicLabel').textContent = `Slide ${lecture.current_slide || 1}`;
  }
  updateTopicQuizPreview();
}

async function refreshConfusion() {
  const res = await fetch(`/api/feedback/${lecture.id}/confusion-count`);
  const data = await res.json();
  const count = data.activeCount || 0;
  document.getElementById('confusionCount').textContent = count;
  const badge = document.getElementById('confusionBadge');
  if (count >= 5) {
    badge.className = 'px-3.5 py-1.5 rounded-xl bg-rose-500/20 border border-rose-500 text-rose-300 text-sm pulse-confused';
  } else if (count >= 1) {
    badge.className = 'px-3.5 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500 text-amber-300 text-sm';
  } else {
    badge.className = 'px-3.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-sm';
  }
}

function renderQuestions() {
  const container = document.getElementById('topQuestions');
  const sorted = sortQuestionsByCurrentTopic(
    cachedQuestions,
    topics,
    lecture?.current_topic_id,
    lecture?.current_slide
  ).slice(0, 8);

  if (sorted.length === 0) {
    container.innerHTML = '<p class="text-sm text-slate-500">No questions asked yet.</p>';
    return;
  }

  let renderedOlderHeader = false;
  container.innerHTML = sorted.map((q) => {
    const inCurrent = isQuestionInCurrentTopic(q, topics, lecture?.current_topic_id, lecture?.current_slide);
    let divider = '';
    if (!inCurrent && !renderedOlderHeader && topics.length > 1) {
      renderedOlderHeader = true;
      divider = '<div class="text-[11px] uppercase tracking-wider text-slate-500 pt-2 border-t border-slate-800">Earlier Topics</div>';
    }

    const isSpotlight = lecture.spotlight_question_id === q.id;
    const borderClass = isSpotlight
      ? 'border-amber-400 bg-amber-500/10'
      : inCurrent
        ? 'border-indigo-500/40 bg-slate-950'
        : 'border-slate-800/70 bg-slate-950/60 opacity-65';
    const verifiedAns = (q.answers || []).find((a) => a.is_verified);
    const badge = formatTopicAndSlideBadge(q, topics);

    return `${divider}
      <div class="p-3.5 rounded-xl border ${borderClass}">
        <div class="text-[11px] text-indigo-300/90 font-medium mb-1">${badge}</div>
        <div class="flex items-start justify-between gap-3">
          <p class="text-sm font-medium text-slate-100">${q.content}</p>
          <span class="shrink-0 px-2 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 text-xs font-bold">▲ ${q.upvote_count}</span>
        </div>
        ${verifiedAns ? `<p class="mt-2 text-xs text-emerald-300 bg-emerald-500/10 p-2 rounded-lg">✅ ${verifiedAns.content}</p>` : ''}
      </div>
    `;
  }).join('');
}

async function refreshQuestions() {
  const res = await fetch(`/api/questions/${lecture.id}`);
  const data = await res.json();
  cachedQuestions = data.questions || [];
  renderQuestions();
}

async function refreshPoll() {
  const res = await fetch(`/api/polls/${lecture.id}/active`);
  const data = await res.json();
  const card = document.getElementById('pollCard');
  if (!data.poll) {
    hasActivePoll = false;
    card.classList.add('hidden');
    updateTopicQuizPreview();
    return;
  }

  hasActivePoll = true;
  updateTopicQuizPreview();
  const poll = data.poll;
  card.classList.remove('hidden');
  document.getElementById('pollTypeLabel').textContent =
    poll.poll_type === 'ai_quiz' ? '⚡ AI Micro-Quiz' : '⏱ Quick Check-In';
  document.getElementById('pollVotesTotal').textContent = `${poll.totalVotes} votes`;
  document.getElementById('pollQuestion').textContent = poll.question;

  const total = Math.max(poll.totalVotes, 1);
  document.getElementById('pollBars').innerHTML = (poll.options || []).map((opt, idx) => {
    const count = poll.counts[idx] || 0;
    const pct = Math.round((count / total) * 100);
    return `
      <div>
        <div class="flex justify-between text-xs mb-1">
          <span>${opt}</span>
          <span class="font-mono">${count} (${pct}%)</span>
        </div>
        <div class="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
          <div class="h-full bg-indigo-500 transition-all duration-300" style="width: ${pct}%"></div>
        </div>
      </div>
    `;
  }).join('');
}

function setupQrModal() {
  const modal = document.getElementById('qrModal');
  const joinUrl = `${window.location.origin}/student.html?code=${lecture.room_code}`;
  const qrContainer = document.getElementById('qrCanvas');

  try {
    qrContainer.innerHTML = '';
    if (window.QRCode) {
      new window.QRCode(qrContainer, {
        text: joinUrl,
        width: 240,
        height: 240,
        colorDark: '#0f172a',
        colorLight: '#ffffff',
      });
    }
  } catch (err) {
    console.warn('QR render warning:', err);
  }

  document.getElementById('toggleQrBtn').addEventListener('click', () => modal.classList.remove('hidden'));
  document.getElementById('closeQrBtn').addEventListener('click', () => modal.classList.add('hidden'));
}

function setupSlideControls() {
  document.getElementById('prevSlideBtn')?.addEventListener('click', () => changeSlide(-1));
  document.getElementById('nextSlideBtn')?.addEventListener('click', () => changeSlide(1));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') changeSlide(-1);
    if (e.key === 'ArrowRight') changeSlide(1);
  });

  document.getElementById('launchTopicQuizBtn')?.addEventListener('click', async () => {
    const currentTopic = topics.find((t) => t.id === lecture?.current_topic_id) || findTopicForSlide(topics, lecture?.current_slide || 1);
    if (!currentTopic?.micro_quiz) return;
    const token = localStorage.getItem('cp_teacher_token');
    const headers = token
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
      : { 'Content-Type': 'application/json' };
    await fetch(`/api/polls/${lecture.id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        poll_type: 'ai_quiz',
        question: `${currentTopic.micro_quiz.question} (Slides ${currentTopic.start_slide}–${currentTopic.end_slide})`,
        options: currentTopic.micro_quiz.options,
        correct_index: currentTopic.micro_quiz.correct_index,
        duration_seconds: 25,
      }),
    });
    await refreshPoll();
  });
}

async function init() {
  const res = await fetch(`/api/lectures/join/${encodeURIComponent(roomCode)}`);
  if (!res.ok) {
    alert('Lecture not found.');
    window.location.href = '/';
    return;
  }
  const data = await res.json();
  lecture = data.lecture;
  topics = data.topics || [];

  updateHeaderState();
  setupQrModal();
  setupSlideControls();

  if (lecture.pdf_url && window.pdfjsLib) {
    try {
      pdfDoc = await window.pdfjsLib.getDocument(lecture.pdf_url).promise;
      document.getElementById('slideEmpty').classList.add('hidden');
      document.getElementById('pdfCanvas').classList.remove('hidden');
      document.getElementById('slideFooter').classList.remove('hidden');
      await renderSlide(lecture.current_slide || 1);
    } catch (err) {
      console.warn('PDF load failed:', err);
    }
  }

  await Promise.all([refreshConfusion(), refreshQuestions(), refreshPoll()]);

  await subscribeToLecture(lecture.id, 'projector', {
    onLectureUpdate: (updated) => {
      const slideChanged = updated.current_slide !== lecture.current_slide;
      lecture = { ...lecture, ...updated };
      updateHeaderState();
      if (slideChanged) renderSlide(lecture.current_slide);
      refreshConfusion();
      refreshQuestions();
    },
    onConfusionInsert: refreshConfusion,
    onQuestionsChange: refreshQuestions,
    onAnswersChange: refreshQuestions,
    onPollsChange: refreshPoll,
    onPollVote: refreshPoll,
    onPresenceSync: (studentCount) => {
      document.getElementById('studentCount').textContent = studentCount;
    },
  });
}

init();
