// Nexora Dash Cam Mail Sender — full sending app (v12: v11 + phone numbers + SMS via Twilio)
// v12 adds a phone field on subscribers and SMS sending through Twilio over
// HTTPS (no new dependencies). Env vars: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
// TWILIO_FROM (E.164, e.g. +15551234567). SMS is a paid Twilio service.
// v11 adds a public Nexora site (/website), an embeddable signup form (/embed.js,
// snippet from GET /api/embed-code), a public subscribe endpoint (POST /api/subscribe)
// and CORS on subscriber signup only, so the embed form works from any website.
// v10.2 adds purchase fields, predefined segments (VIP, first-time, repeat,
// high-spender, recent-buyer, never-purchased, lapsed, new-subscriber) and
// saved custom segments on top of v10 campaign management.
// Klaviyo-style campaign management: drafts, audience lists/segments, A/B tests,
// UTM + open/click tracking, analytics, scheduling. Email provider: Gmail API
// over HTTPS (no SMTP, no SES/SendGrid). Single-user app — no login/auth.
// Data: JSON files (db.json, templates.json). Run: npm install && npm start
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
app.use(express.json({ limit: '5mb' }));
// Log every request so Render logs show whether /api/test-email was reached.
app.use((req, res, next) => { console.log(new Date().toISOString(), req.method, req.url); next(); });
// CORS for public subscriber signup ONLY, so the embed form works from any
// website. Other endpoints stay same-origin (no CORS headers).
function signupCors(req, res, next) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}
app.use('/api/subscribers', signupCors);
app.use('/api/subscribe', signupCors);
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname;
app.use(express.static(PUBLIC_DIR));
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
// ---- Website integration (v11) ----
// Public Nexora site and the embeddable signup form. Files live in the app
// root (flat layout) or in public/ — whichever exists.
function websiteFile(name) {
  const root = path.join(__dirname, name);
  if (fs.existsSync(root)) return root;
  return path.join(PUBLIC_DIR, name);
}
app.get('/website', (req, res) => res.sendFile(websiteFile('nexora-public-site.html')));
app.get('/embed.js', (req, res) => { res.type('application/javascript'); res.sendFile(websiteFile('nexora-embed.js')); });
app.get('/api/embed-code', (req, res) => {
  const base = (process.env.SITE_URL || 'https://nexora-mail-sender.onrender.com').replace(/\/$/, '');
  res.json({ snippet: '<div data-nexora-form></div>\n<script src="' + base + '/embed.js"></' + 'script>' });
});

const DB_PATH = fs.existsSync(path.join(__dirname, 'data')) ? path.join(__dirname, 'data', 'db.json') : path.join(__dirname, 'db.json');
const TEMPLATES_PATH = fs.existsSync(path.join(__dirname, 'data', 'templates.json')) ? path.join(__dirname, 'data', 'templates.json') : path.join(__dirname, 'templates.json');

function normPhone(p) {
  if (p === undefined || p === null) return '';
  return String(p).replace(/[\s\-()]/g, '').trim();
}
function isValidPhone(p) {
  return /^\+[1-9]\d{7,14}$/.test(normPhone(p));
}
function normSub(s) {
  s = s || {};
  return {
    id: s.id != null ? s.id : Date.now(),
    name: s.name || '', email: s.email || '', status: s.status || 'subscribed',
    tags: Array.isArray(s.tags) ? s.tags : (typeof s.tags === 'string' && s.tags ? s.tags.split(/[;,]/).map(t => t.trim()).filter(Boolean) : []),
    location: s.location || 'USA', phone: normPhone(s.phone), engaged: s.engaged !== false, suppressed: !!s.suppressed,
    source: s.source || '',
    purchases: Math.max(0, parseInt(s.purchases, 10) || 0),
    totalSpent: Math.max(0, parseFloat(s.totalSpent) || 0),
    lastPurchaseAt: s.lastPurchaseAt ? String(s.lastPurchaseAt) : null,
    firstPurchaseAt: s.firstPurchaseAt ? String(s.firstPurchaseAt) : null,
    createdAt: s.createdAt || new Date().toISOString(),
  };
}
function normCampaign(c) {
  c = c || {};
  const st = c.stats || {};
  return {
    id: c.id != null ? c.id : Date.now(),
    name: c.name || c.subject || 'Untitled campaign', type: c.type || 'email',
    tags: Array.isArray(c.tags) ? c.tags : [], description: c.description || '',
    status: c.status || (c.sentAt ? 'sent' : 'draft'),
    audience: Object.assign({ lists: [], segments: [], include: [], exclude: [], smartSending: false }, c.audience || {}),
    templateId: c.templateId || null, subject: c.subject || '', previewText: c.previewText || '',
    senderName: c.senderName || 'Nexora Dash Cam', senderEmail: c.senderEmail || process.env.GMAIL_USER || '',
    replyTo: c.replyTo || '', body: c.body || '', htmlBody: c.htmlBody || '', imageUrl: c.imageUrl || '',
    utm: Object.assign({ source: '', medium: '', campaign: '' }, c.utm || {}),
    abTest: Object.assign({ enabled: false, field: 'subject', variantA: '', variantB: '', testPercent: 20, winnerMetric: 'opens', winner: null, testRecipients: [], pendingRecipients: [] }, c.abTest || {}),
    scheduledFor: c.scheduledFor || null, timezone: c.timezone || 'Asia/Dhaka',
    sentAt: c.sentAt || null, cancelledAt: c.cancelledAt || null,
    sent: c.sent || 0, failed: c.failed || 0, total: c.total || 0,
    results: Array.isArray(c.results) ? c.results : [],
    events: Array.isArray(c.events) ? c.events : [],
    stats: {
      sent: st.sent != null ? st.sent : (c.sent || 0), delivered: st.delivered != null ? st.delivered : (c.sent || 0),
      opened: st.opened || 0, clicked: st.clicked || 0, bounced: st.bounced || 0, unsubscribed: st.unsubscribed || 0,
      opensByVariant: Object.assign({ A: 0, B: 0 }, st.opensByVariant || {}),
      clicksByVariant: Object.assign({ A: 0, B: 0 }, st.clicksByVariant || {}),
    },
    createdAt: c.createdAt || new Date().toISOString(),
  };
}
function loadDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    db.subscribers = (db.subscribers || []).map(normSub);
    db.campaigns = (db.campaigns || []).map(normCampaign);
    db.segments = (db.segments || []).filter(x => x && x.id && x.name && Array.isArray(x.rules));
    db.smsCampaigns = Array.isArray(db.smsCampaigns) ? db.smsCampaigns : [];
    return db;
  } catch { return { subscribers: [], campaigns: [], segments: [], smsCampaigns: [] }; }
}
function computeStats(c) {
  const res = c.results || [];
  const sent = res.filter(r => r.status === 'sent').length;
  const failed = res.filter(r => r.status === 'failed').length;
  const opened = res.filter(r => r.opened).length;
  const clicked = res.filter(r => r.clicked).length;
  const unsub = (c.events || []).filter(e => e.type === 'unsubscribe').length;
  const opensByVariant = { A: 0, B: 0 }, clicksByVariant = { A: 0, B: 0 };
  res.forEach(r => {
    if (r.variant && opensByVariant[r.variant] !== undefined) {
      if (r.opened) opensByVariant[r.variant]++;
      if (r.clicked) clicksByVariant[r.variant]++;
    }
  });
  c.stats = { sent, delivered: sent, opened, clicked, bounced: failed, unsubscribed: unsub, opensByVariant, clicksByVariant };
  c.sent = sent; c.failed = failed; c.total = res.length;
  return c.stats;
}

