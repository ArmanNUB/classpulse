import { subscribeToLecture } from './realtime.js';
import { startVoiceDictation, isSpeechSupported } from './speech.js';
import {
  findTopicForSlide,
  sortQuestionsByCurrentTopic,
  isQuestionInCurrentTopic,
  formatTopicAndSlideBadge,
} from './topicHelpers.js';

const token = localStorage.getItem('cp_teacher_token');

const params = new URLSearchParams(window.location.search);
const roomCode = params.get('code');
if (!roomCode) window.location.href = '/dashboard.html';

let lecture = null;
let topics = [];
let activePoll = null;
let activeRecorder = null;

function authHeaders(extra = {}) {
  return token ? { Authorization: `Bearer ${token}`, ...extra } : { ...extra };
}

function syncUI() {
  document.getElementById('lectureTitle').textContent = lecture.title;
  document.getElementById('roomCodeBadge').textContent = `Code: ${lecture.room_code}`;
  document.getElementById('projectorLink').href = `/projector.html?code=${lecture.room_code}`;
  document.getElementById('slideDisplay').textContent = lecture.current_slide || 1;
  document.getElementById('totalSlidesDisplay').textContent = lecture.total_slides || 1;

  const select = document.getElementById('topicSelect');
  if (select.options.length === 0 && topics.length > 0) {
    select.innerHTML = topics
      .map((t) => `<option value="${t.id}">${t.order_index}. ${t.title} (Slides ${t.start_slide}-${t.end_slide})</option>`)
      .join('');
  }
  if (lecture.current_topic_id) {
    select.value = lecture.current_topic_id;
  }
}

async function updateLectureState(updates) {
  const res = await fetch(`/api/lectures/${lecture.id}/state`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(updates),
  });
  if (res.ok) {
    const data = await res.json();
    lecture = data.lecture;
    syncUI();
    await refreshQuestions();
  }
}

async function refreshConfusion() {
  const res = await fetch(`/api/feedback/${lecture.id}/confusion-count`);
  const data = await res.json();
  document.getElementById('confusionCount').textContent = data.activeCount || 0;
}

async function refreshActivePoll() {
  const res = await fetch(`/api/polls/${lecture.id}/active`);
  const data = await res.json();
  activePoll = data.poll;
  const bar = document.getElementById('activePollBar');
  if (activePoll) {
    bar.classList.remove('hidden');
    document.getElementById('activePollText').textContent = `Live: "${activePoll.question}" (${activePoll.totalVotes} votes)`;
  } else {
    bar.classList.add('hidden');
  }
}

