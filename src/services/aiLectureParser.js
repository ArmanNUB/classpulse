const pdfParse = require('pdf-parse');

/**
 * Extracts per-page text from a PDF Buffer using pdf-parse.
 */
async function extractPdfPages(buffer) {
  const pages = [];
  const options = {
    pagerender: async (pageData) => {
      const textContent = await pageData.getTextContent();
      const strings = textContent.items.map((item) => item.str);
      const pageText = strings.join(' ').replace(/\s+/g, ' ').trim();
      pages.push(pageText);
      return pageText;
    },
  };

  const parsed = await pdfParse(buffer, options);
  const totalSlides = Math.max(parsed.numpages || pages.length || 1, 1);
  return { totalSlides, pages };
}

/**
 * Deterministic offline fallback: groups slides into clean topic blocks
 * and generates a quick check-in MCQ if Gemini is unavailable or unconfigured.
 */
function buildOfflineTopics(pages, totalSlides, lectureTitle) {
  const cleanPages = pages.map((text, idx) => ({
    slide: idx + 1,
    text: (text || '').trim(),
  }));

  const topicCount = Math.min(Math.max(Math.ceil(totalSlides / 3), 2), 8);
  const slidesPerTopic = Math.max(Math.ceil(totalSlides / topicCount), 1);
  const topics = [];

  for (let i = 0; i < topicCount; i++) {
    const startSlide = i * slidesPerTopic + 1;
    if (startSlide > totalSlides) break;
    const endSlide = Math.min((i + 1) * slidesPerTopic, totalSlides);
    const slice = cleanPages.slice(startSlide - 1, endSlide);

    // Pick first meaningful line/phrase as topic title
    const firstText = slice.find((p) => p.text.length > 5)?.text || '';
    const words = firstText.split(/\s+/).filter(Boolean).slice(0, 7).join(' ');
    const title = words.length > 3 ? words : `${lectureTitle} — Part ${i + 1}`;

    topics.push({
      order_index: topics.length + 1,
      title,
      start_slide: startSlide,
      end_slide: endSlide,
      micro_quiz: {
        question: `Quick check on "${title}": Which statement best matches what we just covered?`,
        options: [
          `Core concept & definition of ${title}`,
          'Unrelated legacy behavior',
          'Both A and B apply equally',
          'Need one more example to clarify',
        ],
        correct_index: 0,
      },
    });
  }

  return topics;
}

/**
 * Calls Google Gemini Free Tier (gemini-2.5-flash) to extract structured topics
 * and 1 multiple-choice micro-quiz per topic. Falls back automatically if offline.
 */
async function extractTopicsAndQuizzes(pdfBuffer, lectureTitle) {
  let totalSlides = 1;
  let pages = [];

  try {
    const extracted = await extractPdfPages(pdfBuffer);
    totalSlides = extracted.totalSlides;
    pages = extracted.pages;
  } catch (err) {
    console.warn('PDF parse fallback triggered:', err.message);
    return {
      totalSlides: 1,
      usedAi: false,
      topics: buildOfflineTopics([''], 1, lectureTitle),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      totalSlides,
      usedAi: false,
      topics: buildOfflineTopics(pages, totalSlides, lectureTitle),
    };
  }

  try {
    const slideSummary = pages
      .slice(0, 40)
      .map((text, idx) => `Slide ${idx + 1}: ${text.slice(0, 350)}`)
      .join('\n');

    const prompt = `You are a university teaching assistant. Given these lecture slides titled "${lectureTitle}" (${totalSlides} total slides), group them into 3 to 7 clear sequential topics.
For EACH topic, also generate 1 short, conceptual multiple-choice micro-quiz question with 4 options and the 0-based correct_index.
Return ONLY valid JSON matching this exact array schema:
[
  {
    "title": "Short Topic Name",
    "start_slide": 1,
    "end_slide": 3,
    "micro_quiz": {
      "question": "Conceptual question?",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correct_index": 0
    }
  }
]

Slides:
${slideSummary}`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.3,
          },
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Gemini HTTP ${response.status}`);
    }

    const result = await response.json();
    const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    const parsedTopics = JSON.parse(rawText);

    if (!Array.isArray(parsedTopics) || parsedTopics.length === 0) {
      throw new Error('Empty AI topic list');
    }

    const normalized = parsedTopics.map((t, index) => ({
      order_index: index + 1,
      title: String(t.title || `Topic ${index + 1}`).slice(0, 120),
      start_slide: Math.max(1, Math.min(Number(t.start_slide) || 1, totalSlides)),
      end_slide: Math.max(1, Math.min(Number(t.end_slide) || totalSlides, totalSlides)),
      micro_quiz: t.micro_quiz && Array.isArray(t.micro_quiz.options) && t.micro_quiz.options.length >= 2
        ? {
            question: String(t.micro_quiz.question),
            options: t.micro_quiz.options.slice(0, 4).map(String),
            correct_index: Number.isInteger(t.micro_quiz.correct_index) ? t.micro_quiz.correct_index : 0,
          }
        : null,
    }));

    return { totalSlides, usedAi: true, topics: normalized };
  } catch (err) {
    console.warn('Gemini AI extraction failed, using offline fallback:', err.message);
    return {
      totalSlides,
      usedAi: false,
      topics: buildOfflineTopics(pages, totalSlides, lectureTitle),
    };
  }
}

module.exports = {
  extractTopicsAndQuizzes,
  buildOfflineTopics,
};