// ---- Audience segments (v10.2) ----
// Predefined segments. VIP = tagged "vip" OR spent $200+ OR bought 3+ times.
// Segments combine with AND in resolveAudience (each narrows the pool).
const DAY_MS = 24 * 3600 * 1000;
function daysSince(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / DAY_MS;
}
function isVip(x) {
  return (x.tags || []).some(t => String(t).toLowerCase() === 'vip') || (x.totalSpent || 0) >= 200 || (x.purchases || 0) >= 3;
}
const PREDEFINED_SEGMENTS = [
  { id: 'vip', name: 'VIP audience', description: 'Tagged VIP, or spent $200+, or bought 3+ times', match: isVip },
  { id: 'first-time', name: 'First-time buyers', description: 'Bought exactly once', match: x => (x.purchases || 0) === 1 },
  { id: 'repeat', name: 'Repeat buyers', description: 'Bought 2 or more times', match: x => (x.purchases || 0) >= 2 },
  { id: 'high-spender', name: 'High spenders', description: 'Spent $500 or more in total', match: x => (x.totalSpent || 0) >= 500 },
  { id: 'recent-buyer', name: 'Recent buyers', description: 'Bought in the last 30 days', match: x => { const d = daysSince(x.lastPurchaseAt); return d !== null && d <= 30; } },
  { id: 'never-purchased', name: 'Never purchased', description: 'Subscribed but never bought anything', match: x => (x.purchases || 0) === 0 },
  { id: 'lapsed', name: 'Lapsed customers', description: 'Bought before, but nothing in the last 90 days', match: x => (x.purchases || 0) > 0 && (daysSince(x.lastPurchaseAt) === null || daysSince(x.lastPurchaseAt) > 90) },
  { id: 'new-subscriber', name: 'New subscribers', description: 'Joined in the last 7 days and has not bought yet', match: x => { const d = daysSince(x.createdAt); return d !== null && d <= 7 && (x.purchases || 0) === 0; } },
];
const CUSTOM_SEGMENT_FIELDS = ['purchases', 'totalSpent', 'lastPurchaseDays', 'tag', 'location', 'engaged', 'createdDays'];
const CUSTOM_SEGMENT_OPS = ['>=', '<=', '==', 'contains'];
function segmentFieldValue(x, field) {
  switch (field) {
    case 'purchases': return x.purchases || 0;
    case 'totalSpent': return x.totalSpent || 0;
    case 'lastPurchaseDays': { const d = daysSince(x.lastPurchaseAt); return d === null ? 99999 : d; }
    case 'createdDays': { const d = daysSince(x.createdAt); return d === null ? 99999 : d; }
    case 'tag': return (x.tags || []).join(' ');
    case 'location': return x.location || '';
    case 'engaged': return x.engaged !== false;
    default: return null;
  }
}
function matchCustomRule(x, rule) {
  const v = segmentFieldValue(x, rule.field);
  const raw = rule.value;
  if (rule.op === 'contains') return String(v).toLowerCase().includes(String(raw).toLowerCase());
  if (rule.field === 'engaged') {
    const want = String(raw).toLowerCase() === 'true' || raw === true;
    return rule.op === '==' ? v === want : v !== want;
  }
  const n = parseFloat(raw);
  if (Number.isNaN(n)) return false;
  if (rule.op === '>=') return v >= n;
  if (rule.op === '<=') return v <= n;
  if (rule.op === '==') return v === n;
  return false;
}
function matchCustomSegment(x, seg) {
  return (seg.rules || []).every(r => matchCustomRule(x, r));
}
function segmentMatches(x, segName, db) {
  const pre = PREDEFINED_SEGMENTS.find(p => p.id === segName);
  if (pre) return pre.match(x);
  if (String(segName).startsWith('custom:')) {
    const seg = (db.segments || []).find(c => String(c.id) === String(segName).slice(7));
    return seg ? matchCustomSegment(x, seg) : false;
  }
  return false;
}
function eligiblePool(db) {
  return (db.subscribers || []).filter(x => x.status !== 'unsubscribed' && !x.suppressed);
}