async function refreshQuestions() {
  const res = await fetch(`/api/questions/${lecture.id}`);
  const data = await res.json();
  const list = sortQuestionsByCurrentTopic(
    data.questions || [],
    topics,
    lecture?.current_topic_id,
    lecture?.current_slide
  );
  const container = document.getElementById('questionsList');

  if (list.length === 0) {
    container.innerHTML = '<div class="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-center text-sm text-slate-500">No questions yet.</div>';
    return;
  }

  let renderedOlderHeader = false;
  container.innerHTML = list.map((q) => {
    const inCurrent = isQuestionInCurrentTopic(q, topics, lecture?.current_topic_id, lecture?.current_slide);
    let divider = '';
    if (!inCurrent && !renderedOlderHeader && topics.length > 1) {
      renderedOlderHeader = true;
      divider = '<div class="text-[11px] uppercase tracking-wider text-slate-500 pt-2">Earlier Topics</div>';
    }
    const topicSlideBadge = formatTopicAndSlideBadge(q, topics);

    const answersHtml = (q.answers || []).map((a) => `
      <div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs flex items-center justify-between gap-2">
        <div>
          <span class="font-semibold text-indigo-300">${a.author_type.startsWith('teacher') ? 'Teacher' : 'Peer'}:</span>
          <span class="text-slate-200">${a.content}</span>
        </div>
        ${
          a.is_verified
            ? '<span class="shrink-0 text-emerald-400 font-semibold">✅ Verified</span>'
            : `<button data-verify="${a.id}" class="shrink-0 px-2 py-1 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 font-semibold">Verify ✅</button>`
        }
      </div>
    `).join('');

    return `${divider}
      <article class="p-4 rounded-2xl bg-slate-900 border ${inCurrent ? 'border-indigo-500/40' : 'border-slate-800 opacity-75'} space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div>
            <span class="text-[11px] text-indigo-300/90 font-medium">${topicSlideBadge} • ${q.status.toUpperCase()}</span>
            <p class="text-sm font-medium mt-0.5">${q.content}</p>
            ${q.image_url ? `<img src="${q.image_url}" class="mt-2 rounded-xl max-h-40 border border-slate-800" />` : ''}
          </div>
          <span class="shrink-0 px-2.5 py-1 rounded-lg bg-indigo-500/20 text-indigo-300 text-xs font-bold">▲ ${q.upvote_count}</span>
        </div>

        ${answersHtml}

        <!-- Spoken / Typed Answer Draft -->
        <div class="flex gap-2">
          <input id="ans-input-${q.id}" type="text" placeholder="Tap Mic to speak or type answer..." class="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs focus:outline-none focus:border-indigo-500" />
          <button data-mic="${q.id}" title="Speak Answer (Web Speech API)" class="px-3 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 text-xs font-semibold">
            🎙 Mic
          </button>
          <button data-save-ans="${q.id}" class="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold">
            Save
          </button>
        </div>

        <div class="flex flex-wrap gap-2 pt-1 border-t border-slate-800/80 text-xs">
          <button data-discussed="${q.id}" class="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 font-medium">
            💬 Discussed in Class
          </button>
          <button data-spotlight="${q.id}" class="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 font-medium">
            🔦 Spotlight on Projector
          </button>
          <button data-mute="${q.id}" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-medium ml-auto">
            🚫 Hide &amp; Mute
          </button>
        </div>
      </article>
    `;
  }).join('');

  // Bind Verify Peer Answer
  container.querySelectorAll('[data-verify]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/questions/answers/${btn.dataset.verify}/verify`, {
        method: 'POST',
        headers: authHeaders(),
      });
      await refreshQuestions();
    });
  });

  // Bind Mic-to-Text
  container.querySelectorAll('[data-mic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qId = btn.dataset.mic;
      const input = document.getElementById(`ans-input-${qId}`);
      if (activeRecorder) {
        activeRecorder.stop();
        activeRecorder = null;
        btn.textContent = '🎙 Mic';
        btn.classList.remove('mic-recording', 'bg-rose-600', 'text-white');
        return;
      }
      if (!isSpeechSupported()) {
        alert('Browser Speech Recognition requires Chrome or Edge.');
        return;
      }
      btn.textContent = '⏹ Stop';
      btn.classList.add('mic-recording', 'bg-rose-600', 'text-white');
      activeRecorder = startVoiceDictation({
        onInterim: (text) => { input.value = text; },
        onFinal: (text) => { input.value = text; },
        onError: (err) => {
          alert(`Mic error: ${err}`);
          btn.textContent = '🎙 Mic';
          btn.classList.remove('mic-recording', 'bg-rose-600', 'text-white');
          activeRecorder = null;
        },
        onEnd: () => {
          btn.textContent = '🎙 Mic';
          btn.classList.remove('mic-recording', 'bg-rose-600', 'text-white');
          activeRecorder = null;
        },
      });
    });
  });

  // Bind Save Typed/Spoken Answer
  container.querySelectorAll('[data-save-ans]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qId = btn.dataset.saveAns;
      const content = document.getElementById(`ans-input-${qId}`).value.trim();
      if (!content) return;
      await fetch(`/api/questions/${qId}/teacher-answer`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ content, author_type: 'teacher_mic' }),
      });
      await refreshQuestions();
    });
  });

  // Bind Discussed in Class
  container.querySelectorAll('[data-discussed]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/questions/${btn.dataset.discussed}/teacher-answer`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ mark_discussed: true }),
      });
      await refreshQuestions();
    });
  });

  // Bind Spotlight
  container.querySelectorAll('[data-spotlight]').forEach((btn) => {
    btn.addEventListener('click', () => updateLectureState({ spotlight_question_id: btn.dataset.spotlight }));
  });

  // Bind Shadow-Mute
  container.querySelectorAll('[data-mute]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Hide this question and shadow-mute this anonymous sender?')) return;
      await fetch(`/api/questions/${btn.dataset.mute}/shadow-mute`, {
        method: 'POST',
        headers: authHeaders(),
      });
      await refreshQuestions();
    });
  });
}

