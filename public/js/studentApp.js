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
  window.location.href = '/';
}

let lecture = null;
let topics = [];
let allQuestions = [];
let cooldownTimer = null;

function updateHeader() {
  document.getElementById('lectureTitle').textContent = lecture.title;
  const topic = topics.find((t) => t.id === lecture.current_topic_id) || findTopicForSlide(topics, lecture.current_slide || 1);
  document.getElementById('currentTopic').textContent = topic
    ? `Topic ${topic.order_index}/${topics.length}: ${topic.title} (Slide ${lecture.current_slide || 1})`
    : `Slide ${lecture.current_slide || 1}`;

  if (lecture.status === 'ended') {
    document.getElementById('livePill').textContent = 'ENDED';
    document.getElementById('livePill').className =
      'shrink-0 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-800 text-slate-400';
    document.getElementById('endedBanner').classList.remove('hidden');
    document.getElementById('reportLink').href = `/report.html?id=${lecture.id}`;
  }
}

function renderQuestions() {
  const feed = document.getElementById('questionsFeed');
  if (allQuestions.length === 0) {
    feed.innerHTML = '<div class="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-center text-sm text-slate-500">No questions yet. Be the first to ask anonymously!</div>';
    return;
  }

  const sorted = sortQuestionsByCurrentTopic(
    allQuestions,
    topics,
    lecture?.current_topic_id,
    lecture?.current_slide
  );
  let renderedOlderHeader = false;

  feed.innerHTML = sorted.map((q) => {
    const inCurrent = isQuestionInCurrentTopic(q, topics, lecture?.current_topic_id, lecture?.current_slide);
    let divider = '';
    if (!inCurrent && !renderedOlderHeader && topics.length > 1) {
      renderedOlderHeader = true;
      divider = '<div class="text-[11px] uppercase tracking-wider text-slate-500 pt-2">Earlier Topics</div>';
    }

    const upvoteClass = q.has_upvoted
      ? 'bg-indigo-600 text-white border-indigo-500'
      : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-indigo-500';

    const statusBadge = q.status === 'discussed'
      ? '<span class="text-[11px] px-2 py-0.5 rounded bg-sky-500/15 text-sky-300">💬 Discussed in Class</span>'
      : q.status === 'answered'
        ? '<span class="text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">✅ Answered</span>'
        : '';

    const topicSlideBadge = formatTopicAndSlideBadge(q, topics);

    const answersHtml = (q.answers || []).map((a) => `
      <div class="mt-2 p-2.5 rounded-xl text-xs ${a.is_verified ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-200' : 'bg-slate-950 border border-slate-800 text-slate-300'}">
        <span class="font-semibold">${a.author_type.startsWith('teacher') ? '👨‍🏫 Teacher' : '🎓 Classmate'}${a.is_verified ? ' • Verified ✅' : ''}:</span>
        ${a.content}
      </div>
    `).join('');

    return `${divider}
      <article class="p-4 rounded-2xl bg-slate-900 border ${inCurrent ? 'border-indigo-500/40' : 'border-slate-800 opacity-75'} space-y-2.5">
        <div class="flex items-start justify-between gap-3">
          <div class="space-y-1 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[11px] text-indigo-300/90 font-medium">${topicSlideBadge}</span>
              ${statusBadge}
            </div>
            <p class="text-sm font-medium text-slate-100">${q.content}</p>
            ${q.image_url ? `<img src="${q.image_url}" alt="Attached problem" class="mt-2 rounded-xl max-h-48 border border-slate-800" />` : ''}
          </div>
          <button data-upvote="${q.id}" class="shrink-0 px-3 py-2 rounded-xl border text-xs font-bold transition ${upvoteClass}">
            ▲ ${q.upvote_count}
          </button>
        </div>

        ${answersHtml}

        <form data-reply-form="${q.id}" class="flex gap-2 pt-1">
          <input type="text" required placeholder="Add a helpful peer reply..." class="flex-1 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs focus:outline-none focus:border-indigo-500" />
          <button type="submit" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium">Reply</button>
        </form>
      </article>
    `;
  }).join('');

  // Bind Upvotes
  feed.querySelectorAll('[data-upvote]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qId = btn.dataset.upvote;
      await fetch(`/api/questions/${qId}/upvote`, { method: 'POST' });
      await loadQuestions();
    });
  });

  // Bind Peer Replies
  feed.querySelectorAll('[data-reply-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const qId = form.dataset.replyForm;
      const input = form.querySelector('input');
      const content = input.value.trim();
      if (!content) return;
      await fetch(`/api/questions/${qId}/peer-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      input.value = '';
      await loadQuestions();
    });
  });
}

async function loadQuestions() {
  const res = await fetch(`/api/questions/${lecture.id}`);
  const data = await res.json();
  allQuestions = data.questions || [];
  renderQuestions();
}

async function loadPoll() {
  const res = await fetch(`/api/polls/${lecture.id}/active`);
  const data = await res.json();
  const section = document.getElementById('pollSection');
  if (!data.poll) {
    section.classList.add('hidden');
    return;
  }

  const poll = data.poll;
  section.classList.remove('hidden');
  document.getElementById('pollTypeBadge').textContent =
    poll.poll_type === 'ai_quiz' ? '⚡ AI Micro-Quiz' : '⏱ 10-Second Check-In';
  document.getElementById('pollQuestion').textContent = poll.question;
  document.getElementById('pollStatusText').textContent =
    poll.myOptionIndex !== null ? 'Vote recorded ✓' : 'Tap an option';

  const optsEl = document.getElementById('pollOptions');
  optsEl.innerHTML = (poll.options || []).map((opt, idx) => {
    const selected = poll.myOptionIndex === idx;
    return `
      <button data-vote-idx="${idx}" class="w-full text-left px-4 py-3 rounded-xl border text-sm font-medium transition ${
        selected
          ? 'bg-indigo-600 border-indigo-400 text-white'
          : 'bg-slate-950/80 border-slate-700 hover:border-indigo-400 text-slate-200'
      }">
        ${opt}
      </button>
    `;
  }).join('');

  optsEl.querySelectorAll('[data-vote-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.voteIdx);
      await fetch(`/api/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ option_index: idx }),
      });
      await loadPoll();
    });
  });
}

