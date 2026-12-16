'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const mailer = require('../email');

const cfg = () => ({
  order: ['brevo', 'mailjet', 'gmail', 'gas'],
  brevo: { enabled: true, apiKey: 'test-key', senderEmail: 'sender@example.com', senderName: 'PIPI AI' },
  mailjet: { enabled: true, apiKey: 'mj-key', secretKey: 'mj-secret', senderEmail: 'sender@example.com', senderName: 'PIPI AI' },
  gmail: { enabled: true, user: 'me@gmail.com', appPassword: 'abcd efgh', senderName: 'PIPI AI', port: 465 },
  gas: { enabled: true, webhookUrl: 'https://script.example/exec', sharedSecret: 's' },
});
const usage = () => ({ date: '2026-12-16', brevo: 0, mailjet: 0, gmail: 0, gas: 0 });
const okFetch = calls => async (url, opts) => {
  calls.push(url);
  return { ok: true, status: 201, json: async () => url.includes('brevo') ? { messageId: '1' }
    : url.includes('mailjet') ? { Messages: [{ Status: 'success', To: [{ MessageID: 2 }] }] }
    : { ok: true, remainingQuota: 99 } };
};

test('priority: Brevo first, counts usage', async () => {
  const u = usage(), calls = [];
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', { fetchFn: okFetch(calls), smtpFn: async () => ({ ok: true }) });
  assert.equal(r.ok, true); assert.equal(r.channel, 'brevo');
  assert.equal(u.brevo, 1); assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('api.brevo.com'));
});

test('fallback: Brevo fails -> Mailjet (basic auth, counts usage)', async () => {
  const u = usage(), calls = [];
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    fetchFn: async (url, opts) => { calls.push([url, opts]); return url.includes('brevo')
      ? { ok: false, status: 401, json: async () => ({ code: 'unauthorized' }) }
      : { ok: true, status: 200, json: async () => ({ Messages: [{ Status: 'success', To: [{ MessageID: 2 }] }] }) }; },
    smtpFn: async () => { throw new Error('should not reach gmail'); },
  });
  assert.equal(r.ok, true); assert.equal(r.channel, 'mailjet');
  assert.equal(u.mailjet, 1); assert.equal(u.brevo, 0); assert.equal(u.gmail, 0);
  assert.ok(calls[1][0].includes('api.mailjet.com/v3.1/send'));
  assert.equal(calls[1][1].headers.Authorization, 'Basic ' + Buffer.from('mj-key:mj-secret').toString('base64'));
  const payload = JSON.parse(calls[1][1].body);
  assert.equal(payload.Messages[0].From.Email, 'sender@example.com');
  assert.equal(payload.Messages[0].To[0].Email, 'a@b.com');
});

test('fallback: Brevo+Mailjet fail -> Gmail SMTP', async () => {
  const u = usage();
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ code: 'unauthorized' }) }),
    smtpFn: async () => ({ ok: true }),
  });
  assert.equal(r.channel, 'gmail'); assert.equal(u.gmail, 1); assert.equal(u.brevo, 0);
});

test('fallback: Brevo+Mailjet+Gmail fail -> GAS', async () => {
  const u = usage(), calls = [];
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    fetchFn: async url => { calls.push(url); return (url.includes('brevo') || url.includes('mailjet'))
      ? { ok: false, status: 400, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => ({ ok: true, remainingQuota: 90 }) }; },
    smtpFn: async () => ({ ok: false, error: 'SMTP_535' }),
  });
  assert.equal(r.channel, 'gas'); assert.equal(u.gas, 1); assert.equal(calls.length, 3);
});

test('quota full channels are skipped', async () => {
  const u = { date: 'x', brevo: 300, mailjet: 200, gmail: 500, gas: 0 };
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', { fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }) });
  assert.equal(r.channel, 'gas');
  assert.deepEqual(r.attempts.map(a => a.skipped), ['quota_full', 'quota_full', 'quota_full']);
});

test('all quota full -> not sent', async () => {
  const u = { date: 'x', brevo: 300, mailjet: 200, gmail: 500, gas: 100 };
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', { fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }) });
  assert.equal(r.ok, false);
});

test('unconfigured / disabled -> EMAIL_NOT_CONFIGURED, nothing sent', async () => {
  const c = cfg(); c.brevo.apiKey = ''; c.mailjet.secretKey = ''; c.gmail.enabled = false; c.gas.webhookUrl = '';
  assert.equal(mailer.anyConfigured(c), false);
  let called = false;
  const r = await mailer.sendEmail(c, usage(), 'a@b.com', 's', 'b', {
    fetchFn: async () => { called = true; }, smtpFn: async () => { called = true; },
  });
  assert.equal(r.ok, false); assert.equal(r.error, 'EMAIL_NOT_CONFIGURED'); assert.equal(called, false);
});

test('forced channel (admin test) uses only that channel', async () => {
  const u = usage();
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    channel: 'gmail', fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }),
  });
  assert.equal(r.channel, 'gmail'); assert.equal(u.brevo, 0);
});

test('mailjet quota full is skipped to next channel', async () => {
  const u = { date: 'x', brevo: 300, mailjet: 200, gmail: 0, gas: 0 };
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }),
  });
  assert.equal(r.channel, 'gmail'); assert.equal(u.mailjet, 200);
  assert.deepEqual(r.attempts.map(a => a.channel + ':' + a.skipped), ['brevo:quota_full', 'mailjet:quota_full']);
});

test('forced mailjet channel (admin test) uses only mailjet', async () => {
  const u = usage();
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    channel: 'mailjet', fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }),
  });
  assert.equal(r.channel, 'mailjet'); assert.equal(u.mailjet, 1); assert.equal(u.brevo, 0);
});

test('usage view remaining estimates', () => {
  const v = mailer.usageView(cfg(), { brevo: 10, mailjet: 200, gmail: 500, gas: 3 });
  assert.equal(v.find(c => c.channel === 'mailjet').limit, 200);
  assert.equal(v.find(c => c.channel === 'mailjet').remainingEstimate, 0);
  assert.equal(v.find(c => c.channel === 'brevo').remainingEstimate, 290);
  assert.equal(v.find(c => c.channel === 'gmail').remainingEstimate, 0);
  assert.equal(v.find(c => c.channel === 'gas').limit, 100);
});

test('old saved order without mailjet inserts it second', () => {
  assert.deepEqual(mailer.order({ order: ['brevo', 'gmail', 'gas'] }), ['brevo', 'mailjet', 'gmail', 'gas']);
  assert.deepEqual(mailer.order({}), ['brevo', 'mailjet', 'gmail', 'gas']);
});
