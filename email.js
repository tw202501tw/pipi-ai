'use strict';
/* PIPI AI email channels (zero dependencies).
 * Priority default: Brevo (300/day free) -> Mailjet (200/day, 6000/month free)
 * -> Gmail SMTP (~500/day) -> GAS (100/day). Total ~1100/day free.
 * Secrets are passed in from server settings/env; never hard-code them here.
 */
const net = require('net');
const tls = require('tls');

const LIMITS = { brevo: 300, mailjet: 200, gmail: 500, gas: 100 };
const NAMES = { brevo: 'Brevo', mailjet: 'Mailjet', gmail: 'Gmail SMTP', gas: 'Google Apps Script' };

function configured(cfg, ch) {
  if (!cfg || !cfg[ch] || cfg[ch].enabled === false) return false;
  if (ch === 'brevo') return !!(cfg.brevo.apiKey && cfg.brevo.senderEmail);
  if (ch === 'mailjet') return !!(cfg.mailjet.apiKey && cfg.mailjet.secretKey && cfg.mailjet.senderEmail);
  if (ch === 'gmail') return !!(cfg.gmail.user && cfg.gmail.appPassword);
  if (ch === 'gas') return !!(cfg.gas.webhookUrl && cfg.gas.sharedSecret);
  return false;
}
function anyConfigured(cfg) { return Object.keys(LIMITS).some(ch => configured(cfg, ch)); }
function order(cfg) {
  const canonical = ['brevo', 'mailjet', 'gmail', 'gas'];
  const result = [...new Set(Array.isArray(cfg && cfg.order) ? cfg.order.filter(c => LIMITS[c]) : [])];
  // Insert channels missing from an older saved order at their canonical spot
  // (e.g. mailjet lands second, not last, for pre-Mailjet databases).
  canonical.forEach((ch, i) => {
    if (result.includes(ch)) return;
    let pos = result.findIndex(c => canonical.indexOf(c) > i);
    if (pos < 0) pos = result.length;
    result.splice(pos, 0, ch);
  });
  return result;
}