function setupLiveDuplicateSearch() {
  const input = document.getElementById('questionInput');
  const box = document.getElementById('duplicateBox');
  const listEl = document.getElementById('duplicateList');

  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase();
    if (query.length < 4) {
      box.classList.add('hidden');
      return;
    }
    const keywords = query.split(/\s+/).filter((w) => w.length > 2);
    const matches = allQuestions
      .filter((q) => keywords.some((kw) => q.content.toLowerCase().includes(kw)))
      .slice(0, 2);

    if (matches.length === 0) {
      box.classList.add('hidden');
      return;
    }

    box.classList.remove('hidden');
    listEl.innerHTML = matches.map((m) => `
      <div class="flex items-center justify-between gap-2 text-xs bg-slate-950/80 p-2 rounded-lg">
        <span class="truncate text-slate-200">${m.content}</span>
        <button type="button" data-dup-up="${m.id}" class="shrink-0 px-2 py-1 rounded bg-indigo-600 text-white font-semibold">▲ ${m.upvote_count}</button>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-dup-up]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await fetch(`/api/questions/${btn.dataset.dupUp}/upvote`, { method: 'POST' });
        input.value = '';
        box.classList.add('hidden');
        await loadQuestions();
      });
    });
  });
}

function setupActions() {
  // Attendance toggle
  document.getElementById('toggleAttendanceBtn').addEventListener('click', () => {
    document.getElementById('attendanceForm').classList.toggle('hidden');
  });

  document.getElementById('attendanceForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const roll = document.getElementById('studentRoll').value.trim();
    if (!roll) return;
    const res = await fetch(`/api/lectures/${lecture.id}/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ student_roll: roll }),
    });
    if (res.ok) {
      document.getElementById('attendanceForm').classList.add('hidden');
      document.getElementById('attendanceSaved').classList.remove('hidden');
    }
  });

  // Confused button with 20s cooldown feedback
  const confusedBtn = document.getElementById('confusedBtn');
  confusedBtn.addEventListener('click', async () => {
    if (confusedBtn.disabled) return;
    const res = await fetch(`/api/feedback/${lecture.id}/confused`, { method: 'POST' });
    const data = await res.json();

    let wait = res.status === 429 ? (data.waitSeconds || 20) : 20;
    confusedBtn.disabled = true;
    clearInterval(cooldownTimer);
    confusedBtn.textContent = `✓ Signal Sent (${wait}s)`;
    cooldownTimer = setInterval(() => {
      wait -= 1;
      if (wait <= 0) {
        clearInterval(cooldownTimer);
        confusedBtn.disabled = false;
        confusedBtn.textContent = "😕 I'm Confused on This Topic";
      } else {
        confusedBtn.textContent = `✓ Signal Sent (${wait}s)`;
      }
    }, 1000);
  });

  // Photo preview name
  document.getElementById('doubtPhoto').addEventListener('change', (e) => {
    const file = e.target.files[0];
    document.getElementById('photoName').textContent = file ? file.name : '';
  });

  // Submit question
  document.getElementById('questionForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('askError');
    const askBtn = document.getElementById('askBtn');
    errEl.classList.add('hidden');

    const content = document.getElementById('questionInput').value.trim();
    const photo = document.getElementById('doubtPhoto').files[0];
    if (!content) return;

    const formData = new FormData();
    formData.append('content', content);
    if (photo) formData.append('image', photo);

    askBtn.disabled = true;
    askBtn.textContent = 'Sending...';
    try {
      const res = await fetch(`/api/questions/${lecture.id}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || 'Failed to send question.';
        errEl.classList.remove('hidden');
        return;
      }
      document.getElementById('questionInput').value = '';
      document.getElementById('doubtPhoto').value = '';
      document.getElementById('photoName').textContent = '';
      document.getElementById('duplicateBox').classList.add('hidden');
      await loadQuestions();
    } finally {
      askBtn.disabled = false;
      askBtn.textContent = 'Send Doubt';
    }
  });
}

async function init() {
  const res = await fetch(`/api/lectures/join/${encodeURIComponent(roomCode)}`);
  if (!res.ok) {
    alert('Invalid room code.');
    window.location.href = '/';
    return;
  }
  const data = await res.json();
  lecture = data.lecture;
  topics = data.topics || [];

  updateHeader();
  setupActions();
  setupLiveDuplicateSearch();
  await Promise.all([loadQuestions(), loadPoll()]);

  await subscribeToLecture(lecture.id, 'student', {
    onLectureUpdate: (updated) => {
      lecture = { ...lecture, ...updated };
      updateHeader();
      renderQuestions();
    },
    onQuestionsChange: loadQuestions,
    onAnswersChange: loadQuestions,
    onPollsChange: loadPoll,
  });
}

init();
