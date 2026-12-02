-- ============================================================================
-- ClassPulse — Supabase PostgreSQL Schema
-- Run this entire script in the Supabase SQL Editor (Dashboard -> SQL Editor)
-- ============================================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Teachers (linked to Supabase Auth users)
CREATE TABLE IF NOT EXISTS teachers (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Lectures (Each class session with a 6-digit QR join code)
CREATE TABLE IF NOT EXISTS lectures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  room_code VARCHAR(6) UNIQUE NOT NULL,
  title TEXT NOT NULL,
  pdf_url TEXT,
  total_slides INT NOT NULL DEFAULT 1,
  current_slide INT NOT NULL DEFAULT 1,
  current_topic_id UUID,
  spotlight_question_id UUID,
  status VARCHAR(16) NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  confusion_reset_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Topics (Auto-extracted from Lecture PDF + 1 AI Micro-Quiz per topic)
CREATE TABLE IF NOT EXISTS topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  order_index INT NOT NULL,
  title TEXT NOT NULL,
  start_slide INT NOT NULL DEFAULT 1,
  end_slide INT NOT NULL DEFAULT 1,
  micro_quiz JSONB
);

-- 4. Confusion Logs (Time-decaying signals + historical Muddiest Slide Heatmap)
CREATE TABLE IF NOT EXISTS confusion_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  topic_id UUID REFERENCES topics(id) ON DELETE SET NULL,
  slide_number INT NOT NULL DEFAULT 1,
  session_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Anonymous Questions (With optional photo of confusing problem)
CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  topic_id UUID REFERENCES topics(id) ON DELETE SET NULL,
  slide_number INT NOT NULL DEFAULT 1,
  content TEXT NOT NULL,
  image_url TEXT,
  session_hash TEXT NOT NULL,
  upvote_count INT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'discussed', 'hidden')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Question Upvotes (1 student = 1 upvote per question)
CREATE TABLE IF NOT EXISTS question_upvotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  UNIQUE (question_id, session_hash)
);

-- 7. Answers (Teacher Mic-to-Text, Discussed, or Peer Replies Verified by Teacher)
CREATE TABLE IF NOT EXISTS answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  author_type VARCHAR(20) NOT NULL CHECK (author_type IN ('teacher_mic', 'teacher_text', 'peer')),
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Polls & 1-Click AI Micro-Quizzes
CREATE TABLE IF NOT EXISTS polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  poll_type VARCHAR(20) NOT NULL CHECK (poll_type IN ('quick_checkin', 'ai_quiz')),
  question TEXT NOT NULL,
  options JSONB NOT NULL,
  correct_index INT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Poll Votes (1 student = 1 vote per poll)
CREATE TABLE IF NOT EXISTS poll_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_index INT NOT NULL,
  session_hash TEXT NOT NULL,
  UNIQUE (poll_id, session_hash)
);

-- 10. Privacy-Safe Attendance (ZERO foreign key or link to session_hash!)
CREATE TABLE IF NOT EXISTS attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  student_roll VARCHAR(50) NOT NULL,
  student_name TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lecture_id, student_roll)
);

-- 11. Shadow-Muted Sessions (Anti-troll moderation)
CREATE TABLE IF NOT EXISTS muted_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lecture_id UUID NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lecture_id, session_hash)
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_lectures_room_code ON lectures(room_code);
CREATE INDEX IF NOT EXISTS idx_confusion_lecture_time ON confusion_logs(lecture_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_questions_lecture_upvotes ON questions(lecture_id, upvote_count DESC);
CREATE INDEX IF NOT EXISTS idx_polls_lecture_active ON polls(lecture_id, is_active);

-- ============================================================================
-- Storage Bucket for Lecture PDFs & Student Doubt Photos
-- ============================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('lecture-assets', 'lecture-assets', true)
ON CONFLICT (id) DO NOTHING;

-- Allow public read access to lecture-assets
CREATE POLICY "Public Read lecture-assets"
ON storage.objects FOR SELECT
USING (bucket_id = 'lecture-assets');

-- Allow service role / authenticated uploads to lecture-assets
CREATE POLICY "Authenticated Upload lecture-assets"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'lecture-assets');

-- ============================================================================
-- Enable Supabase Realtime on Live Tables
-- ============================================================================
ALTER PUBLICATION supabase_realtime ADD TABLE lectures;
ALTER PUBLICATION supabase_realtime ADD TABLE confusion_logs;
ALTER PUBLICATION supabase_realtime ADD TABLE questions;
ALTER PUBLICATION supabase_realtime ADD TABLE answers;
ALTER PUBLICATION supabase_realtime ADD TABLE polls;
ALTER PUBLICATION supabase_realtime ADD TABLE poll_votes;
