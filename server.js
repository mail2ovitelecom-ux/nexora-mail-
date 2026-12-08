// Nexora Dash Cam Mail Sender — full sending app
// Run: npm install && cp .env.example .env && npm start
// Then open http://localhost:3000
// Sending uses Gmail SMTP with an App Password. See .env.example and README.md.
require('dotenv').config();
const express = require('express');
const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname;
app.use(express.static(PUBLIC_DIR));
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

const DB_PATH = fs.existsSync(path.join(__dirname, 'data')) ? path.join(__dirname, 'data', 'db.json') : path.join(__dirname, 'db.json');
const TEMPLATES_PATH = fs.existsSync(path.join(__dirname, 'data', 'templates.json')) ? path.join(__dirname, 'data', 'templates.json') : path.join(__dirname, 'templates.json');

function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); }
  catch { return { subscribers: [], campaigns: [] }; }
}
function saveDb(db) { fs.mkdirSync(path.dirname(DB_PATH), { recursive: true }); fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }
function loadTemplates() { return JSON.parse(fs.readFileSync(TEMPLATES_PATH, 'utf8')); }

function render(text, sub) {
  return String(text || '')
    .replaceAll('{{name}}', sub.name || 'there')
    .replaceAll('{{email}}', sub.email || '');
}

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
    throw new Error('Gmail is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in .env (see .env.example).');
  }
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
  return transporter;
}

// Dashboard counts
app.get('/api/dashboard', (req, res) => {
  const db = loadDb();
  const sent = db.campaigns.reduce((n, c) => n + (c.sent || 0), 0);
  res.json({
    subscribers: db.subscribers.filter(s => s.status !== 'unsubscribed').length,
    campaigns: db.campaigns.length,
    emailsSent: sent,
    recentCampaigns: db.campaigns.slice(-5).reverse(),
  });
});

// Templates
app.get('/api/templates', (req, res) => res.json(loadTemplates()));

// Audience
app.get('/api/subscribers', (req, res) => res.json(loadDb().subscribers));
app.post('/api/subscribers', (req, res) => {
  const { name, email } = req.body || {};
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'A valid email is required.' });
  }
  const db = loadDb();
  if (db.subscribers.some(s => s.email.toLowerCase() === email.toLowerCase())) {
    return res.status(409).json({ error: 'That email is already subscribed.' });
  }
  const sub = { id: Date.now(), name: name || '', email, status: 'subscribed', createdAt: new Date().toISOString() };
  db.subscribers.push(sub); saveDb(db);
  res.status(201).json(sub);
});
app.post('/api/subscribers/:id/unsubscribe', (req, res) => {
  const db = loadDb();
  const sub = db.subscribers.find(s => String(s.id) === req.params.id);
  if (!sub) return res.status(404).json({ error: 'Subscriber not found.' });
  sub.status = 'unsubscribed'; saveDb(db); res.json(sub);
});
app.delete('/api/subscribers/:id', (req, res) => {
  const db = loadDb();
  db.subscribers = db.subscribers.filter(s => String(s.id) !== req.params.id);
  saveDb(db); res.json({ ok: true });
});

// Campaigns
app.get('/api/campaigns', (req, res) => res.json(loadDb().campaigns.slice().reverse()));
app.post('/api/campaigns/send', async (req, res) => {
  const { templateId, subject, body } = req.body || {};
  const templates = loadTemplates();
  const template = templates.find(t => t.id === templateId);
  if (!template && !body) return res.status(400).json({ error: 'Choose a template.' });
  const db = loadDb();
  const recipients = db.subscribers.filter(s => s.status !== 'unsubscribed');
  if (!recipients.length) return res.status(400).json({ error: 'No subscribed subscribers yet. Add one first.' });

  let mailer;
  try { mailer = getTransporter(); } catch (e) { return res.status(500).json({ error: e.message }); }

  const finalSubject = subject || template.subject;
  const finalBody = body || template.body;
  const results = [];
  for (const sub of recipients) {
    try {
      await mailer.sendMail({
        from: `"${process.env.FROM_NAME || 'Nexora Dash Cam'}" <${process.env.FROM_EMAIL || process.env.GMAIL_USER}>`,
        to: sub.email,
        subject: render(finalSubject, sub),
        text: render(finalBody, sub),
      });
      results.push({ email: sub.email, status: 'sent' });
    } catch (e) {
      results.push({ email: sub.email, status: 'failed', error: e.message });
    }
  }
  const sent = results.filter(r => r.status === 'sent').length;
  const campaign = {
    id: Date.now(), templateId: template ? template.id : null,
    subject: finalSubject, sent, failed: results.length - sent,
    total: results.length, results, createdAt: new Date().toISOString(),
  };
  db.campaigns.push(campaign); saveDb(db);
  res.json(campaign);
});

// Test email to one address
app.post('/api/test-email', async (req, res) => {
  const { to, templateId } = req.body || {};
  if (!to) return res.status(400).json({ error: 'To address is required.' });
  const template = loadTemplates().find(t => t.id === templateId) || loadTemplates()[0];
  let mailer;
  try { mailer = getTransporter(); } catch (e) { return res.status(500).json({ error: e.message }); }
  try {
    await mailer.sendMail({
      from: `"${process.env.FROM_NAME || 'Nexora Dash Cam'}" <${process.env.FROM_EMAIL || process.env.GMAIL_USER}>`,
      to, subject: render(template.subject, { name: 'there', email: to }),
      text: render(template.body, { name: 'there', email: to }),
    });
    res.json({ ok: true, sentTo: to });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Nexora Mail Sender running at http://localhost:${PORT}`));