// Recipient resolution: subscribed + not suppressed, then lists (tag match),
// segments (engaged / inactive / recent / location:<v> / tag:<v>), include and
// exclude emails, dedupe, and Smart Sending (skip anyone emailed in the
// last 16 hours).
function resolveAudience(db, audience) {
  const aud = Object.assign({ lists: [], segments: [], include: [], exclude: [], smartSending: false }, audience || {});
  const all = db.subscribers || [];
  let excludedUnsubscribed = 0, excludedSuppressed = 0;
  let pool = all.filter(sub => {
    if (sub.status === 'unsubscribed') { excludedUnsubscribed++; return false; }
    if (sub.suppressed) { excludedSuppressed++; return false; }
    return true;
  });
  if (aud.lists && aud.lists.length) {
    const lists = aud.lists.map(x => String(x).toLowerCase());
    pool = pool.filter(sub => (sub.tags || []).some(t => lists.includes(String(t).toLowerCase())));
  }
  for (const seg of (aud.segments || [])) {
    const sg = String(seg);
    if (sg === 'engaged') pool = pool.filter(x => x.engaged !== false);
    else if (sg === 'inactive') pool = pool.filter(x => x.engaged === false);
    else if (sg === 'recent') pool = pool.filter(x => Date.now() - new Date(x.createdAt).getTime() < 30 * 24 * 3600 * 1000);
    else if (sg.startsWith('location:')) { const v = sg.slice(9).toLowerCase(); pool = pool.filter(x => (x.location || '').toLowerCase().includes(v)); }
    else if (sg.startsWith('tag:')) { const v = sg.slice(4).toLowerCase(); pool = pool.filter(x => (x.tags || []).some(t => String(t).toLowerCase() === v)); }
    else if (PREDEFINED_SEGMENTS.some(p => p.id === sg) || sg.startsWith('custom:')) pool = pool.filter(x => segmentMatches(x, sg, db));
  }
  const byEmail = new Map(all.map(x => [String(x.email).toLowerCase(), x]));
  for (const em of (aud.include || [])) {
    const sub = byEmail.get(String(em).trim().toLowerCase());
    if (sub && sub.status !== 'unsubscribed' && !sub.suppressed && !pool.some(p => p.email.toLowerCase() === sub.email.toLowerCase())) pool.push(sub);
  }
  const excl = new Set((aud.exclude || []).map(e => String(e).trim().toLowerCase()));
  pool = pool.filter(x => !excl.has(String(x.email).toLowerCase()));
  const seen = new Set(); let duplicatesRemoved = 0;
  pool = pool.filter(x => { const k = String(x.email).toLowerCase(); if (seen.has(k)) { duplicatesRemoved++; return false; } seen.add(k); return true; });
  let excludedSmart = 0;
  if (aud.smartSending) {
    const cutoff = Date.now() - 16 * 3600 * 1000;
    const recent = new Set();
    for (const camp of db.campaigns || []) {
      if (camp.sentAt && new Date(camp.sentAt).getTime() >= cutoff) {
        (camp.results || []).forEach(r => { if (r.status === 'sent') recent.add(String(r.email).toLowerCase()); });
      }
    }
    const before = pool.length;
    pool = pool.filter(x => !recent.has(String(x.email).toLowerCase()));
    excludedSmart = before - pool.length;
  }
  return { recipients: pool, estimatedRecipients: pool.length, duplicatesRemoved, excludedUnsubscribed, excludedSuppressed, excludedSmart };
}
function saveDb(db) { fs.mkdirSync(path.dirname(DB_PATH), { recursive: true }); fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }
// Default templates (the 7 existing + 7 new in templates-v9-defaults.json).
// If templates.json is missing, empty or invalid, the server seeds it with
// these so the app always starts with a full template set.
const DEFAULT_TEMPLATES = [{"body": "Hi {{name}},\n\nWelcome to Nexora Dash Cam \u2014 and great timing: we have just launched!\n\nWe're excited to announce the recent launch of Nexora Dash Cam, our new dashboard camera made to help every driver see the road clearly and drive with confidence.\n\nWhy we launched Nexora Dash Cam:\nEvery day, drivers face moments that matter \u2014 a sudden stop, a close call, a journey worth remembering. Nexora Dash Cam is here to record those moments in clear video, so you have real proof, real protection, and peace of mind on every trip.\n\nAs a welcome subscriber, you'll be the first to:\n- Discover the new Nexora Dash Cam and its features\n- Learn simple setup, installation, and parking-mode tips\n- Get firmware updates, care guides, and driving-safety stories\n- Receive subscriber-only launch offers before anyone else\n\nThis is just the beginning. We're building Nexora Dash Cam for drivers everywhere \u2014 and you're now part of the launch community at {{email}}.\n\nHelp us spread the word: tell a friend who drives that Nexora Dash Cam has launched.\n\nNeed help or have a question? Just reply to this email \u2014 we read every reply.\n\nDrive safe, and welcome aboard,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "id": "welcome", "name": "Nexora Dash Cam \u2014 Profile Welcome", "preheader": "We just launched Nexora Dash Cam \u2014 welcome to safer, clearer driving.", "subject": "Welcome, {{name}} \u2014 Nexora Dash Cam has just launched!", "type": "welcome", "htmlBody": "", "imageUrl": ""}, {"body": "Hi {{name}},\n\nYou're in \u2014 your subscription to Nexora Dash Cam is confirmed.\n\nFrom today, you'll receive Nexora Dash Cam news at {{email}}: new product details, honest dash cam tips, setup help, and special subscriber offers.\n\nWhat to expect:\n- No spam \u2014 only useful updates for drivers\n- Early access to product offers and launches\n- Tips to get the clearest video from your dash cam, day and night\n\nThanks for trusting Nexora Dash Cam on your journeys.\n\nYou can unsubscribe at any time by replying to any of our emails.\n\nWelcome aboard,\nThe Nexora Dash Cam Team", "id": "subscriber-welcome", "name": "Nexora Dash Cam \u2014 Subscriber Welcome", "preheader": "Your Nexora Dash Cam subscription is confirmed.", "subject": "You're subscribed \u2014 welcome to Nexora Dash Cam, {{name}}", "type": "subscription", "htmlBody": "", "imageUrl": ""}, {"body": "Hi {{name}},\n\nGood news \u2014 your subscription is confirmed. You're officially on the Nexora Dash Cam mailing list.\n\nFrom now on you'll receive product news, dash cam tips, and special offers at this email address ({{email}}).\n\nYou can unsubscribe at any time by replying to any of our emails.\n\nThanks for joining us,\nThe Nexora Dash Cam Team", "id": "subscription-confirmed", "name": "Subscription confirmed", "preheader": "Your Nexora Dash Cam subscription is confirmed.", "subject": "You're subscribed \u2014 welcome to the Nexora Dash Cam list", "type": "subscription", "htmlBody": "", "imageUrl": ""}, {"body": "Hi {{name}},\n\nAs a Nexora Dash Cam subscriber, you get first access to our latest offer on Nexora Dash Cam dashboard cameras.\n\nWrite your offer details here: the model, the subscriber price, and when the offer ends.\n\nReply to this email to order or ask any question \u2014 we read every reply.\n\nDon't miss out,\nThe Nexora Dash Cam Team", "id": "product-offer", "name": "Product offer", "preheader": "A special price, only for Nexora Dash Cam subscribers.", "subject": "Subscriber offer: save on Nexora Dash Cam", "type": "offer", "htmlBody": "", "imageUrl": ""}, {"body": "Hi {{name}},\n\nHere's the latest from Nexora Dash Cam.\n\nWrite your update here: a new model, a feature detail, an installation tip, or delivery and warranty information your subscribers should know.\n\nThanks for driving with Nexora Dash Cam,\nThe Nexora Dash Cam Team", "id": "product-update", "name": "Product update & details", "preheader": "New details, tips, and updates for your drive.", "subject": "News from Nexora Dash Cam: what's new with our dash cams", "type": "update", "htmlBody": "", "imageUrl": ""}, {"body": "Hi {{name}},\n\nWe have something to share with you from Nexora Dash Cam.\n\nWrite your announcement here in a few short paragraphs \u2014 what it is, why it matters for drivers, and what to do next.\n\nStay tuned,\nThe Nexora Dash Cam Team", "id": "announcement", "name": "Announcement", "preheader": "Something new is coming from Nexora Dash Cam.", "subject": "An announcement from Nexora Dash Cam", "type": "announcement", "htmlBody": "", "imageUrl": ""}, {"body": "Hi {{name}},\n\nWelcome aboard \u2014 and welcome to the launch of Nexora Dash Cam!\n\nWe recently launched Nexora Dash Cam to help drivers record every journey clearly and drive with more confidence. Thanks for subscribing right at the start.\n\nYou'll be the first to hear about our dashboard cameras \u2014 setup tips, firmware updates, new features, and subscriber-only offers.\n\nAs a welcome gift, keep an eye on your inbox: your exclusive subscriber offer is on its way.\n\nDrive safe,\nThe Nexora Dash Cam Team", "id": "welcome-message", "name": "Welcome message", "preheader": "Nexora Dash Cam has launched \u2014 thanks for joining us from the start.", "subject": "Welcome to Nexora Dash Cam, {{name}} \u2014 we've just launched!", "type": "welcome", "htmlBody": "", "imageUrl": ""}, {"id": "product-launch", "name": "Nexora Dash Cam \u2014 Product Launch", "subject": "Meet the new Nexora Dash Cam, {{name}} \u2014 now recording in stunning clarity", "preheader": "Our newest dash cam has arrived \u2014 see what it can do for your drive.", "body": "Hi {{name}},\n\nIt's here \u2014 the newest Nexora Dash Cam has officially launched, and we couldn't wait to show you.\n\n[Product image goes here \u2014 add your photo in the Image URL field]\n\nBuilt for drivers who want every journey recorded clearly, the new Nexora Dash Cam brings sharper video, smarter recording, and a cleaner, simpler setup.\n\nWhat's new:\n- Crisp, clear video so number plates and road details stay readable\n- Simple setup \u2014 on your windscreen and recording in minutes\n- Parking mode that keeps watch while you're away\n- Loop recording, so you never run out of space at the wrong moment\n\nWhether it's your daily commute, a family road trip, or the school run, Nexora Dash Cam is there for the moments that matter \u2014 and the ones you'd rather have proof of.\n\nBe among the first to see it in action. Reply to this email and we'll send you the full details and launch price.\n\nDrive safe, and welcome to the next generation of driving confidence,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}, {"id": "flash-sale", "name": "Nexora Dash Cam \u2014 Flash Sale", "subject": "FLASH SALE, {{name}} \u2014 save on Nexora Dash Cam, today only!", "preheader": "A limited-time discount for subscribers \u2014 ends soon, don't miss it.", "body": "Hi {{name}},\n\nThis is a short one \u2014 because the offer is short too.\n\nFor a limited time only, Nexora Dash Cam subscribers get a special flash-sale price on Nexora Dash Cam. When the clock runs out, the price goes back up.\n\nWhy grab it now:\n- Clear video proof if anything happens on the road\n- Parking mode protection while your car is parked\n- Easy setup \u2014 no tools, no fuss\n- Subscriber-only price, just for you at {{email}}\n\nDon't wait for the moment you wish you'd had a dash cam. Get protected before your next drive.\n\nReply to this email to order, or ask us anything \u2014 we read every reply.\n\nHurry \u2014 once the sale ends, it's gone.\n\nDrive safe,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}, {"id": "new-subscriber-thanks", "name": "Nexora Dash Cam \u2014 Thanks for Subscribing", "subject": "Thank you for joining us, {{name}}!", "preheader": "You're in \u2014 here's what to expect from Nexora Dash Cam.", "body": "Hi {{name}},\n\nThank you \u2014 really. You've just joined the Nexora Dash Cam community, and we're glad you're here.\n\nYou're now subscribed at {{email}}, and here's what you can look forward to:\n- First look at new Nexora Dash Cam models and features\n- Simple setup and installation tips\n- Parking-mode and night-vision guides\n- Subscriber-only offers before anyone else\n\nWe only send useful updates for drivers \u2014 no spam, no noise. Just clear, honest help for the road ahead.\n\nGot a question about dash cams? Just reply to this email \u2014 we read every reply.\n\nThanks again for joining us at the start of the journey.\n\nWelcome aboard,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}, {"id": "feature-highlight", "name": "Nexora Dash Cam \u2014 Feature Spotlight", "subject": "One feature that changes every drive, {{name}} \u2014 4K clarity, day and night", "preheader": "See the road in 4K, with night vision and parking mode watching over you.", "body": "Hi {{name}},\n\nEvery dash cam records. Nexora Dash Cam records clearly \u2014 and that's the difference that matters when it counts.\n\nThis week, we're putting the spotlight on what makes it special:\n\n4K recording\n- Sharp, detailed video \u2014 number plates, road signs and lane markings stay readable, day or night.\n\nNight vision\n- Clear footage on dark roads and in low light, so the evening drive is covered too.\n\nParking mode\n- Your Nexora Dash Cam keeps watch while you're parked, recording if something happens around your car.\n\nLoop recording\n- It records continuously and overwrites the oldest footage, so you never miss a moment because the card was full.\n\nIt's the quiet co-driver that never blinks \u2014 recording every journey, ready whenever you need it.\n\nWant the full feature list? Reply to this email and we'll send it over.\n\nDrive safe,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}, {"id": "abandoned-interest", "name": "Nexora Dash Cam \u2014 Still Thinking About It?", "subject": "Still thinking about it, {{name}}? Your Nexora Dash Cam is waiting", "preheader": "No pressure \u2014 just a gentle reminder, and a little help deciding.", "body": "Hi {{name}},\n\nWe noticed you were looking at Nexora Dash Cam \u2014 and we get it. It's worth thinking about before you choose.\n\nSo here's the short version of why drivers pick Nexora Dash Cam:\n- Clear video proof if anything happens on the road\n- Parking mode that watches your car while you're away\n- Simple setup in minutes, no tools needed\n- Night vision for the dark drive home\n\nNo pressure from us \u2014 but every drive without a dash cam is a drive with no proof if something goes wrong.\n\nStill deciding? Reply to this email with your question \u2014 setup, features, price, anything \u2014 and we'll answer honestly.\n\nYour Nexora Dash Cam is ready when you are.\n\nDrive safe,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}, {"id": "seasonal-offer", "name": "Nexora Dash Cam \u2014 Seasonal Offer", "subject": "A seasonal treat for your car, {{name}} \u2014 Nexora Dash Cam offer inside", "preheader": "Celebrate the season with a special Nexora Dash Cam offer for subscribers.", "body": "Hi {{name}},\n\nThe season is here \u2014 and so is a special offer, just for Nexora Dash Cam subscribers.\n\nWhether you're driving home for the holidays, heading out on a winter road trip, or just doing the daily commute, it's the perfect time to give your car an extra set of eyes.\n\nYour seasonal offer includes:\n- A special subscriber price on Nexora Dash Cam\n- Clear 4K recording, day and night\n- Parking mode protection while you're away\n- Easy setup, ready before your next journey\n\nGive yourself \u2014 or someone you love who drives \u2014 a little extra peace of mind this season.\n\nReply to this email to claim the offer or ask us anything.\n\nHappy driving, and stay safe on the road,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}, {"id": "feedback-request", "name": "Nexora Dash Cam \u2014 How Are You Finding It?", "subject": "How are you finding your Nexora Dash Cam, {{name}}?", "preheader": "Your honest feedback helps us \u2014 and other drivers \u2014 a lot.", "body": "Hi {{name}},\n\nYou've had your Nexora Dash Cam for a little while now \u2014 and we'd love to hear how it's going.\n\nA few quick questions:\n- How was the setup? Did it take minutes, as promised?\n- How clear is the video, day and night?\n- Has parking mode given you extra peace of mind?\n- Is there anything you'd change or improve?\n\nJust hit reply and tell us in your own words \u2014 it only takes a minute, and every reply is read by a real person on our team.\n\nYour feedback helps us make Nexora Dash Cam better, and helps other drivers choose with confidence.\n\nThank you for driving with us \u2014 and for taking a moment to share your experience.\n\nDrive safe,\nThe Nexora Dash Cam Team\nNexora Dash Cam \u2014 See every drive clearly.", "htmlBody": "", "imageUrl": ""}];
function loadTemplates() {
  try {
    const t = JSON.parse(fs.readFileSync(TEMPLATES_PATH, 'utf8'));
    if (Array.isArray(t) && t.length) return t;
  } catch { /* missing / invalid file — seed below */ }
  try { saveTemplates(DEFAULT_TEMPLATES); } catch (e) { console.error('Could not seed templates.json:', e.message); }
  return DEFAULT_TEMPLATES;
}
function saveTemplates(templates) { fs.mkdirSync(path.dirname(TEMPLATES_PATH), { recursive: true }); fs.writeFileSync(TEMPLATES_PATH, JSON.stringify(templates, null, 2)); }
function slugId(name) {
  const base = String(name || 'template').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'template';
  return base;
}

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
const BASE_URL = SITE_URL.replace(/\/$/, '');
// Open/click tracking: a 1x1 pixel and rewritten links. Only used when
// opts.tracking = { campaignId, email } is passed (campaign sends).
function addUtm(url, utm) {
  if (!utm || (!utm.source && !utm.medium && !utm.campaign)) return url;
  try {
    const u = new URL(url);
    if (utm.source) u.searchParams.set('utm_source', utm.source);
    if (utm.medium) u.searchParams.set('utm_medium', utm.medium);
    if (utm.campaign) u.searchParams.set('utm_campaign', utm.campaign);
    return u.toString();
  } catch { return url; }
}
function trackLink(url, tracking) {
  return BASE_URL + '/t/click/' + encodeURIComponent(tracking.campaignId) + '/' + encodeURIComponent(tracking.email) + '?u=' + encodeURIComponent(url);
}
function trackHtml(html, opts) {
  if (!opts.tracking) return html;
  return String(html || '').replace(/href="(https?:[^"]+)"/gi, (m, url) => 'href="' + trackLink(addUtm(url, opts.utm), opts.tracking) + '"');
}
function pixelHtml(opts) {
  if (!opts.tracking) return '';
  return '<img src="' + BASE_URL + '/t/open/' + encodeURIComponent(opts.tracking.campaignId) + '/' + encodeURIComponent(opts.tracking.email) + '" width="1" height="1" style="display:none" alt="">';
}
function escHtml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function buildHtml(text, sub, opts){
  opts = opts || {};
  const imageBanner = opts.imageUrl
    ? '<div style="text-align:center;margin:16px 0 4px"><img src="' + escHtml(opts.imageUrl) + '" alt="" style="max-width:100%;height:auto;border-radius:8px"></div>' : '';
  const footer = '<hr style="border:0;border-top:1px solid #eee;margin:24px 0 12px">'
    + '<p style="font-size:12px;color:#888;line-height:1.6">You are receiving this because you subscribed to Nexora Dash Cam updates at ' + escHtml(sub.email||'') + '.<br>'
    + 'To stop these emails, <a href="mailto:' + (process.env.GMAIL_USER||'mail2ovitelecom@gmail.com') + '?subject=Unsubscribe">unsubscribe here</a> or reply with "Unsubscribe".<br>'
    + 'Nexora Dash Cam · ' + SITE_URL + '</p>';
  // Custom HTML body (from the template editor / HTML import): use it as-is
  // after merge-tag replacement — do NOT escape it. It is wrapped with the
  // Nexora logo header, optional image banner and unsubscribe footer.
  if (opts.htmlBody) {
    return '<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif">'
      + '<div style="max-width:600px;margin:0 auto;background:#fff;padding:24px">'
      + '<div style="background:#000;padding:10px 12px;text-align:center"><img src="' + LOGO_URL + '" alt="Nexora Dash Cam" width="180" style="width:180px;max-width:180px;height:auto;display:block;margin:0 auto"></div>'
      + imageBanner
      + '<div style="padding:20px 4px 0;color:#222;line-height:1.6">' + trackHtml(opts.htmlBody, opts) + '</div>'
      + footer + pixelHtml(opts) + '</div></body></html>';
  }
  const paras = escHtml(text).split(/\n\n+/).map(p => '<p style="margin:0 0 14px;line-height:1.6;color:#222">' + p.replace(/\n/g,'<br>') + '</p>').join('');
  return '<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif">'
    + '<div style="max-width:600px;margin:0 auto;background:#fff;padding:24px">'
    + '<div style="background:#000;padding:10px 12px;text-align:center"><img src="' + LOGO_URL + '" alt="Nexora Dash Cam" width="180" style="width:180px;max-width:180px;height:auto;display:block;margin:0 auto"></div>'
    + imageBanner
    + '<div style="padding:20px 4px 0">' + paras + '</div>'
    + footer + pixelHtml(opts) + '</div></body></html>';
}
async function sendViaGmailApi(mail) {
  const token = await getAccessToken();
  const from = mail.from || ('"' + (process.env.FROM_NAME || 'Nexora Dash Cam') + '" <' + (process.env.FROM_EMAIL || process.env.GMAIL_USER) + '>');
  const boundary = 'nexora-' + Date.now();
  const plainText = mail.text || (mail.htmlBody ? String(mail.htmlBody).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const html = mail.html || buildHtml(mail.text || '', { email: mail.to, name: mail.name || 'there' }, { htmlBody: mail.htmlBody || '', imageUrl: mail.imageUrl || '', tracking: mail.tracking || null, utm: mail.utm || {} });
  const unsub = 'mailto:' + (process.env.GMAIL_USER || 'mail2ovitelecom@gmail.com') + '?subject=Unsubscribe';
  const raw = [
    'From: ' + from, 'To: ' + mail.to, 'Subject: ' + mail.subject,
    'MIME-Version: 1.0',
    'List-Unsubscribe: <' + unsub + '>',
    'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
    'Precedence: bulk',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"', '',
    '--' + boundary, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '',
    plainText, '--' + boundary,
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

// ---- SMS via Twilio (v12) ----
// Twilio is a paid service: a Twilio account and a Twilio phone number are
// needed. Env vars: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
// (E.164, e.g. +15551234567). If any are missing, SMS endpoints fail fast
// with 400 and never pretend a message was sent.
function twilioConfigured() {
  return !!(String(process.env.TWILIO_ACCOUNT_SID || '').trim() && String(process.env.TWILIO_AUTH_TOKEN || '').trim() && String(process.env.TWILIO_FROM || '').trim());
}
function smsNotConfigured(res) {
  return res.status(400).json({ error: 'SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM.' });
}
async function sendSms(to, body) {
  const sid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  const token = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const from = String(process.env.TWILIO_FROM || '').trim();
  if (!sid || !token || !from) throw new Error('SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM.');
  const res = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages.json', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: from, Body: body }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('Twilio send failed: ' + String(data.message || ('HTTP ' + res.status)).slice(0, 300));
  return data.sid || null;
}
// Resolve an audience, then keep only subscribers with a valid phone,
// deduped by phone number.
function smsPhonePool(db, audience) {
  const resolved = resolveAudience(db, audience || {});
  const seen = new Set(); const withPhone = [];
  for (const sub of resolved.recipients) {
    if (!sub.phone || !isValidPhone(sub.phone)) continue;
    const key = normPhone(sub.phone);
    if (seen.has(key)) continue;
    seen.add(key); withPhone.push(sub);
  }
  return { recipients: resolved.recipients, withPhone, withoutPhone: resolved.recipients.length - withPhone.length };
}
app.get('/api/sms/status', (req, res) => res.json({ configured: twilioConfigured() }));
app.post('/api/sms/estimate', (req, res) => {
  const db = loadDb();
  const p = smsPhonePool(db, (req.body || {}).audience || req.body || {});
  res.json({ recipients: p.recipients.length, withPhone: p.withPhone.length, withoutPhone: p.withoutPhone });
});
app.post('/api/sms/test', async (req, res) => {
  const { to, message } = req.body || {};
  if (!to || !isValidPhone(to)) return res.status(400).json({ error: 'Enter a valid phone number like +15551234567.' });
  if (!message || !String(message).trim() || String(message).length > 1600) return res.status(400).json({ error: 'Write a message (1–1600 characters).' });
  if (!twilioConfigured()) return smsNotConfigured(res);
  try {
    const sid = await sendSms(normPhone(to), String(message));
    res.json({ ok: true, sid });
  } catch (e) { console.error('sms test failed:', e.message); res.status(500).json({ error: e.message }); }
});
app.post('/api/sms/send', async (req, res) => {
  const { message, audience } = req.body || {};
  if (!message || !String(message).trim() || String(message).length > 1600) return res.status(400).json({ error: 'Write a message (1–1600 characters).' });
  if (!twilioConfigured()) return smsNotConfigured(res);
  const db = loadDb();
  const p = smsPhonePool(db, audience || {});
  if (!p.withPhone.length) return res.status(400).json({ error: 'No subscribers with a phone number in this audience.' });
  const sms = { id: Date.now(), message: String(message), audience: audience || {}, total: p.withPhone.length, sent: 0, failed: 0, results: [], createdAt: new Date().toISOString(), sentAt: null };
  db.smsCampaigns = db.smsCampaigns || [];
  db.smsCampaigns.unshift(sms); saveDb(db);
  for (const sub of p.withPhone) {
    try {
      const sid = await sendSms(normPhone(sub.phone), render(String(message), sub));
      sms.results.push({ phone: sub.phone, email: sub.email, status: 'sent', sid });
      sms.sent++;
    } catch (e) {
      console.error('sms send failed for', sub.phone, e.message);
      sms.results.push({ phone: sub.phone, email: sub.email, status: 'failed', error: e.message });
      sms.failed++;
    }
    await new Promise(r => setTimeout(r, 500));
    const fresh = loadDb();
    const stored = (fresh.smsCampaigns || []).find(x => String(x.id) === String(sms.id));
    if (stored) { stored.results = sms.results; stored.sent = sms.sent; stored.failed = sms.failed; saveDb(fresh); }
  }
  sms.sentAt = new Date().toISOString();
  const finalDb = loadDb();
  const stored = (finalDb.smsCampaigns || []).find(x => String(x.id) === String(sms.id));
  if (stored) { stored.results = sms.results; stored.sent = sms.sent; stored.failed = sms.failed; stored.sentAt = sms.sentAt; saveDb(finalDb); }
  res.json(sms);
});
app.get('/api/sms/campaigns', (req, res) => res.json((loadDb().smsCampaigns || []).slice()));

// Analytics: totals + rates + recent campaigns for the dashboard charts.
app.get('/api/analytics', (req, res) => {
  const db = loadDb();
  const cs = db.campaigns || [];
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  let emailsSent = 0, opened = 0, clicked = 0, bounced = 0, unsubscribed = 0;
  for (const c of cs) {
    const st = c.stats || {};
    emailsSent += st.sent || c.sent || 0;
    opened += st.opened || 0; clicked += st.clicked || 0;
    bounced += st.bounced || 0; unsubscribed += st.unsubscribed || 0;
  }
  res.json({
    campaigns: cs.length,
    sent: cs.filter(c => c.status === 'sent').length,
    scheduled: cs.filter(c => c.status === 'scheduled').length,
    drafts: cs.filter(c => c.status === 'draft').length,
    emailsSent, openRate: pct(opened, emailsSent), clickRate: pct(clicked, emailsSent),
    bounceRate: pct(bounced, emailsSent), unsubscribeRate: pct(unsubscribed, emailsSent),
    recentCampaigns: cs.slice(-7).reverse().map(c => ({
      id: c.id, name: c.name, subject: c.subject, status: c.status,
      sent: (c.stats && c.stats.sent) || c.sent || 0,
      opened: (c.stats && c.stats.opened) || 0, clicked: (c.stats && c.stats.clicked) || 0,
    })),
  });
});

// Open tracking: 1x1 transparent GIF. Counts one unique open per recipient.
const PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
app.get('/t/open/:campaignId/:email', (req, res) => {
  try {
    const db = loadDb();
    const c = db.campaigns.find(x => String(x.id) === req.params.campaignId);
    if (c) {
      const email = decodeURIComponent(req.params.email).toLowerCase();
      if (!(c.events || []).some(e => e.type === 'open' && String(e.email).toLowerCase() === email)) {
        c.events.push({ type: 'open', email, at: new Date().toISOString() });
        const r = (c.results || []).find(x => String(x.email).toLowerCase() === email);
        if (r) r.opened = true;
        computeStats(c); saveDb(db);
      }
    }
  } catch (e) { console.error('open tracking failed:', e.message); }
  res.set('Content-Type', 'image/gif');
  res.set('Cache-Control', 'no-store');
  res.send(PIXEL_GIF);
});
// Click tracking: records the click, then redirects to the real URL.
app.get('/t/click/:campaignId/:email', (req, res) => {
  const target = String(req.query.u || '');
  try {
    const db = loadDb();
    const c = db.campaigns.find(x => String(x.id) === req.params.campaignId);
    if (c && /^https?:\/\//i.test(target)) {
      const email = decodeURIComponent(req.params.email).toLowerCase();
      c.events.push({ type: 'click', email, url: target, at: new Date().toISOString() });
      const r = (c.results || []).find(x => String(x.email).toLowerCase() === email);
      if (r) r.clicked = true;
      computeStats(c); saveDb(db);
    }
  } catch (e) { console.error('click tracking failed:', e.message); }
  if (/^https?:\/\//i.test(target)) return res.redirect(302, target);
  res.redirect(302, SITE_URL);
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
app.post('/api/templates', (req, res) => {
  const { name, subject, preheader, body, htmlBody, imageUrl } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'A template name is required.' });
  const templates = loadTemplates();
  let id = slugId(name);
  if (templates.some(t => t.id === id)) id = id + '-' + Date.now();
  const template = { id, name: String(name).trim(), subject: subject || '', preheader: preheader || '', body: body || '', htmlBody: htmlBody || '', imageUrl: imageUrl || '' };
  templates.push(template); saveTemplates(templates);
  res.status(201).json(template);
});
app.put('/api/templates/:id', (req, res) => {
  const templates = loadTemplates();
  const template = templates.find(t => String(t.id) === req.params.id);
  if (!template) return res.status(404).json({ error: 'Template not found.' });
  for (const f of ['name', 'subject', 'preheader', 'body', 'htmlBody', 'imageUrl']) {
    if (req.body && req.body[f] !== undefined) template[f] = req.body[f];
  }
  saveTemplates(templates); res.json(template);
});
app.delete('/api/templates/:id', (req, res) => {
  const templates = loadTemplates();
  if (!templates.some(t => String(t.id) === req.params.id)) return res.status(404).json({ error: 'Template not found.' });
  saveTemplates(templates.filter(t => String(t.id) !== req.params.id));
  res.json({ ok: true });
});
// Import a template from raw HTML (pasted or uploaded as a file in the UI).
// Strips <script>/<style>, takes <title> as subject, first <img src> as
// imageUrl, and converts the rest to plain text for the text body.
app.post('/api/templates/import', (req, res) => {
  const { name, html, subject } = req.body || {};
  if (!html || !String(html).trim()) return res.status(400).json({ error: 'Paste or upload some HTML first.' });
  let h = String(html);
  const titleMatch = h.match(/<title[^>]*>([^<]*)<\/title>/i);
  h = h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const imgMatch = h.match(/<img[^>]+src=["']([^"']+)["']/i);
  const plain = h
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const body = plain.split('\n').map(l => l.trim()).filter(Boolean).join('\n\n');
  const templates = loadTemplates();
  let id = slugId(name || titleMatch && titleMatch[1] || 'imported-template');
  if (templates.some(t => t.id === id)) id = id + '-' + Date.now();
  const template = {
    id, name: String(name || (titleMatch && titleMatch[1].trim()) || 'Imported template').trim(),
    subject: subject || (titleMatch ? titleMatch[1].trim() : ''),
    preheader: '', body, htmlBody: h.trim(), imageUrl: imgMatch ? imgMatch[1] : '',
  };
  templates.push(template); saveTemplates(templates);
  res.status(201).json(template);
});
// Upload a template image (base64). Saved under <root>/uploads/ and served
// at /uploads/<filename>. Render's filesystem is ephemeral; on the VPS it
// persists. Max 2MB, jpg/png/gif/webp only.
app.post('/api/templates/image', (req, res) => {
  const { filename, data } = req.body || {};
  if (!filename || !data) return res.status(400).json({ error: 'Send { filename, data } with the image as base64.' });
  const ext = String(filename).split('.').pop().toLowerCase();
  if (!['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) {
    return res.status(400).json({ error: 'Only jpg, png, gif or webp images are allowed.' });
  }
  const clean = String(data).replace(/^data:image\/\w+;base64,/, '');
  let buf;
  try { buf = Buffer.from(clean, 'base64'); } catch { return res.status(400).json({ error: 'Invalid base64 image data.' }); }
  if (!buf.length || buf.length > 2 * 1024 * 1024) return res.status(400).json({ error: 'Image must be under 2MB.' });
  const safe = path.basename(String(filename)).replace(/[^a-zA-Z0-9._-]/g, '_');
  const uploadDir = path.join(PUBLIC_DIR, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  let out = safe;
  if (fs.existsSync(path.join(uploadDir, out))) out = Date.now() + '-' + safe;
  fs.writeFileSync(path.join(uploadDir, out), buf);
  res.json({ url: '/uploads/' + out });
});
// Segments (v10.2): predefined segments with live counts + saved custom segments.
app.get('/api/segments', (req, res) => {
  const db = loadDb();
  const pool = eligiblePool(db);
  const predefined = PREDEFINED_SEGMENTS.map(p => ({ id: p.id, name: p.name, description: p.description, count: pool.filter(p.match).length, predefined: true }));
  const custom = (db.segments || []).map(c => ({ id: c.id, name: c.name, rules: c.rules, count: pool.filter(x => matchCustomSegment(x, c)).length, predefined: false }));
  res.json(predefined.concat(custom));
});
app.post('/api/segments', (req, res) => {
  const { name, rules } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Give the segment a name.' });
  if (!Array.isArray(rules) || !rules.length) return res.status(400).json({ error: 'Add at least one rule.' });
  for (const r of rules) {
    if (!CUSTOM_SEGMENT_FIELDS.includes(r.field)) return res.status(400).json({ error: 'Invalid rule field: ' + r.field });
    if (!CUSTOM_SEGMENT_OPS.includes(r.op)) return res.status(400).json({ error: 'Invalid rule operator: ' + r.op });
    if (r.value === undefined || r.value === '') return res.status(400).json({ error: 'Each rule needs a value.' });
  }
  const db = loadDb();
  const seg = { id: 'seg-' + Date.now(), name: String(name).trim(), rules: rules.map(r => ({ field: r.field, op: r.op, value: r.value })), createdAt: new Date().toISOString() };
  db.segments = db.segments || [];
  db.segments.push(seg); saveDb(db);
  res.status(201).json(seg);
});
app.delete('/api/segments/:id', (req, res) => {
  if (PREDEFINED_SEGMENTS.some(p => p.id === req.params.id)) {
    return res.status(400).json({ error: 'Predefined segments cannot be deleted.' });
  }
  const db = loadDb();
  const before = (db.segments || []).length;
  db.segments = (db.segments || []).filter(x => String(x.id) !== req.params.id);
  if (db.segments.length === before) return res.status(404).json({ error: 'Segment not found.' });
  saveDb(db); res.json({ ok: true });
});

// Audience
app.get('/api/lists', (req, res) => {
  const db = loadDb();
  const counts = {};
  for (const sub of db.subscribers) {
    for (const tag of (sub.tags || [])) counts[tag] = (counts[tag] || 0) + 1;
  }
  const lists = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map(name => ({ name, count: counts[name] }));
  const vipCount = eligiblePool(db).filter(isVip).length;
  res.json([{ name: 'All subscribers', count: eligiblePool(db).length }, { name: 'VIP', count: vipCount }].concat(lists));
});
app.get('/api/subscribers', (req, res) => res.json(loadDb().subscribers));
app.post('/api/subscribers', (req, res) => {
  const { name, email, tags, location, engaged, purchases, totalSpent, lastPurchaseAt, firstPurchaseAt, source, phone } = req.body || {};
  if (phone && !isValidPhone(phone)) return res.status(400).json({ error: 'Enter a valid phone number like +15551234567.' });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'A valid email is required.' });
  }
  const db = loadDb();
  if (db.subscribers.some(x => x.email.toLowerCase() === email.toLowerCase())) {
    return res.status(409).json({ error: 'That email is already subscribed.' });
  }
  // Website / embed signups are tagged "website" so they can be segmented.
  let allTags = Array.isArray(tags) ? tags.slice() : (typeof tags === 'string' && tags ? tags.split(/[;,]/).map(t => t.trim()).filter(Boolean) : []);
  if ((source === 'website' || source === 'embed') && !allTags.some(t => String(t).toLowerCase() === 'website')) allTags.push('website');
  const sub = normSub({ id: Date.now(), name: name || '', email, status: 'subscribed', tags: allTags, location, engaged, phone: phone || '', purchases, totalSpent, lastPurchaseAt, firstPurchaseAt, source: source || '', createdAt: new Date().toISOString() });
  db.subscribers.push(sub); saveDb(db);
  res.status(201).json(sub);
});
// Bulk import: POST /api/subscribers/import with { subscribers: [{name,email,tags,location,purchases,totalSpent,lastPurchaseAt}] }
// or { csv: "Name,Email,Tags,Location,Purchases,TotalSpent,LastPurchase\nOvi,ovi@example.com,vip,Dhaka,2,450,2026-12-01\n..." } — paste from
// Excel, or upload a .csv file saved from Excel (File > Save As > CSV).
// Tags in a cell are separated by ';'. Duplicates and bad emails are reported.
app.post('/api/subscribers/import', (req, res) => {
  const db = loadDb();
  const seen = new Set(db.subscribers.map(x => x.email.toLowerCase()));
  let rows = [];
  if (Array.isArray(req.body && req.body.subscribers)) rows = req.body.subscribers;
  else if (typeof (req.body && req.body.csv) === 'string') {
    const lines = req.body.csv.split(/\r?\n/).filter(l => l.trim() !== '');
    let header = null;
    if (lines.length && /email/i.test(lines[0])) {
      header = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, '').toLowerCase().replace(/[ _]+/g, ''));
      lines.shift();
    }
    const pick = (row, keys) => { for (const k of keys) if (row[k] !== undefined && row[k] !== '') return row[k]; return ''; };
    rows = lines.map(line => {
      const parts = line.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
      if (header) {
        const row = {};
        header.forEach((h, i) => { row[h] = parts[i] || ''; });
        return {
          name: row.name || '', email: row.email || '', tags: row.tags || '', location: row.location || 'USA',
          purchases: pick(row, ['purchases', 'orders', 'buys']),
          totalSpent: pick(row, ['totalspent', 'spent', 'total', 'revenue']),
          lastPurchaseAt: pick(row, ['lastpurchase', 'lastpurchaseat', 'lastorder', 'lastbuy']),
          firstPurchaseAt: pick(row, ['firstpurchase', 'firstpurchaseat', 'firstorder']),
          phone: pick(row, ['phone', 'mobile', 'cell', 'phonenumber']),
        };
      }
      if (parts.length >= 8) return { name: parts[0], email: parts[1], tags: parts[2], location: parts[3], purchases: parts[4], totalSpent: parts[5], lastPurchaseAt: parts[6], phone: parts[7] };
      if (parts.length >= 7) return { name: parts[0], email: parts[1], tags: parts[2], location: parts[3], purchases: parts[4], totalSpent: parts[5], lastPurchaseAt: parts[6] };
      if (parts.length >= 6) return { name: parts[0], email: parts[1], tags: parts[2], location: parts[3], purchases: parts[4], totalSpent: parts[5] };
      if (parts.length >= 5) return { name: parts[0], email: parts[1], tags: parts[2], location: parts[3], purchases: parts[4] };
      if (parts.length >= 4) return { name: parts[0], email: parts[1], tags: parts[2], location: parts[3] };
      if (parts.length >= 3) return { name: parts[0], email: parts[1], tags: parts[2] };
      if (parts.length >= 2) return { name: parts[0], email: parts[1] };
      return { name: '', email: parts[0] };
    });
  } else return res.status(400).json({ error: 'Send { subscribers: [...] } or { csv: "..." }.' });
  rows = rows.filter(r => r.email && !/^email$/i.test(r.email.trim()));
  let added = 0, duplicates = 0, invalid = 0;
  for (const row of rows) {
    const email = String(row.email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { invalid++; continue; }
    if (seen.has(email.toLowerCase())) { duplicates++; continue; }
    seen.add(email.toLowerCase());
    db.subscribers.push(normSub({ id: Date.now() + added, name: String(row.name || '').trim(), email, status: 'subscribed', tags: row.tags, location: row.location || 'USA', phone: (row.phone && isValidPhone(row.phone)) ? row.phone : '', purchases: row.purchases, totalSpent: row.totalSpent, lastPurchaseAt: row.lastPurchaseAt, firstPurchaseAt: row.firstPurchaseAt, createdAt: new Date().toISOString() }));
    added++;
  }
  saveDb(db);
  res.json({ added, duplicates, invalid, total: db.subscribers.length });
});
// Public subscribe endpoint for the website + embed form. Returns ok:true
// even when the email is already on the list, so the public form never
// reveals list membership. Location defaults to USA (normSub).
app.post('/api/subscribe', (req, res) => {
  const { name, email, location, source, phone } = req.body || {};
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ ok: false, error: 'A valid email is required.' });
  }
  if (phone && !isValidPhone(phone)) return res.status(400).json({ ok: false, error: 'Enter a valid phone number like +15551234567.' });
  const db = loadDb();
  if (db.subscribers.some(x => x.email.toLowerCase() === email.toLowerCase())) {
    return res.json({ ok: true, already: true });
  }
  const sub = normSub({ id: Date.now(), name: name || '', email, status: 'subscribed', tags: ['website'], location, phone: phone || '', source: source || 'website', createdAt: new Date().toISOString() });
  db.subscribers.push(sub); saveDb(db);
  res.json({ ok: true, already: false });
});
app.post('/api/subscribers/:id/unsubscribe', (req, res) => {
  const db = loadDb();
  const sub = db.subscribers.find(x => String(x.id) === req.params.id);
  if (!sub) return res.status(404).json({ error: 'Subscriber not found.' });
  sub.status = 'unsubscribed'; saveDb(db); res.json(sub);
});
app.post('/api/subscribers/:id/suppress', (req, res) => {
  const db = loadDb();
  const sub = db.subscribers.find(x => String(x.id) === req.params.id);
  if (!sub) return res.status(404).json({ error: 'Subscriber not found.' });
  sub.suppressed = true; saveDb(db); res.json(sub);
});
app.post('/api/subscribers/:id/unsuppress', (req, res) => {
  const db = loadDb();
  const sub = db.subscribers.find(x => String(x.id) === req.params.id);
  if (!sub) return res.status(404).json({ error: 'Subscriber not found.' });
  sub.suppressed = false; saveDb(db); res.json(sub);
});
app.delete('/api/subscribers/:id', (req, res) => {
  const db = loadDb();
  db.subscribers = db.subscribers.filter(x => String(x.id) !== req.params.id);
  saveDb(db); res.json({ ok: true });
});

