'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const mailer = require('../email');

const cfg = () => ({
  order: ['brevo', 'gmail', 'gas'],
  brevo: { enabled: true, apiKey: 'test-key', senderEmail: 'sender@example.com', senderName: 'PIPI AI' },
  gmail: { enabled: true, user: 'me@gmail.com', appPassword: 'abcd efgh', senderName: 'PIPI AI', port: 465 },
  gas: { enabled: true, webhookUrl: 'https://script.example/exec', sharedSecret: 's' },
});
const usage = () => ({ date: '2026-12-16', brevo: 0, gmail: 0, gas: 0 });
const okFetch = calls => async (url, opts) => {
  calls.push(url);
  return { ok: true, status: 201, json: async () => url.includes('brevo') ? { messageId: '1' } : { ok: true, remainingQuota: 99 } };
};

test('priority: Brevo first, counts usage', async () => {
  const u = usage(), calls = [];
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', { fetchFn: okFetch(calls), smtpFn: async () => ({ ok: true }) });
  assert.equal(r.ok, true); assert.equal(r.channel, 'brevo');
  assert.equal(u.brevo, 1); assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('api.brevo.com'));
});

test('fallback: Brevo fails -> Gmail SMTP', async () => {
  const u = usage();
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ code: 'unauthorized' }) }),
    smtpFn: async () => ({ ok: true }),
  });
  assert.equal(r.channel, 'gmail'); assert.equal(u.gmail, 1); assert.equal(u.brevo, 0);
});

test('fallback: Brevo+Gmail fail -> GAS', async () => {
  const u = usage(), calls = [];
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', {
    fetchFn: async url => { calls.push(url); return url.includes('brevo')
      ? { ok: false, status: 400, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => ({ ok: true, remainingQuota: 90 }) }; },
    smtpFn: async () => ({ ok: false, error: 'SMTP_535' }),
  });
  assert.equal(r.channel, 'gas'); assert.equal(u.gas, 1); assert.equal(calls.length, 2);
});

test('quota full channels are skipped', async () => {
  const u = { date: 'x', brevo: 300, gmail: 500, gas: 0 };
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', { fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }) });
  assert.equal(r.channel, 'gas');
  assert.deepEqual(r.attempts.map(a => a.skipped), ['quota_full', 'quota_full']);
});

test('all quota full -> not sent', async () => {
  const u = { date: 'x', brevo: 300, gmail: 500, gas: 100 };
  const r = await mailer.sendEmail(cfg(), u, 'a@b.com', 's', 'b', { fetchFn: okFetch([]), smtpFn: async () => ({ ok: true }) });
  assert.equal(r.ok, false);
});

test('unconfigured / disabled -> EMAIL_NOT_CONFIGURED, nothing sent', async () => {
  const c = cfg(); c.brevo.apiKey = ''; c.gmail.enabled = false; c.gas.webhookUrl = '';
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

test('usage view remaining estimates', () => {
  const v = mailer.usageView(cfg(), { brevo: 10, gmail: 500, gas: 3 });
  assert.equal(v.find(c => c.channel === 'brevo').remainingEstimate, 290);
  assert.equal(v.find(c => c.channel === 'gmail').remainingEstimate, 0);
  assert.equal(v.find(c => c.channel === 'gas').limit, 100);
});