async function sendBrevo(cfg, to, subject, body, fetchFn) {
  const res = await fetchFn('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', accept: 'application/json', 'api-key': cfg.brevo.apiKey },
    body: JSON.stringify({
      sender: { email: cfg.brevo.senderEmail, name: cfg.brevo.senderName || 'PIPI AI' },
      to: [{ email: to }], subject, textContent: body,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: data.code || data.message || ('HTTP_' + res.status) };
  return { ok: true, messageId: data.messageId };
}
async function sendMailjet(cfg, to, subject, body, fetchFn) {
  const auth = Buffer.from(cfg.mailjet.apiKey + ':' + cfg.mailjet.secretKey).toString('base64');
  const res = await fetchFn('https://api.mailjet.com/v3.1/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + auth },
    body: JSON.stringify({ Messages: [{
      From: { Email: cfg.mailjet.senderEmail, Name: cfg.mailjet.senderName || 'PIPI AI' },
      To: [{ Email: to }], Subject: subject, TextPart: body,
    }] }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  const msg = data && Array.isArray(data.Messages) ? data.Messages[0] : null;
  if (!res.ok || !msg || msg.Status !== 'success') {
    const err = msg && Array.isArray(msg.Errors) && msg.Errors[0] ? (msg.Errors[0].ErrorCode || msg.Errors[0].ErrorMessage) : null;
    return { ok: false, error: err || data.ErrorMessage || ('HTTP_' + res.status) };
  }
  return { ok: true, messageId: msg.To && msg.To[0] ? msg.To[0].MessageID : undefined };
}
async function sendGas(cfg, to, subject, body, fetchFn) {
  const res = await fetchFn(cfg.gas.webhookUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: cfg.gas.sharedSecret, to, subject, body }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok !== true) return { ok: false, error: data.error || ('HTTP_' + res.status), remainingQuota: data.remainingQuota };
  return { ok: true, remainingQuota: data.remainingQuota };
}

/* Minimal SMTP client: implicit TLS (465) or STARTTLS (587), AUTH LOGIN. */
function smtpSend(cfg, to, subject, body) {
  const g = cfg.gmail;
  const port = Number(g.port) === 587 ? 587 : 465;
  const host = 'smtp.gmail.com';
  const fromName = g.senderName || 'PIPI AI';
  const enc = s => '=?UTF-8?B?' + Buffer.from(String(s), 'utf8').toString('base64') + '?=';
  const message = [
    'From: ' + enc(fromName) + ' <' + g.user + '>',
    'To: <' + to + '>',
    'Subject: ' + enc(subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(String(body), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');
  return new Promise(resolve => {
    let socket, buffer = '', step = 0, done = false;
    const finish = r => { if (!done) { done = true; try { socket && socket.destroy(); } catch {} resolve(r); } };
    const timer = setTimeout(() => finish({ ok: false, error: 'SMTP_TIMEOUT' }), 20000);
    const send = line => socket.write(line + '\r\n');
    const steps = () => [
      () => send('EHLO pipi-ai'),
      ...(port === 587 ? [() => send('STARTTLS')] : []),
      () => send('EHLO pipi-ai'),
      () => send('AUTH LOGIN'),
      () => send(Buffer.from(g.user).toString('base64')),
      () => send(Buffer.from(String(g.appPassword).replace(/\s/g, '')).toString('base64')),
      () => send('MAIL FROM:<' + g.user + '>'),
      () => send('RCPT TO:<' + to + '>'),
      () => send('DATA'),
      () => { socket.write(message.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n'); },
      () => send('QUIT'),
    ];
    let cmds = steps();
    function onData(chunk) {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
        if (!/^\d{3} /.test(line)) continue; // wait for final line of multiline reply
        const code = Number(line.slice(0, 3));
        if (code >= 400) { clearTimeout(timer); return finish({ ok: false, error: 'SMTP_' + code }); }
        if (port === 587 && step === 2) { // after STARTTLS 220, upgrade then continue
          socket.removeListener('data', onData);
          socket = tls.connect({ socket, servername: host }, () => { socket.on('data', onData); cmds[step++](); });
          socket.on('error', () => { clearTimeout(timer); finish({ ok: false, error: 'SMTP_TLS_FAILED' }); });
          continue;
        }
        if (step >= cmds.length) { clearTimeout(timer); return finish({ ok: true }); }
        cmds[step++]();
      }
    }
    const onErr = () => { clearTimeout(timer); finish({ ok: false, error: 'SMTP_CONNECT_FAILED' }); };
    socket = port === 465
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    socket.on('data', onData);
    socket.on('error', onErr);
  });
}

/**
 * usage: { date, brevo, mailjet, gmail, gas } mutated on success (caller persists).
 * opts: { channel } force one channel (admin test), { fetchFn, smtpFn } for tests.
 */
async function sendEmail(cfg, usage, to, subject, body, opts = {}) {
  const fetchFn = opts.fetchFn || fetch;
  const smtpFn = opts.smtpFn || smtpSend;
  const channels = opts.channel ? [opts.channel] : order(cfg);
  const attempts = [];
  let anyReady = false;
  for (const ch of channels) {
    if (!configured(cfg, ch)) { attempts.push({ channel: ch, skipped: 'not_configured' }); continue; }
    if ((usage[ch] || 0) >= LIMITS[ch]) { attempts.push({ channel: ch, skipped: 'quota_full' }); continue; }
    anyReady = true;
    try {
      const r = ch === 'brevo' ? await sendBrevo(cfg, to, subject, body, fetchFn)
        : ch === 'mailjet' ? await sendMailjet(cfg, to, subject, body, fetchFn)
        : ch === 'gmail' ? await smtpFn(cfg, to, subject, body)
        : await sendGas(cfg, to, subject, body, fetchFn);
      if (r.ok) {
        usage[ch] = (usage[ch] || 0) + 1;
        return { ok: true, channel: ch, remainingQuota: r.remainingQuota, attempts };
      }
      attempts.push({ channel: ch, error: r.error || 'SEND_FAILED' });
      // GAS reports real remaining quota: sync local counter so we stop early.
      if (ch === 'gas' && typeof r.remainingQuota === 'number') usage.gas = Math.max(usage.gas || 0, LIMITS.gas - r.remainingQuota);
    } catch (e) { attempts.push({ channel: ch, error: 'SEND_FAILED' }); }
  }
  return { ok: false, error: anyReady ? 'EMAIL_SEND_FAILED' : 'EMAIL_NOT_CONFIGURED', attempts };
}

function usageView(cfg, usage) {
  return Object.keys(LIMITS).map(ch => ({
    channel: ch, name: NAMES[ch], configured: configured(cfg, ch),
    enabled: !cfg || !cfg[ch] || cfg[ch].enabled !== false,
    limit: LIMITS[ch], sentToday: usage[ch] || 0,
    remainingEstimate: Math.max(0, LIMITS[ch] - (usage[ch] || 0)),
  }));
}

module.exports = { LIMITS, NAMES, configured, anyConfigured, order, sendEmail, usageView, smtpSend };
