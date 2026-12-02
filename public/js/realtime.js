// Shared Supabase Realtime & Presence Helper for ClassPulse
// Uses the official @supabase/supabase-js CDN bundle loaded in HTML pages.

let supabaseClientPromise = null;

export async function getSupabaseClient() {
  if (supabaseClientPromise) return supabaseClientPromise;

  supabaseClientPromise = (async () => {
    const res = await fetch('/api/auth/config');
    const cfg = await res.json();
    if (!cfg.configured || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error('Supabase is not configured in .env yet.');
    }
    return window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  })();

  return supabaseClientPromise;
}

/**
 * Subscribes to live classroom events for a lecture:
 * - lectures (slide/topic/spotlight/reset/status changes)
 * - confusion_logs (new confusion signals)
 * - questions & answers (Q&A + upvotes + teacher/peer replies)
 * - polls & poll_votes (10s check-ins & AI micro-quizzes)
 * - Presence (live student count)
 */
export async function subscribeToLecture(lectureId, role, handlers = {}) {
  const client = await getSupabaseClient();
  const channel = client.channel(`lecture:${lectureId}`, {
    config: { presence: { key: `${role}-${Math.random().toString(36).slice(2, 8)}` } },
  });

  channel
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'lectures', filter: `id=eq.${lectureId}` },
      (payload) => handlers.onLectureUpdate?.(payload.new)
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'confusion_logs', filter: `lecture_id=eq.${lectureId}` },
      (payload) => handlers.onConfusionInsert?.(payload.new)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'questions', filter: `lecture_id=eq.${lectureId}` },
      (payload) => handlers.onQuestionsChange?.(payload)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'answers' },
      (payload) => handlers.onAnswersChange?.(payload)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'polls', filter: `lecture_id=eq.${lectureId}` },
      (payload) => handlers.onPollsChange?.(payload)
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'poll_votes' },
      (payload) => handlers.onPollVote?.(payload.new)
    )
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState();
      const onlineKeys = Object.keys(state);
      const studentCount = onlineKeys.filter((k) => k.startsWith('student-')).length;
      handlers.onPresenceSync?.(studentCount, onlineKeys.length);
    });

  channel.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      await channel.track({ role, joined_at: new Date().toISOString() });
      handlers.onConnected?.();
    }
  });

  return channel;
}
