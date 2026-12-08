# Nexora Dash Cam — Mail Sender (full sending app)

A full Mailchimp-style email sender for Nexora Dash Cam: dashboard, audience,
templates, campaigns, and real sending through Gmail.

Branding is **Nexora Dash Cam** — not Innotech.

## What it does

- Dashboard with subscriber, campaign and emails-sent counts
- Audience: add, list, unsubscribe and delete subscribers
- 7 templates, all Nexora Dash Cam branded:
  - Profile Welcome — launch announcement
  - Subscriber Welcome
  - Subscription confirmed
  - Product offer
  - Product update & details
  - Announcement
  - Welcome message
- Send a campaign to all subscribed subscribers, one personalised email each
  (`{{name}}` and `{{email}}` are replaced per subscriber)
- Send a test email to one address
- Campaign history with sent / failed counts per recipient

## Run it locally

```bash
npm install
cp .env.example .env
# edit .env with your Gmail address and App Password
npm start
```

Open http://localhost:3000

## Gmail setup (sending)

This app sends with Gmail SMTP via Nodemailer. It does **not** use the Muse
Gmail connection — that connection only works inside Muse.

1. Turn on 2-Step Verification on the Google account.
2. Create an App Password: Google Account → Security → 2-Step Verification →
   App passwords. Choose Mail / Other.
3. Put it in `.env`:
   ```
   GMAIL_USER=mail2ovitelecom@gmail.com
   GMAIL_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx
   ```
4. Never commit `.env`. It is in `.gitignore`.

Gmail's daily sending limits apply (about 500 emails/day for a personal
Gmail account). For larger lists, use a transactional sender instead.

## Deploy it for a public domain

GitHub Pages **cannot** run this app — Pages only serves static files, and
this app needs a Node server to send email.

Deploy the server instead, for example:

- **Render:** New Web Service → connect this repo → Build: `npm install` →
  Start: `npm start` → add `GMAIL_USER` and `GMAIL_APP_PASSWORD` as
  environment variables. Render gives you a public `*.onrender.com` domain,
  and you can add your own custom domain there.
- **Vercel / Railway / Fly.io:** same idea — Node 18+, `npm start`,
  same two environment variables.

The static view-only site in the earlier `mail-sender-site` folder is only
for previewing the templates on GitHub Pages. It does not send email.

## Files

- `server.js` — Express API + Gmail sending
- `public/index.html` — dashboard, audience, templates and composer
- `data/templates.json` — the 7 Nexora Dash Cam templates
- `data/db.json` — created on first run; subscribers and campaigns (gitignored)
