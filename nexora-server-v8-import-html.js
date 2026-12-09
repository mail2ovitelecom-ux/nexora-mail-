// Nexora Dash Cam Mail Sender — full sending app (v8: scheduling + bulk import + HTML/logo emails + spam fixes)
// Run: npm install && cp .env.example .env && npm start
// Then open http://localhost:3000
// Sending uses the Gmail API over HTTPS (port 443) — no SMTP, so Render's
// SMTP timeout does not apply. Needs OAuth credentials in env vars:
//   GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_USER
// Campaigns can be sent now or scheduled for a later date/time (Asia/Dhaka).
// Scheduled campaigns are stored in the JSON db file, so they survive a
// server restart; a checker runs every 30 seconds and on startup.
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
  const GMAIL_CLIENT_ID = String(process.env.GMAIL_CLIENT_ID || '').trim();
  const GMAIL_CLIENT_SECRET = String(process.env.GMAIL_CLIENT_SECRET || '').trim();
  const GMAIL_REFRESH_TOKEN = String(process.env.GMAIL_REFRESH_TOKEN || '').trim();
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) {
    throw new Error('Gmail API is not configured. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN in Render Environment.');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET, refresh_token: GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error('Gmail token refresh failed: HTTP', res.status, body.slice(0, 500));
    throw new Error('Gmail token refresh failed: HTTP ' + res.status + ' ' + body.slice(0, 300));
  }
  const data = await res.json();
  if (!data.access_token) throw new Error('Gmail token refresh gave no access token.');
  cachedToken = data.access_token;
  cachedTokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  return cachedToken;
}
const LOGO_URL = process.env.LOGO_URL || 'https://nexora-mail-sender.onrender.com/nexora-logo.jpg';
const SITE_URL = process.env.SITE_URL || 'https://nexora-mail-sender.onrender.com';
function escHtml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function buildHtml(text, sub){
  const paras = escHtml(text).split(/\n\n+/).map(p => '<p style="margin:0 0 14px;line-height:1.6;color:#222">' + p.replace(/\n/g,'<br>') + '</p>').join('');
  return '<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif">'
    + '<div style="max-width:600px;margin:0 auto;background:#fff;padding:24px">'
    + '<div style="background:#000;padding:16px;text-align:center"><img src="' + LOGO_URL + '" alt="Nexora Dash Cam" style="max-width:260px;height:auto"></div>'
    + '<div style="padding:20px 4px 0">' + paras + '</div>'
    + '<hr style="border:0;border-top:1px solid #eee;margin:24px 0 12px">'
    + '<p style="font-size:12px;color:#888;line-height:1.6">You are receiving this because you subscribed to Nexora Dash Cam updates at ' + escHtml(sub.email||'') + '.<br>'
    + 'To stop these emails, <a href="mailto:' + (process.env.GMAIL_USER||'mail2ovitelecom@gmail.com') + '?subject=Unsubscribe">unsubscribe here</a> or reply with "Unsubscribe".<br>'
    + 'Nexora Dash Cam · ' + SITE_URL + '</p></div></body></html>';
}
async function sendViaGmailApi(mail) {
  const token = await getAccessToken();
  const from = mail.from || ('"' + (process.env.FROM_NAME || 'Nexora Dash Cam') + '" <' + (process.env.FROM_EMAIL || process.env.GMAIL_USER) + '>');
  const boundary = 'nexora-' + Date.now();
  const html = mail.html || buildHtml(mail.text || '', { email: mail.to });
  const unsub = 'mailto:' + (process.env.GMAIL_USER || 'mail2ovitelecom@gmail.com') + '?subject=Unsubscribe';
  const raw = [
    'From: ' + from, 'To: ' + mail.to, 'Subject: ' + mail.subject,
    'MIME-Version: 1.0',
    'List-Unsubscribe: <' + unsub + '>',
    'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
    'Precedence: bulk',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"', '',
    '--' + boundary, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '',
    mail.text || '', '--' + boundary,
    'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '',
    html, '--' + boundary + '--', ''
  ].join('\r\n');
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
// Only refreshes the access token — it does NOT call the Gmail profile
// endpoint, because this token has send-only scope (gmail.send) and the
// profile call returns HTTP 403 even though sending works fine.
app.get('/api/mail-status', async (req, res) => {
  try {
    await getAccessToken();
    res.json({ ok: true, via: 'gmail-api' });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Dashboard counts
app.get('/api/dashboard', (req, res) => {
  const db = loadDb();
  const sent = db.campaigns.reduce((n, c) => n + (c.sent || 0), 0);
  const scheduled = db.campaigns.filter(c => c.status === 'scheduled').length;
  res.json({
    subscribers: db.subscribers.filter(s => s.status !== 'unsubscribed').length,
    campaigns: db.campaigns.length,
    scheduled,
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
// Bulk import: POST /api/subscribers/import with { subscribers: [{name,email}] }
// or { csv: "Name,Email\nOvi,ovi@example.com\n..." } — paste from Excel, or
// upload a .csv file saved from Excel (File > Save As > CSV). Duplicates and
// bad emails are reported, not added twice.
app.post('/api/subscribers/import', (req, res) => {
  const db = loadDb();
  const seen = new Set(db.subscribers.map(s => s.email.toLowerCase()));
  let rows = [];
  if (Array.isArray(req.body && req.body.subscribers)) rows = req.body.subscribers;
  else if (typeof (req.body && req.body.csv) === 'string') {
    rows = req.body.csv.split(/\r?\n/).filter(Boolean).map(line => {
      const parts = line.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
      if (parts.length >= 2) return { name: parts[0], email: parts[1] };
      return { name: '', email: parts[0] };
    });
  } else return res.status(400).json({ error: 'Send { subscribers: [...] } or { csv: "..." }.' });
  // Skip a header row like Name,Email
  rows = rows.filter(r => r.email && !/^email$/i.test(r.email.trim()));
  let added = 0, duplicates = 0, invalid = 0;
  for (const row of rows) {
    const email = String(row.email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { invalid++; continue; }
    if (seen.has(email.toLowerCase())) { duplicates++; continue; }
    seen.add(email.toLowerCase());
    db.subscribers.push({ id: Date.now() + added, name: String(row.name || '').trim(), email, status: 'subscribed', createdAt: new Date().toISOString() });
    added++;
  }
  saveDb(db);
  res.json({ added, duplicates, invalid, total: db.subscribers.length });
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

// ---- Campaign sending (shared by send-now and the scheduler) ----
async function deliverCampaign(campaign) {
  const db = loadDb();
  const recipients = db.subscribers.filter(s => s.status !== 'unsubscribed');
  const results = [];
  for (const sub of recipients) {
    try {
      await sendViaGmailApi({
        from: `"${process.env.FROM_NAME || 'Nexora Dash Cam'}" <${process.env.FROM_EMAIL || process.env.GMAIL_USER}>`,
        to: sub.email,
        subject: render(campaign.subject, sub),
        text: render(campaign.body || '', sub),
      });
      results.push({ email: sub.email, status: 'sent' });
      await new Promise(r => setTimeout(r, 800));
    } catch (e) {
      console.error('sendMail failed for', sub.email, e.message);
      results.push({ email: sub.email, status: 'failed', error: e.message });
    }
  }
  return results;
}

// ---- Campaign scheduling ----
// Asia/Dhaka is UTC+6 all year (no daylight saving). A sendAt value with no
// timezone (e.g. "2026-12-10T10:00" from a datetime-local picker) is treated
// as Dhaka local time. A value with Z or an offset is used as given.
function parseSendAt(sendAt) {
  if (typeof sendAt !== 'string' || !sendAt.trim()) return null;
  const s = sendAt.trim();
  const naive = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (naive) {
    const [, y, mo, d, h, mi, sec] = naive;
    // Dhaka local -> UTC is minus 6 hours.
    return new Date(Date.UTC(+y, +mo - 1, +d, +h - 6, +mi, +(sec || 0)));
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function resolveTemplateAndContent(templateId, subject, body) {
  const templates = loadTemplates();
  const template = templates.find(t => t.id === templateId);
  if (!template && !body) return { error: 'Choose a template.' };
  return {
    template: template || null,
    subject: subject || (template && template.subject) || '',
    body: body || (template && template.body) || '',
  };
}

// Campaigns
app.get('/api/campaigns', (req, res) => res.json(loadDb().campaigns.slice().reverse()));

// Scheduled campaigns only (not yet sent), newest first.
app.get('/api/campaigns/scheduled', (req, res) => {
  const db = loadDb();
  const scheduled = db.campaigns
    .filter(c => c.status === 'scheduled')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(scheduled);
});

app.post('/api/campaigns/send', async (req, res) => {
  const { templateId, subject, body } = req.body || {};
  const resolved = resolveTemplateAndContent(templateId, subject, body);
  if (resolved.error) return res.status(400).json({ error: resolved.error });
  const db = loadDb();
  const recipients = db.subscribers.filter(s => s.status !== 'unsubscribed');
  if (!recipients.length) return res.status(400).json({ error: 'No subscribed subscribers yet. Add one first.' });

  const campaign = {
    id: Date.now(), templateId: resolved.template ? resolved.template.id : null,
    subject: resolved.subject, body: resolved.body,
    status: 'sent', sent: 0, failed: 0, total: recipients.length,
    results: [], createdAt: new Date().toISOString(), sentAt: null,
  };
  const results = await deliverCampaign(campaign);
  campaign.results = results;
  campaign.sent = results.filter(r => r.status === 'sent').length;
  campaign.failed = results.length - campaign.sent;
  campaign.total = results.length;
  campaign.sentAt = new Date().toISOString();
  db.campaigns.push(campaign); saveDb(db);
  res.json(campaign);
});

// Schedule a campaign for later. sendAt: ISO datetime; no timezone = Dhaka.
app.post('/api/campaigns/schedule', (req, res) => {
  const { templateId, subject, body, sendAt } = req.body || {};
  const resolved = resolveTemplateAndContent(templateId, subject, body);
  if (resolved.error) return res.status(400).json({ error: resolved.error });
  const when = parseSendAt(sendAt);
  if (!when) return res.status(400).json({ error: 'Choose a valid date and time to send.' });
  if (when.getTime() <= Date.now()) {
    return res.status(400).json({ error: 'The scheduled time must be in the future.' });
  }
  const db = loadDb();
  const campaign = {
    id: Date.now(), templateId: resolved.template ? resolved.template.id : null,
    subject: resolved.subject, body: resolved.body,
    status: 'scheduled', scheduledFor: when.toISOString(),
    sent: 0, failed: 0, total: 0, results: [],
    createdAt: new Date().toISOString(), sentAt: null, cancelledAt: null,
  };
  db.campaigns.push(campaign); saveDb(db);
  res.status(201).json(campaign);
});

// Cancel a scheduled campaign (only while it is still scheduled).
app.post('/api/campaigns/:id/cancel', (req, res) => {
  const db = loadDb();
  const campaign = db.campaigns.find(c => String(c.id) === req.params.id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
  if (campaign.status !== 'scheduled') {
    return res.status(400).json({ error: 'Only a scheduled campaign can be cancelled (this one is ' + campaign.status + ').' });
  }
  campaign.status = 'cancelled';
  campaign.cancelledAt = new Date().toISOString();
  saveDb(db);
  res.json(campaign);
});

// Send any scheduled campaigns whose time has come. Runs every 30 seconds
// and once on startup, so scheduled campaigns survive a server restart.
// A campaign is marked sent (with its sent/failed counts) after delivery is
// attempted for every subscriber at send time — even if Gmail is
// unconfigured, each attempt fails cleanly and is recorded, never crashes.
let schedulerRunning = false;
async function processDueCampaigns() {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    const db = loadDb();
    const due = db.campaigns.filter(c => c.status === 'scheduled' && c.scheduledFor && new Date(c.scheduledFor).getTime() <= Date.now());
    for (const campaign of due) {
      console.log('Sending scheduled campaign', campaign.id, campaign.subject, 'scheduled for', campaign.scheduledFor);
      const results = await deliverCampaign(campaign);
      // Re-read the db so a cancel/save made while sending is not lost.
      const fresh = loadDb();
      const stored = fresh.campaigns.find(c => String(c.id) === String(campaign.id));
      if (!stored || stored.status !== 'scheduled') continue; // cancelled while sending
      stored.results = results;
      stored.sent = results.filter(r => r.status === 'sent').length;
      stored.failed = results.length - stored.sent;
      stored.total = results.length;
      stored.status = 'sent';
      stored.sentAt = new Date().toISOString();
      saveDb(fresh);
      console.log('Scheduled campaign', campaign.id, 'done:', stored.sent, 'sent,', stored.failed, 'failed of', stored.total);
    }
  } catch (e) {
    console.error('Scheduled campaign checker failed:', e.message);
  } finally {
    schedulerRunning = false;
  }
}
setInterval(processDueCampaigns, 30000);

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
app.listen(PORT, () => {
  console.log(`Nexora Mail Sender running at http://localhost:${PORT}`);
  // Pick up any scheduled campaigns that became due while the server was down.
  processDueCampaigns();
});
