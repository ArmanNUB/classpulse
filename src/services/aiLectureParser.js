const pdfParse = require('pdf-parse');

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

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
 * Detects whether a PDF is likely scanned / image-only (very little selectable text).
 */
function isLikelyScannedPdf(pages, totalSlides) {
  const totalChars = (pages || []).reduce((sum, p) => sum + (p || '').trim().length, 0);
  const avgCharsPerSlide = totalChars / Math.max(totalSlides || 1, 1);
  return totalChars < 80 || avgCharsPerSlide < 25;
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
 * Normalizes AI-returned topic JSON into the database schema format.
 */
function normalizeTopics(parsedTopics, totalSlides) {
  return parsedTopics.map((t, index) => ({
    order_index: index + 1,
    title: String(t.title || `Topic ${index + 1}`).slice(0, 120),
    start_slide: Math.max(1, Math.min(Number(t.start_slide) || 1, totalSlides)),
    end_slide: Math.max(1, Math.min(Number(t.end_slide) || totalSlides, totalSlides)),
    micro_quiz:
      t.micro_quiz && Array.isArray(t.micro_quiz.options) && t.micro_quiz.options.length >= 2
        ? {
            question: String(t.micro_quiz.question),
            options: t.micro_quiz.options.slice(0, 4).map(String),
            correct_index: Number.isInteger(t.micro_quiz.correct_index) ? t.micro_quiz.correct_index : 0,
          }
        : null,
  }));
}

/**
 * 3-Layer Hybrid Lecture Parser:
 *  1) Digital PDFs  -> pdf-parse text -> Gemini 3.5 Flash-Lite (ultra-low token cost)
 *  2) Scanned PDFs  -> Native PDF Vision OCR (inline_data application/pdf) -> Gemini 3.5 Flash-Lite
 *  3) Safety Net    -> Deterministic offline topic & quiz generator if API key missing or rate-limited
 */
async function extractTopicsAndQuizzes(pdfBuffer, lectureTitle) {
  const model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  let totalSlides = 1;
  let pages = [];
  let pdfParseFailed = false;

  try {
    const extracted = await extractPdfPages(pdfBuffer);
    totalSlides = extracted.totalSlides;
    pages = extracted.pages;
  } catch (err) {
    console.warn('PDF text extraction failed, will try Vision OCR if AI is enabled:', err.message);
    pdfParseFailed = true;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      totalSlides,
      usedAi: false,
      usedVisionOcr: false,
      model: 'offline-fallback',
      topics: buildOfflineTopics(pages.length ? pages : [''], totalSlides, lectureTitle),
    };
  }

  const useVisionOcr = pdfParseFailed || isLikelyScannedPdf(pages, totalSlides);

  try {
    const schemaInstruction = `You are a university teaching assistant. Given this lecture titled "${lectureTitle}" (${totalSlides} total slides), group the slides into 3 to 7 clear sequential topics.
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
]`;

    let parts;
    if (useVisionOcr) {
      // Layer 2: Native PDF Vision OCR (handles scanned slides, diagrams, handwritten notes)
      parts = [
        {
          inline_data: {
            mime_type: 'application/pdf',
            data: pdfBuffer.toString('base64'),
          },
        },
        {
          text: `${schemaInstruction}\n\nRead the slide pages visually (including diagrams, formulas, and scanned text) to build the topics and quizzes.`,
        },
      ];
    } else {
      // Layer 1: Ultra-low-token text path for standard digital PDFs
      const slideSummary = pages
        .slice(0, 40)
        .map((text, idx) => `Slide ${idx + 1}: ${text.slice(0, 350)}`)
        .join('\n');

      parts = [{ text: `${schemaInstruction}\n\nSlides:\n${slideSummary}` }];
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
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

    return {
      totalSlides,
      usedAi: true,
      usedVisionOcr: useVisionOcr,
      model,
      topics: normalizeTopics(parsedTopics, totalSlides),
    };
  } catch (err) {
    console.warn(`Gemini (${model}) extraction failed, using offline fallback:`, err.message);
    return {
      totalSlides,
      usedAi: false,
      usedVisionOcr: false,
      model: 'offline-fallback',
      topics: buildOfflineTopics(pages.length ? pages : [''], totalSlides, lectureTitle),
    };
  }
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  extractTopicsAndQuizzes,
  buildOfflineTopics,
  isLikelyScannedPdf,
};