// ---- Campaign sending (shared by send-now, scheduler and A/B winner) ----
// One recipient's content for a given A/B variant (null = no test).
function variantContent(c, variant) {
  const ab = c.abTest || {};
  let subject = c.subject, senderName = c.senderName || 'Nexora Dash Cam', body = c.body, htmlBody = c.htmlBody;
  if (variant === 'A' || variant === 'B') {
    const v = variant === 'A' ? ab.variantA : ab.variantB;
    if (ab.field === 'subject') subject = v || subject;
    else if (ab.field === 'sender') senderName = v || senderName;
    else if (ab.field === 'content') { body = v || body; htmlBody = ''; }
  }
  return { subject, senderName, body, htmlBody };
}
async function sendOne(c, sub, variant) {
  const vc = variantContent(c, variant);
  const fromEmail = c.senderEmail || process.env.GMAIL_USER || '';
  await sendViaGmailApi({
    from: '"' + vc.senderName + '" <' + fromEmail + '>',
    to: sub.email, name: sub.name,
    subject: render(vc.subject, sub),
    text: render(vc.body || '', sub),
    htmlBody: render(vc.htmlBody || '', sub),
    imageUrl: c.imageUrl || '',
    utm: c.utm || {}, tracking: { campaignId: String(c.id), email: sub.email },
  });
}
// Send a stored campaign (draft or scheduled). Resolves the audience at send
// time, runs an A/B test split when enabled (the rest waits for a winner),
// records per-recipient results and stats. Throws when Gmail is not
// configured or there are no recipients; the caller decides the HTTP code.
async function executeCampaign(campaign) {
  let db = loadDb();
  let c = db.campaigns.find(x => String(x.id) === String(campaign.id)) || campaign;
  const resolved = resolveAudience(db, c.audience);
  if (!resolved.recipients.length) throw new Error('No subscribed subscribers yet. Add one first.');
  try {
    await getAccessToken(); // fail fast: no point sending one by one if auth is broken
  } catch (e) {
    // Leave the campaign as draft/scheduled so it can be retried after
    // credentials are fixed; do not mark it failed for a config error.
    throw e;
  }
  c.status = 'sending'; saveDb(db);
  const recipients = resolved.recipients;
  const ab = c.abTest || {};
  let jobs = [];
  if (ab.enabled && ab.testPercent > 0) {
    const shuffled = recipients.slice().sort(() => Math.random() - 0.5);
    const testCount = Math.max(1, Math.round(recipients.length * ab.testPercent / 100));
    const testPool = shuffled.slice(0, testCount);
    const rest = shuffled.slice(testCount);
    const half = Math.ceil(testPool.length / 2);
    testPool.forEach((sub, i) => jobs.push({ sub, variant: i < half ? 'A' : 'B' }));
    c.abTest.testRecipients = testPool.map(x => x.email);
    c.abTest.pendingRecipients = rest.map(x => x.email);
    c.abTest.winner = null;
  } else {
    jobs = recipients.map(sub => ({ sub, variant: null }));
    c.abTest.pendingRecipients = [];
  }
  const results = [];
  for (const job of jobs) {
    try {
      await sendOne(c, job.sub, job.variant);
      results.push({ email: job.sub.email, status: 'sent', variant: job.variant, opened: false, clicked: false });
    } catch (e) {
      console.error('sendMail failed for', job.sub.email, e.message);
      results.push({ email: job.sub.email, status: 'failed', variant: job.variant, opened: false, clicked: false, error: e.message });
    }
    await new Promise(r => setTimeout(r, 800));
  }
  db = loadDb();
  const stored = db.campaigns.find(x => String(x.id) === String(c.id));
  if (stored) {
    stored.results = results;
    stored.abTest = c.abTest;
    computeStats(stored);
    stored.status = stored.sent > 0 ? 'sent' : 'failed';
    stored.sentAt = new Date().toISOString();
    saveDb(db);
    return stored;
  }
  return c;
}
// Legacy wrapper kept for the old send-now path.
async function deliverCampaign(campaign) {
  const done = await executeCampaign(campaign);
  return done.results || [];
}

