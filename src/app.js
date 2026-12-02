require('dotenv').config();
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');

const authRoutes = require('./routes/authRoutes');
const lectureRoutes = require('./routes/lectureRoutes');
const feedbackRoutes = require('./routes/feedbackRoutes');
const qaRoutes = require('./routes/qaRoutes');
const pollRoutes = require('./routes/pollRoutes');
const reportRoutes = require('./routes/reportRoutes');

const app = express();

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// Serve static frontend locally (on Vercel, public/ is served by the CDN)
app.use(express.static(path.join(__dirname, '..', 'public')));

// API Routes
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'ClassPulse API', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/lectures', lectureRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/questions', qaRoutes);
app.use('/api/polls', pollRoutes);
app.use('/api/reports', reportRoutes);

module.exports = app;
