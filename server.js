// Nexora Dash Cam Mail Sender — full sending app
// Run: npm install && cp .env.example .env && npm start
// Then open http://localhost:3000
// Sending uses Gmail SMTP with an App Password. See .env.example and README.md.
require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
// Log every request so Render logs show whether /api/test-email was reached.
app.use((req, res, next) => { console.log(new Date().toISOString(), req.method, req.url); next(); });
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

// Gmail API sending over HTTPS (port 443) — no SMTP, so Render's SMTP
// timeout does not apply. Needs OAuth credentials in Render env vars:
//   GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_USER
let cachedToken = null;
let cachedTokenExpiresAt = 0;
async function getAccessToken() {
  if (cachedToken && Date.now() < cachedTokenExpiresAt - 60000) return cachedToken;
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = process.env;
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) {
    throw new Error('Gmail API is not configured. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN in Render Environment.');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET, refresh_token: GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) { const errText = await res.text().catch(() => ''); console.error('Gmail token refresh failed', res.status, errText, 'clientId=', GMAIL_CLIENT_ID, 'secretLen=', (GMAIL_CLIENT_SECRET || '').length, 'refreshLen=', (GMAIL_REFRESH_TOKEN || '').length); throw new Error('Gmail token refresh failed: HTTP ' + res.status); }
  const data = await res.json();
  if (!data.access_token) throw new Error('Gmail token refresh gave no access token.');
  cachedToken = data.access_token;
  cachedTokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  return cachedToken;
}
async function sendViaGmailApi(mail) {
  const token = await getAccessToken();
  const from = mail.from || ('"' + (process.env.FROM_NAME || 'Nexora Dash Cam') + '" <' + (process.env.FROM_EMAIL || process.env.GMAIL_USER) + '>');
  const raw = ['From: ' + from, 'To: ' + mail.to, 'Subject: ' + mail.subject, 'Content-Type: text/plain; charset=utf-8', '', mail.text].join('\r\n');
  const encoded = Buffer.from(raw, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: encoded }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error('Gmail API send failed: HTTP ' + res.status + ' ' + body.slice(0, 300));
  }
  return res.json();
}

// Fail fast instead of hanging forever on a stuck send.
function sendWithTimeout(mailer, mail, ms = 20000) {
  return Promise.race([
    mailer.sendMail(mail),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Connection timeout')), ms)),
  ]);
}

// Diagnose Gmail API without sending: GET /api/mail-status
app.get('/api/mail-status', async (req, res) => {
  try {
    const token = await getAccessToken();
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return res.status(500).json({ ok: false, error: 'Gmail API profile failed: HTTP ' + r.status });
    const profile = await r.json();
    res.json({ ok: true, user: profile.emailAddress, via: 'gmail-api' });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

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

  const finalSubject = subject || template.subject;
  const finalBody = body || template.body;
  const results = [];
  for (const sub of recipients) {
    try {
      await sendViaGmailApi({
        from: `"${process.env.FROM_NAME || 'Nexora Dash Cam'}" <${process.env.FROM_EMAIL || process.env.GMAIL_USER}>`,
        to: sub.email,
        subject: render(finalSubject, sub),
        text: render(finalBody, sub),
      });
      results.push({ email: sub.email, status: 'sent' });
    } catch (e) {
      console.error('sendMail failed for', sub.email, e.message);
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
  try {
    await sendViaGmailApi({
      from: `"${process.env.FROM_NAME || 'Nexora Dash Cam'}" <${process.env.FROM_EMAIL || process.env.GMAIL_USER}>`,
      to, subject: render(template.subject, { name: 'there', email: to }),
      text: render(template.body, { name: 'there', email: to }),
    });
    res.json({ ok: true, sentTo: to });
  } catch (e) { console.error('test-email failed:', e.message); res.status(500).json({ error: e.message }); }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Nexora Mail Sender running at http://localhost:${PORT}`));