// ---- Campaign scheduling ----
// Asia/Dhaka is UTC+6 all year (no daylight saving). A sendAt value with no
// timezone (e.g. "2026-12-10T10:00" from a datetime-local picker) is treated
// as Dhaka local time. A value with Z or an offset is used as given.
// Timezone offsets in minutes (no DST handling — Dhaka has none; the others
// are best-effort approximations). A sendAt with Z or an offset is used as given.
const TZ_OFFSETS = { 'Asia/Dhaka': 360, 'UTC': 0, 'Asia/Kolkata': 330, 'Asia/Singapore': 480, 'Australia/Sydney': 660, 'Europe/London': 0, 'America/New_York': -300, 'America/Los_Angeles': -480 };
function parseSendAt(sendAt, timezone) {
  if (typeof sendAt !== 'string' || !sendAt.trim()) return null;
  const s = sendAt.trim();
  const naive = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (naive) {
    const [, y, mo, d, h, mi, sec] = naive;
    const off = TZ_OFFSETS[timezone] != null ? TZ_OFFSETS[timezone] : 360;
    return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(sec || 0)) - off * 60000);
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function resolveTemplateAndContent(templateId, subject, body, htmlBody, imageUrl) {
  const templates = loadTemplates();
  const template = templates.find(t => t.id === templateId);
  if (!template && !body && !htmlBody) return { error: 'Choose a template.' };
  return {
    template: template || null,
    subject: subject || (template && template.subject) || '',
    body: body !== undefined && body !== null && body !== '' ? body : ((template && template.body) || ''),
    htmlBody: htmlBody !== undefined && htmlBody !== null && htmlBody !== '' ? htmlBody : ((template && template.htmlBody) || ''),
    imageUrl: imageUrl !== undefined && imageUrl !== null && imageUrl !== '' ? imageUrl : ((template && template.imageUrl) || ''),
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

// Create a campaign (draft by default). Full v10 record: name, type, tags,
// description, audience, subject, previewText, sender, content, UTM, A/B.
app.post('/api/campaigns', (req, res) => {
  const b = req.body || {};
  if (b.templateId && !b.subject && !b.body && !b.htmlBody) {
    const resolved = resolveTemplateAndContent(b.templateId, b.subject, b.body, b.htmlBody, b.imageUrl);
    if (!resolved.error) { b.subject = resolved.subject; b.body = resolved.body; b.htmlBody = resolved.htmlBody; b.imageUrl = resolved.imageUrl; }
  }
  const db = loadDb();
  const campaign = normCampaign(Object.assign({}, b, { status: b.status || 'draft' }));
  db.campaigns.push(campaign); saveDb(db);
  res.status(201).json(campaign);
});

// Audience estimate for the wizard: how many people a given audience reaches.
app.post('/api/campaigns/estimate', (req, res) => {
  const db = loadDb();
  const r = resolveAudience(db, (req.body || {}).audience || req.body || {});
  res.json({ estimatedRecipients: r.estimatedRecipients, duplicatesRemoved: r.duplicatesRemoved, excludedUnsubscribed: r.excludedUnsubscribed, excludedSuppressed: r.excludedSuppressed, excludedSmart: r.excludedSmart });
});

function findCampaign(req, res) {
  const db = loadDb();
  const c = db.campaigns.find(x => String(x.id) === req.params.id);
  if (!c) { res.status(404).json({ error: 'Campaign not found.' }); return null; }
  return { db, c };
}
app.get('/api/campaigns/:id', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  res.json(found.c);
});
app.put('/api/campaigns/:id', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { db, c } = found;
  if (c.status !== 'draft' && c.status !== 'scheduled') {
    return res.status(400).json({ error: 'Only draft or scheduled campaigns can be edited (this one is ' + c.status + ').' });
  }
  const b = req.body || {};
  for (const f of ['name', 'type', 'tags', 'description', 'audience', 'templateId', 'subject', 'previewText', 'senderName', 'senderEmail', 'replyTo', 'body', 'htmlBody', 'imageUrl', 'utm', 'abTest', 'timezone']) {
    if (b[f] !== undefined) c[f] = b[f];
  }
  if (b.scheduledFor !== undefined) {
    const when = parseSendAt(b.scheduledFor, c.timezone || b.timezone || 'Asia/Dhaka');
    if (!when) return res.status(400).json({ error: 'Choose a valid date and time to send.' });
    c.scheduledFor = when.toISOString();
  }
  if (b.status !== undefined) {
    if (b.status === 'scheduled' && c.status === 'draft') {
      if (!c.scheduledFor) return res.status(400).json({ error: 'Set a scheduled date and time first.' });
      c.status = 'scheduled';
    } else if (b.status === 'draft' && c.status === 'scheduled') {
      c.status = 'draft'; c.scheduledFor = null;
    } else if (b.status !== c.status) {
      return res.status(400).json({ error: 'Cannot change status from ' + c.status + ' to ' + b.status + ' here.' });
    }
  }
  saveDb(db); res.json(c);
});
app.post('/api/campaigns/:id/duplicate', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { db, c } = found;
  const copy = JSON.parse(JSON.stringify(c));
  copy.id = Date.now();
  copy.name = (c.name || 'Campaign') + ' (copy)';
  copy.status = 'draft'; copy.sentAt = null; copy.scheduledFor = null;
  copy.results = []; copy.events = [];
  copy.stats = { sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, unsubscribed: 0, opensByVariant: { A: 0, B: 0 }, clicksByVariant: { A: 0, B: 0 } };
  copy.sent = 0; copy.failed = 0; copy.total = 0;
  copy.abTest = Object.assign({}, c.abTest || {}, { winner: null, testRecipients: [], pendingRecipients: [] });
  copy.createdAt = new Date().toISOString();
  db.campaigns.push(normCampaign(copy)); saveDb(db);
  res.status(201).json(copy);
});
app.delete('/api/campaigns/:id', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { db, c } = found;
  if (c.status !== 'draft' && c.status !== 'scheduled' && c.status !== 'cancelled') {
    return res.status(400).json({ error: 'Only draft, scheduled or cancelled campaigns can be deleted (this one is ' + c.status + ').' });
  }
  db.campaigns = db.campaigns.filter(x => String(x.id) !== req.params.id);
  saveDb(db); res.json({ ok: true });
});
app.post('/api/campaigns/:id/reschedule', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { db, c } = found;
  if (c.status !== 'scheduled') return res.status(400).json({ error: 'Only a scheduled campaign can be rescheduled (this one is ' + c.status + ').' });
  const when = parseSendAt((req.body || {}).sendAt, (req.body || {}).timezone || c.timezone || 'Asia/Dhaka');
  if (!when) return res.status(400).json({ error: 'Choose a valid date and time to send.' });
  if (when.getTime() <= Date.now()) return res.status(400).json({ error: 'The scheduled time must be in the future.' });
  c.scheduledFor = when.toISOString();
  if ((req.body || {}).timezone) c.timezone = req.body.timezone;
  saveDb(db); res.json(c);
});
// Send a draft now. A campaign can only be sent once.
app.post('/api/campaigns/:id/send', async (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { c } = found;
  if (c.status !== 'draft') return res.status(400).json({ error: 'Only a draft campaign can be sent this way (this one is ' + c.status + ').' });
  try {
    const done = await executeCampaign(c);
    res.json(done);
  } catch (e) {
    const code = /No subscribed subscribers/.test(e.message) ? 400 : 500;
    res.status(code).json({ error: e.message });
  }
});
// Send the winning A/B variant to the audience that did not get the test.
app.post('/api/campaigns/:id/ab-winner', async (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { db, c } = found;
  const winner = (req.body || {}).winner;
  if (winner !== 'A' && winner !== 'B') return res.status(400).json({ error: 'winner must be "A" or "B".' });
  if (!c.abTest || !c.abTest.enabled) return res.status(400).json({ error: 'This campaign has no A/B test.' });
  c.abTest.winner = winner;
  const pending = (c.abTest.pendingRecipients || []).slice();
  saveDb(db);
  if (!pending.length) return res.json(c);
  try {
    await getAccessToken();
    const results = (c.results || []).slice();
    for (const email of pending) {
      const sub = db.subscribers.find(x => String(x.email).toLowerCase() === String(email).toLowerCase());
      if (!sub || sub.status === 'unsubscribed' || sub.suppressed) continue;
      try {
        await sendOne(c, sub, winner);
        results.push({ email: sub.email, status: 'sent', variant: winner, opened: false, clicked: false });
      } catch (e) {
        results.push({ email: sub.email, status: 'failed', variant: winner, opened: false, clicked: false, error: e.message });
      }
      await new Promise(r => setTimeout(r, 800));
    }
    const fresh = loadDb();
    const stored = fresh.campaigns.find(x => String(x.id) === String(c.id));
    if (stored) {
      stored.results = results;
      stored.abTest.winner = winner;
      stored.abTest.pendingRecipients = [];
      computeStats(stored);
      saveDb(fresh);
      return res.json(stored);
    }
    res.json(c);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/campaigns/:id/report', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { c } = found;
  res.json({ campaign: c, stats: c.stats, results: c.results || [], events: c.events || [] });
});
app.get('/api/campaigns/:id/events', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  res.json(found.c.events || []);
});
app.post('/api/campaigns/:id/unsubscribe', (req, res) => {
  const found = findCampaign(req, res); if (!found) return;
  const { db, c } = found;
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  if (!email) return res.status(400).json({ error: 'An email is required.' });
  const sub = db.subscribers.find(x => String(x.email).toLowerCase() === email);
  if (sub) sub.status = 'unsubscribed';
  c.events.push({ type: 'unsubscribe', email, at: new Date().toISOString() });
  computeStats(c); saveDb(db); res.json(c);
});