function setupControls() {
  document.getElementById('prevSlideBtn').addEventListener('click', () => {
    const next = Math.max(1, (lecture.current_slide || 1) - 1);
    const matchedTopic = findTopicForSlide(topics, next);
    updateLectureState({ current_slide: next, current_topic_id: matchedTopic?.id || lecture.current_topic_id });
  });

  document.getElementById('nextSlideBtn').addEventListener('click', () => {
    const next = Math.min(lecture.total_slides || 999, (lecture.current_slide || 1) + 1);
    const matchedTopic = findTopicForSlide(topics, next);
    updateLectureState({ current_slide: next, current_topic_id: matchedTopic?.id || lecture.current_topic_id });
  });

  document.getElementById('topicSelect').addEventListener('change', (e) => {
    const topic = topics.find((t) => t.id === e.target.value);
    if (topic) {
      updateLectureState({ current_topic_id: topic.id, current_slide: topic.start_slide });
    }
  });

  document.getElementById('resetConfusionBtn').addEventListener('click', async () => {
    await fetch(`/api/feedback/${lecture.id}/reset-confusion`, {
      method: 'POST',
      headers: authHeaders(),
    });
    await refreshConfusion();
  });

  document.getElementById('checkinBtn').addEventListener('click', async () => {
    await fetch(`/api/polls/${lecture.id}`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        poll_type: 'quick_checkin',
        question: 'Ready to move on to the next topic?',
        options: ['Yes, crystal clear!', 'Need one more example'],
        duration_seconds: 15,
      }),
    });
    await refreshActivePoll();
  });

  document.getElementById('aiQuizBtn').addEventListener('click', async () => {
    const topic = topics.find((t) => t.id === lecture.current_topic_id) || topics[0];
    const quiz = topic?.micro_quiz || {
      question: `Quick check on ${topic?.title || 'this topic'}: Everything clear?`,
      options: ['Fully understood', 'Mostly clear', 'Need a recap', 'Still confused'],
      correct_index: 0,
    };
    await fetch(`/api/polls/${lecture.id}`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        poll_type: 'ai_quiz',
        question: quiz.question,
        options: quiz.options,
        correct_index: quiz.correct_index,
        duration_seconds: 25,
      }),
    });
    await refreshActivePoll();
  });

  document.getElementById('closePollBtn').addEventListener('click', async () => {
    if (!activePoll) return;
    await fetch(`/api/polls/${activePoll.id}/close`, {
      method: 'POST',
      headers: authHeaders(),
    });
    await refreshActivePoll();
  });

  document.getElementById('endClassBtn').addEventListener('click', async () => {
    if (!confirm('End this live lecture and generate the Study Report for everyone?')) return;
    await updateLectureState({ status: 'ended' });
    window.location.href = `/report.html?id=${lecture.id}&teacher=1`;
  });
}

async function init() {
  if (!token) {
    try {
      const cfg = await (await fetch('/api/auth/config')).json();
      if (!cfg.authDisabled) {
        window.location.href = '/login.html';
        return;
      }
    } catch (e) {
      window.location.href = '/login.html';
      return;
    }
  }

  const res = await fetch(`/api/lectures/join/${encodeURIComponent(roomCode)}`);
  if (!res.ok) {
    window.location.href = '/dashboard.html';
    return;
  }
  const data = await res.json();
  lecture = data.lecture;
  topics = data.topics || [];

  syncUI();
  setupControls();
  await Promise.all([refreshConfusion(), refreshQuestions(), refreshActivePoll()]);

  await subscribeToLecture(lecture.id, 'teacher', {
    onLectureUpdate: (updated) => {
      lecture = { ...lecture, ...updated };
      syncUI();
      refreshQuestions();
    },
    onConfusionInsert: refreshConfusion,
    onQuestionsChange: refreshQuestions,
    onAnswersChange: refreshQuestions,
    onPollsChange: refreshActivePoll,
    onPollVote: refreshActivePoll,
    onPresenceSync: (studentCount) => {
      document.getElementById('studentCount').textContent = studentCount;
    },
  });
}

init();
