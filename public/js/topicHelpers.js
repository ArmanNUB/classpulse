// Shared topic-matching, badge formatting, and topic-first question sorting

export function findTopicForSlide(topics, slideNum) {
  if (!Array.isArray(topics) || topics.length === 0) return null;
  const s = Number(slideNum) || 1;
  const exact = topics.find((t) => s >= t.start_slide && s <= t.end_slide);
  if (exact) return exact;

  // Fallback: last topic whose start_slide <= s
  const prior = [...topics].reverse().find((t) => t.start_slide <= s);
  return prior || topics[0];
}

export function getQuestionTopic(question, topics) {
  if (!Array.isArray(topics) || topics.length === 0) return null;
  if (question.topic_id) {
    const byId = topics.find((t) => t.id === question.topic_id);
    if (byId) return byId;
  }
  return findTopicForSlide(topics, question.slide_number || 1);
}

export function isQuestionInCurrentTopic(question, topics, currentTopicId, currentSlide) {
  if (!currentTopicId) return true;
  if (question.topic_id) return question.topic_id === currentTopicId;
  const currentTopic = topics.find((t) => t.id === currentTopicId);
  if (!currentTopic) return true;
  const s = Number(question.slide_number) || Number(currentSlide) || 1;
  return s >= currentTopic.start_slide && s <= currentTopic.end_slide;
}

/**
 * Sorts questions so Current Topic questions appear at the top (by upvotes DESC),
 * and older/other topic questions move lower below them.
 */
export function sortQuestionsByCurrentTopic(questions, topics, currentTopicId, currentSlide) {
  return [...(questions || [])].sort((a, b) => {
    const aCurr = isQuestionInCurrentTopic(a, topics, currentTopicId, currentSlide) ? 1 : 0;
    const bCurr = isQuestionInCurrentTopic(b, topics, currentTopicId, currentSlide) ? 1 : 0;
    if (aCurr !== bCurr) return bCurr - aCurr;

    const upDiff = (b.upvote_count || 0) - (a.upvote_count || 0);
    if (upDiff !== 0) return upDiff;

    return new Date(b.created_at) - new Date(a.created_at);
  });
}

export function formatTopicAndSlideBadge(question, topics) {
  const topic = getQuestionTopic(question, topics);
  const slideText = `Slide ${question.slide_number || 1}`;
  if (!topic) return slideText;
  return `Topic ${topic.order_index}: ${topic.title} • ${slideText}`;
}