// Cancel a scheduled campaign (only while it is still scheduled).
app.post('/api/campaigns/:id/cancel', (req, res) => {
  const db = loadDb();
  const campaign = db.campaigns.find(x => String(x.id) === req.params.id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
  if (campaign.status !== 'scheduled') {
    return res.status(400).json({ error: 'Only a scheduled campaign can be cancelled (this one is ' + campaign.status + ').' });
  }
  campaign.status = 'cancelled';
  campaign.cancelledAt = new Date().toISOString();
  saveDb(db);
  res.json(campaign);
});

// Legacy quick send (v9): send now to everyone, no wizard.
app.post('/api/campaigns/send', async (req, res) => {
  const { templateId, subject, body, htmlBody, imageUrl } = req.body || {};
  const resolved = resolveTemplateAndContent(templateId, subject, body, htmlBody, imageUrl);
  if (resolved.error) return res.status(400).json({ error: resolved.error });
  const db = loadDb();
  const campaign = normCampaign({
    name: resolved.subject || 'Campaign', templateId: resolved.template ? resolved.template.id : null,
    subject: resolved.subject, body: resolved.body, htmlBody: resolved.htmlBody, imageUrl: resolved.imageUrl, status: 'draft',
  });
  db.campaigns.push(campaign); saveDb(db);
  try {
    const done = await executeCampaign(campaign);
    res.json(done);
  } catch (e) {
    const code = /No subscribed subscribers/.test(e.message) ? 400 : 500;
    res.status(code).json({ error: e.message });
  }
});

// Legacy schedule (v9): schedule a campaign for later. sendAt: ISO datetime; no timezone = Dhaka.
app.post('/api/campaigns/schedule', (req, res) => {
  const { templateId, subject, body, htmlBody, imageUrl, sendAt, timezone } = req.body || {};
  const resolved = resolveTemplateAndContent(templateId, subject, body, htmlBody, imageUrl);
  if (resolved.error) return res.status(400).json({ error: resolved.error });
  const when = parseSendAt(sendAt, timezone || 'Asia/Dhaka');
  if (!when) return res.status(400).json({ error: 'Choose a valid date and time to send.' });
  if (when.getTime() <= Date.now()) {
    return res.status(400).json({ error: 'The scheduled time must be in the future.' });
  }
  const db = loadDb();
  const campaign = normCampaign({
    name: resolved.subject || 'Campaign', templateId: resolved.template ? resolved.template.id : null,
    subject: resolved.subject, body: resolved.body, htmlBody: resolved.htmlBody, imageUrl: resolved.imageUrl,
    status: 'scheduled', scheduledFor: when.toISOString(), timezone: timezone || 'Asia/Dhaka',
  });
  db.campaigns.push(campaign); saveDb(db);
  res.status(201).json(campaign);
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
      try {
        const done = await executeCampaign(campaign);
        console.log('Scheduled campaign', campaign.id, 'done:', done.sent, 'sent,', done.failed, 'failed of', done.total);
      } catch (e) {
        console.error('Scheduled campaign', campaign.id, 'failed:', e.message);
      }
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
  const { to, templateId, subject, body, htmlBody, imageUrl } = req.body || {};
  if (!to) return res.status(400).json({ error: 'To address is required.' });
  const template = loadTemplates().find(t => t.id === templateId) || loadTemplates()[0];
  const sub = { name: 'there', email: to };
  try {
    await sendViaGmailApi({
      from: `"${process.env.FROM_NAME || 'Nexora Dash Cam'}" <${process.env.FROM_EMAIL || process.env.GMAIL_USER}>`,
      to, subject: render(subject || template.subject, sub),
      text: render(body !== undefined && body !== '' ? body : template.body, sub),
      htmlBody: render(htmlBody !== undefined && htmlBody !== '' ? htmlBody : (template.htmlBody || ''), sub),
      imageUrl: imageUrl || template.imageUrl || '',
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
