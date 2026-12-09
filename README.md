# ClassPulse — Real-Time Silent Classroom Feedback & Live Q&A

ClassPulse gives every shy student in a 50–60 person lecture a silent, 3-second voice via QR code—without signup or passwords—while giving instructors a live Confusion Meter, Smart Anonymous Q&A, 10-Second Check-Ins, Zero-Typing Voice Answers, and an Instant Post-Class Study Report.

## Tech Stack ($0 Free Tier)
- **Backend:** Node.js + Express.js (deployed on Vercel Functions with Fluid Compute)
- **Frontend:** HTML5 + Tailwind CSS + Modular Vanilla JS (served via Vercel CDN)
- **Database & Realtime:** Supabase PostgreSQL + Supabase Realtime WebSockets + Supabase Storage
- **AI & Voice:** Google Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`, hybrid `pdf-parse` + Native PDF Vision OCR + offline fallback) + Browser Web Speech API

---

## Quick Setup (5 Minutes)

### 1. Create a Free Supabase Project
1. Go to [supabase.com](https://supabase.com) and create a free project.
2. Open **SQL Editor** → paste and run [`supabase/schema.sql`](supabase/schema.sql).
3. Copy your **Project URL**, **anon public key**, and **service_role secret key** from **Project Settings → API**.

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your keys:
```bash
cp .env.example .env
```
*(Optional)* Add a free `GEMINI_API_KEY` from [aistudio.google.com](https://aistudio.google.com) for AI topic + micro-quiz extraction. If left blank, ClassPulse automatically uses its built-in offline PDF heading extractor.

### 3. Run Locally
```bash
npm install
npm run dev
```
Open `http://localhost:3000` in your browser!

### 4. Deploy to Vercel (Free Hobby Plan)
1. Push this repository to GitHub (or install Vercel CLI: `npm i -g vercel`).
2. Import the repo in [vercel.com](https://vercel.com), add the same `.env` variables in **Project Settings → Environment Variables**, and click **Deploy**.
