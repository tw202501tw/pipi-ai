'use strict';
/*
 * PIPI AI — standalone server (zero external dependencies, Node.js 18+)
 * Data is stored in data/db.json. For production, replace with a real database.
 * Secrets come from environment variables only — never hard-code them here.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pay = require('./payment');
const mailer = require('./email');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || 3000);

const TIERS = ['普通', '一般', '低階', '中階', '高階'];
const MODELS = {
  lite:  { name: 'PIPI-Lite',  minTier: 0, env: 'MODEL_LITE',  fallback: 'gpt-4o-mini', desc: '快速回答' },
  coder: { name: 'PIPI-Coder', minTier: 0, env: 'MODEL_CODER', fallback: 'gpt-4o-mini', desc: '寫程式與除錯' },
  pro:   { name: 'PIPI-Pro',   minTier: 2, env: 'MODEL_PRO',   fallback: 'gpt-4o',      desc: '深入推理（低階以上）' },
  ultra: { name: 'PIPI-Ultra', minTier: 3, env: 'MODEL_ULTRA', fallback: 'gpt-4o',      desc: '旗艦模型（中階／高階）' },
};

function defaultSettings() {
  return {
    plans: [ // monthly fee (NT$) and monthly points per tier
      { tier: '普通', price: 0,    monthlyPoints: 10000 },
      { tier: '一般', price: 50,   monthlyPoints: 30000 },
      { tier: '低階', price: 130,  monthlyPoints: 100000 },
      { tier: '中階', price: 600,  monthlyPoints: 500000 },
      { tier: '高階', price: 3000, monthlyPoints: null }, // null = unlimited
    ],
    modelCosts: { lite: 10, coder: 30, pro: 100, ultra: 300 },
    referralReward: 100000,
    referralCap: 30,
    officialCode: 'PIPI-OFFICIAL',
    officialCodeLimit: 100,
    officialCodeUsed: 0,
    payment: { // gateway config; keys stay server-side, never returned to frontend
      provider: 'none', // 'none' | 'newebpay' | 'ecpay'
      env: 'test',      // 'test' | 'production'
      publicBaseUrl: '', // e.g. https://pipi.example.com (for callbacks)
      newebpay: { merchantId: '', hashKey: '', hashIv: '' },
      ecpay: { merchantId: '', hashKey: '', hashIv: '' },
    },
    email: { // verification-code channels; secrets server-side only, masked in admin UI
      order: ['brevo', 'mailjet', 'gmail', 'gas'], // Brevo 300 -> Mailjet 200 -> Gmail ~500 -> GAS 100 (total ~1100/day)
      brevo: { enabled: true, apiKey: '', senderEmail: '', senderName: 'PIPI AI' },
      mailjet: { enabled: true, apiKey: '', secretKey: '', senderEmail: '', senderName: 'PIPI AI' },
      gmail: { enabled: true, user: '', appPassword: '', senderName: 'PIPI AI', port: 465 },
      gas: { enabled: true, webhookUrl: '', sharedSecret: '' },
    },
    rewards: { // free-points tasks (extra points, never expire)
      checkin: 500,            // daily check-in
      checkinStreakBonus: 2000, // extra on every 7th consecutive day
      dailyChatTarget: 3,      // successful AI chats per day
      dailyChatReward: 300,
      newcomerFirstChat: 1000, // one-time
      newcomerProfile: 500,    // one-time: confirm nickname / AI name
      newcomerCopyCode: 500,   // one-time: copy own share code
    },
  };
}
function defaultDb() {
  return {
    settings: defaultSettings(),
    users: [], conversations: [], pointTransactions: [], referrals: [], paymentOrders: [],
    codes: [], adminLogs: [], emailUsage: { date: null, brevo: 0, mailjet: 0, gmail: 0, gas: 0 },
    admin: { passwordHash: null },
    sessionSecret: crypto.randomBytes(32).toString('hex'),
  };
}
let db;
function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
    catch { db = defaultDb(); }
  } else db = defaultDb();
  const d = defaultDb();
  for (const k of Object.keys(d)) if (db[k] === undefined) db[k] = d[k];
  db.settings = Object.assign(defaultSettings(), db.settings || {});
  db.settings.rewards = Object.assign(defaultSettings().rewards, db.settings.rewards || {});
  db.settings.payment = Object.assign(defaultSettings().payment, db.settings.payment || {});
  for (const g of ['newebpay', 'ecpay']) db.settings.payment[g] = Object.assign({ merchantId: '', hashKey: '', hashIv: '' }, db.settings.payment[g] || {});
  const de = defaultSettings().email;
  db.settings.email = Object.assign(de, db.settings.email || {});
  for (const ch of ['brevo', 'mailjet', 'gmail', 'gas']) db.settings.email[ch] = Object.assign(de[ch], db.settings.email[ch] || {});
  if (!db.emailUsage) db.emailUsage = { date: null, brevo: 0, mailjet: 0, gmail: 0, gas: 0 };
  saveDb();
}
let saveTimer = null;
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  }, 30);
}
function saveDbNow() {
  clearTimeout(saveTimer);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

/* ---------- crypto helpers ---------- */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(password, salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return calc.length === orig.length && crypto.timingSafeEqual(calc, orig);
}
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function sessionSecret() { return process.env.SESSION_SECRET || db.sessionSecret; }
function signToken(payload, ttlMs) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}
function uid() { return crypto.randomBytes(12).toString('hex'); }
function shareCodeGen() {
  let code;
  do { code = 'PIPI-' + crypto.randomBytes(3).toString('hex').toUpperCase(); }
  while (db.users.some(u => u.shareCode === code));
  return code;
}

/* ---------- time / points ---------- */
function taipeiMonthKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' }).formatToParts(date);
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  return y + '-' + m;
}
function planOf(tierIdx) { return db.settings.plans[tierIdx]; }
function logPoints(user, amount, type, note) {
  db.pointTransactions.unshift({ id: uid(), userId: user.id, nickname: user.nickname, amount, type, note, at: new Date().toISOString() });
  if (db.pointTransactions.length > 5000) db.pointTransactions.length = 5000;
}
function refillMonthly(user) {
  const key = taipeiMonthKey();
  if (user.pointsMonth === key) return;
  user.pointsMonth = key;
  const plan = planOf(user.tier);
  user.monthlyPoints = plan.monthlyPoints === null ? null : plan.monthlyPoints;
  logPoints(user, plan.monthlyPoints || 0, 'monthly_refill', '每月點數補滿（' + TIERS[user.tier] + '）');
}
function totalPoints(user) {
  if (user.monthlyPoints === null) return null; // unlimited
  return user.monthlyPoints + user.extraPoints;
}

/* ---------- free-points rewards ---------- */
function taipeiDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function shiftDateKey(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}
function ensureRewards(user) {
  if (!user.rewards) user.rewards = {};
  const r = user.rewards;
  if (!r.dailyChat) r.dailyChat = { date: null, count: 0, claimed: false };
  if (!r.newcomer) r.newcomer = { firstChat: false, profile: false, copyCode: false };
  if (typeof r.checkinStreak !== 'number') r.checkinStreak = 0;
  if (typeof user.successfulChats !== 'number') {
    // derive from saved conversations for accounts created before this feature
    user.successfulChats = db.conversations
      .filter(c => c.userId === user.id)
      .reduce((n, c) => n + c.messages.filter(m => m.role === 'assistant').length, 0);
  }
  return r;
}
function grantExtra(user, amount, type, note) {
  user.extraPoints += amount;
  logPoints(user, amount, type, note);
}
function rewardsState(user) {
  const r = ensureRewards(user);
  const today = taipeiDateKey();
  const cfg = db.settings.rewards;
  const checkedToday = r.lastCheckinDate === today;
  const streakAlive = checkedToday || r.lastCheckinDate === shiftDateKey(today, -1);
  const streak = streakAlive ? r.checkinStreak : 0;
  const daily = r.dailyChat.date === today ? r.dailyChat : { date: today, count: 0, claimed: false };
  return {
    checkin: {
      todayDone: checkedToday, streak,
      reward: cfg.checkin, streakBonus: cfg.checkinStreakBonus,
      nextStreak: checkedToday ? streak : streak + 1,
      bonusToday: !checkedToday && (streak + 1) % 7 === 0,
    },
    dailyChat: {
      count: Math.min(daily.count, cfg.dailyChatTarget), target: cfg.dailyChatTarget,
      reward: cfg.dailyChatReward, claimed: daily.claimed,
      canClaim: !daily.claimed && daily.count >= cfg.dailyChatTarget,
    },
    newcomer: [
      { key: 'firstChat', name: '完成第一次 AI 對話', reward: cfg.newcomerFirstChat, done: r.newcomer.firstChat, canClaim: !r.newcomer.firstChat && user.successfulChats >= 1 },
      { key: 'profile', name: '確認暱稱與 AI 名稱', reward: cfg.newcomerProfile, done: r.newcomer.profile, canClaim: !r.newcomer.profile },
      { key: 'copyCode', name: '複製你的分享代碼', reward: cfg.newcomerCopyCode, done: r.newcomer.copyCode, canClaim: !r.newcomer.copyCode },
    ],
  };
}

/* ---------- membership expiry ---------- */
function checkExpiry(user) {
  const now = Date.now();
  let expired = false;
  if (user.subscription && user.subscription.status === 'trial' && user.subscription.endsAt && new Date(user.subscription.endsAt).getTime() <= now) expired = true;
  if (user.adminTerm && !user.adminTerm.permanent && user.adminTerm.expiresAt && new Date(user.adminTerm.expiresAt).getTime() <= now) expired = true;
  if (expired && user.tier > 0) {
    user.tier = 0;
    user.tierSource = 'free';
    user.subscription = null;
    user.adminTerm = null;
    user.pendingExpiryPrompt = true;
    const plan = planOf(0);
    if (user.monthlyPoints === null || user.monthlyPoints > plan.monthlyPoints) user.monthlyPoints = plan.monthlyPoints;
    logPoints(user, 0, 'expiry', '會員效期到期，降回普通會員（額外點數保留）');
    saveDb();
  }
}
function publicUser(user) {
  refillMonthly(user); checkExpiry(user);
  return {
    id: user.id, email: user.email, nickname: user.nickname, aiName: user.aiName,
    tier: user.tier, tierName: TIERS[user.tier], tierSource: user.tierSource,
    monthlyPoints: user.monthlyPoints, extraPoints: user.extraPoints,
    totalPoints: totalPoints(user), pointsMonth: user.pointsMonth,
    shareCode: user.shareCode, referralCount: user.referralCount, referralEarned: user.referralEarned,
    trialUsed: user.trialUsed, subscription: user.subscription, adminTerm: user.adminTerm,
    pendingExpiryPrompt: !!user.pendingExpiryPrompt, createdAt: user.createdAt,
  };
}
function adminLog(type, detail) {
  db.adminLogs.unshift({ id: uid(), type, detail, at: new Date().toISOString() });
  if (db.adminLogs.length > 2000) db.adminLogs.length = 2000;
}

/* ---------- email: Brevo -> Mailjet -> Gmail SMTP -> GAS (free quota stacking) ---------- */
function emailCfg() {
  const e = JSON.parse(JSON.stringify(db.settings.email));
  // environment variables override / fill blanks (secrets need not live in db.json)
  if (process.env.BREVO_API_KEY) e.brevo.apiKey = process.env.BREVO_API_KEY;
  if (process.env.BREVO_SENDER_EMAIL) e.brevo.senderEmail = process.env.BREVO_SENDER_EMAIL;
  if (process.env.BREVO_SENDER_NAME) e.brevo.senderName = process.env.BREVO_SENDER_NAME;
  if (process.env.MAILJET_API_KEY) e.mailjet.apiKey = process.env.MAILJET_API_KEY;
  if (process.env.MAILJET_SECRET_KEY) e.mailjet.secretKey = process.env.MAILJET_SECRET_KEY;
  if (process.env.MAILJET_SENDER_EMAIL) e.mailjet.senderEmail = process.env.MAILJET_SENDER_EMAIL;
  if (process.env.MAILJET_SENDER_NAME) e.mailjet.senderName = process.env.MAILJET_SENDER_NAME;
  if (process.env.GMAIL_SMTP_USER) e.gmail.user = process.env.GMAIL_SMTP_USER;
  if (process.env.GMAIL_APP_PASSWORD) e.gmail.appPassword = process.env.GMAIL_APP_PASSWORD;
  if (process.env.GMAIL_SMTP_PORT) e.gmail.port = Number(process.env.GMAIL_SMTP_PORT);
  if (process.env.GAS_WEBHOOK_URL) e.gas.webhookUrl = process.env.GAS_WEBHOOK_URL;
  if (process.env.GAS_SHARED_SECRET) e.gas.sharedSecret = process.env.GAS_SHARED_SECRET;
  return e;
}
function emailConfigured() { return mailer.anyConfigured(emailCfg()); }
function emailUsageToday() {
  const today = taipeiDateKey();
  if (db.emailUsage.date !== today) db.emailUsage = { date: today, brevo: 0, mailjet: 0, gmail: 0, gas: 0 };
  return db.emailUsage;
}
async function sendEmail(to, subject, body, opts) {
  const usage = emailUsageToday();
  const r = await mailer.sendEmail(emailCfg(), usage, to, subject, body, opts);
  saveDb();
  return r;
}
function emailAdminView() {
  const cfg = emailCfg();
  return {
    configured: emailConfigured(), order: mailer.order(cfg),
    channels: mailer.usageView(cfg, emailUsageToday()),
    brevo: { enabled: cfg.brevo.enabled !== false, senderEmail: cfg.brevo.senderEmail, senderName: cfg.brevo.senderName, hasApiKey: !!cfg.brevo.apiKey },
    mailjet: { enabled: cfg.mailjet.enabled !== false, senderEmail: cfg.mailjet.senderEmail, senderName: cfg.mailjet.senderName, hasApiKey: !!cfg.mailjet.apiKey, hasSecretKey: !!cfg.mailjet.secretKey },
    gmail: { enabled: cfg.gmail.enabled !== false, user: cfg.gmail.user, senderName: cfg.gmail.senderName, port: cfg.gmail.port, hasAppPassword: !!cfg.gmail.appPassword },
    gas: { enabled: cfg.gas.enabled !== false, webhookUrl: cfg.gas.webhookUrl, hasSharedSecret: !!cfg.gas.sharedSecret },
  };
}

/* ---------- verification codes ---------- */
const CODE_TTL = 10 * 60 * 1000, CODE_MAX_ATTEMPTS = 5, CODE_COOLDOWN = 60 * 1000;
async function requestCode(email, purpose) {
  if (!emailConfigured()) return { ok: false, status: 503, error: '寄信服務尚未設定，註冊與驗證碼登入暫時停用。站長完成寄信設定（Brevo／Mailjet／Gmail SMTP／Google Apps Script 任一）後就會開放。' };
  const now = Date.now();
  const recent = db.codes.find(c => c.email === email && c.purpose === purpose && now - c.createdAt < CODE_COOLDOWN);
  if (recent) return { ok: false, status: 429, error: '請等 60 秒後再重新寄送驗證碼。' };
  const today = db.codes.filter(c => c.email === email && taipeiMonthKey(new Date(c.createdAt)) === taipeiMonthKey() && new Date(c.createdAt).getDate() === new Date().getDate()).length;
  if (today >= 10) return { ok: false, status: 429, error: '這個 email 今天寄送次數已達上限，請明天再試。' };
  const code = String(crypto.randomInt(100000, 1000000));
  db.codes = db.codes.filter(c => !(c.email === email && c.purpose === purpose));
  db.codes.push({ email, purpose, codeHash: sha256(email + ':' + code), createdAt: now, expiresAt: now + CODE_TTL, attempts: 0 });
  saveDb();
  const sent = await sendEmail(email, 'PIPI AI 驗證碼', '你的 PIPI AI 驗證碼是：' + code + '\n10 分鐘內有效。如果不是你本人操作，請忽略這封信。');
  if (!sent.ok) {
    db.codes = db.codes.filter(c => !(c.email === email && c.purpose === purpose));
    saveDb();
    return { ok: false, status: 502, error: '驗證碼寄送失敗，請稍後再試。' };
  }
  return { ok: true };
}
function verifyCode(email, purpose, code) {
  const rec = db.codes.find(c => c.email === email && c.purpose === purpose);
  if (!rec) return { ok: false, error: '驗證碼不正確或已過期，請重新寄送。' };
  if (rec.expiresAt < Date.now()) return { ok: false, error: '驗證碼已過期，請重新寄送。' };
  if (rec.attempts >= CODE_MAX_ATTEMPTS) return { ok: false, error: '錯誤次數太多，請重新寄送驗證碼。' };
  if (sha256(email + ':' + code) !== rec.codeHash) {
    rec.attempts += 1; saveDb();
    return { ok: false, error: '驗證碼不正確，請再確認。' };
  }
  db.codes = db.codes.filter(c => c !== rec);
  saveDb();
  return { ok: true };
}

/* ---------- invite codes ---------- */
function validateInvite(code, selfEmail) {
  if (!code) return { ok: false, error: '請輸入邀請碼。' };
  const c = String(code).trim().toUpperCase();
  if (c === String(db.settings.officialCode).toUpperCase()) {
    if (db.settings.officialCodeUsed >= db.settings.officialCodeLimit) return { ok: false, error: '官方代碼已用完。' };
    return { ok: true, type: 'official' };
  }
  const sharer = db.users.find(u => u.shareCode.toUpperCase() === c);
  if (!sharer) return { ok: false, error: '邀請碼無效，請確認後再試，或按「否」跳過。' };
  if (selfEmail && sharer.email === selfEmail) return { ok: false, error: '不能使用自己的分享代碼。' };
  return { ok: true, type: 'share', sharer };
}
function applyInvite(newUser, code) {
  const v = validateInvite(code, newUser.email);
  if (!v.ok) return v;
  const reward = db.settings.referralReward;
  newUser.extraPoints += reward;
  logPoints(newUser, reward, 'referral_invitee', '使用邀請碼獎勵');
  if (v.type === 'official') {
    db.settings.officialCodeUsed += 1;
    db.referrals.unshift({ id: uid(), type: 'official', invitee: newUser.nickname, reward, at: new Date().toISOString() });
  } else {
    const sharer = v.sharer;
    let sharerReward = 0;
    if (sharer.referralCount < db.settings.referralCap) {
      sharerReward = reward;
      sharer.extraPoints += reward;
      sharer.referralEarned += reward;
      logPoints(sharer, reward, 'referral_sharer', '邀請 ' + newUser.nickname + ' 註冊獎勵');
    }
    sharer.referralCount += 1;
    db.referrals.unshift({ id: uid(), type: 'share', sharer: sharer.nickname, invitee: newUser.nickname, reward, sharerReward, at: new Date().toISOString() });
  }
  return { ok: true };
}

/* ---------- AI ---------- */
function aiConfigured() { return !!process.env.AI_API_KEY; }
async function callAI(modelKey, user, history) {
  const base = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env[MODELS[modelKey].env] || MODELS[modelKey].fallback;
  const system = '你是「' + user.aiName + '」，使用者的 AI 助理。使用者的暱稱是「' + user.nickname + '」，請用這個暱稱稱呼對方，並以「' + user.aiName + '」自稱。用繁體中文回答，除非使用者使用其他語言。你可以聊天、寫程式、除錯、翻譯。';
  const res = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.AI_API_KEY },
    body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, ...history] }),
    signal: AbortSignal.timeout(120000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('AI_HTTP_' + res.status);
  const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error('AI_EMPTY');
  return text;
}


/* ---------- payments (NewebPay / ECPay) ---------- */
function paymentCfg() {
  const p = db.settings.payment;
  const envCfg = {
    newebpay: { merchantId: process.env.NEWEBPAY_MERCHANT_ID, hashKey: process.env.NEWEBPAY_HASH_KEY, hashIv: process.env.NEWEBPAY_HASH_IV },
    ecpay: { merchantId: process.env.ECPAY_MERCHANT_ID, hashKey: process.env.ECPAY_HASH_KEY, hashIv: process.env.ECPAY_HASH_IV },
  };
  const merged = {};
  for (const g of ['newebpay', 'ecpay']) {
    merged[g] = { ...p[g] };
    for (const k of ['merchantId', 'hashKey', 'hashIv']) if (envCfg[g][k]) merged[g][k] = envCfg[g][k];
  }
  return { provider: p.provider, env: p.env, publicBaseUrl: (process.env.PUBLIC_BASE_URL || p.publicBaseUrl || '').replace(/\/$/, ''), ...merged };
}
function paymentConfigured() {
  const c = paymentCfg();
  if (c.provider !== 'newebpay' && c.provider !== 'ecpay') return false;
  const g = c[c.provider];
  return !!(g.merchantId && g.hashKey && g.hashIv && c.publicBaseUrl);
}
function orderNoGen() { return 'PIPI' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase(); }
function addPeriod(date, billing) { const d = new Date(date); if (billing === 'yearly') d.setFullYear(d.getFullYear() + 1); else d.setMonth(d.getMonth() + 1); return d; }
function activatePaid(user, order) {
  const now = new Date();
  const prevEnd = user.subscription && user.subscription.endsAt ? new Date(user.subscription.endsAt) : null;
  const base = prevEnd && prevEnd > now ? prevEnd : now;
  const ends = addPeriod(base, order.billing);
  const oldPlan = planOf(user.tier), newPlan = planOf(order.tier);
  user.tier = order.tier; user.tierSource = 'paid'; user.adminTerm = null; user.pendingExpiryPrompt = false;
  user.subscription = { status: 'paid', tier: order.tier, billing: order.billing, startedAt: (user.subscription && user.subscription.startedAt) || now.toISOString(), endsAt: ends.toISOString(), autoRenew: true, amount: order.amount, provider: order.provider, orderNo: order.orderNo, paymentStatus: 'ok' };
  if (newPlan.monthlyPoints === null) user.monthlyPoints = null;
  else if (oldPlan.monthlyPoints !== null && newPlan.monthlyPoints > oldPlan.monthlyPoints) {
    const diff = newPlan.monthlyPoints - oldPlan.monthlyPoints;
    user.monthlyPoints = (user.monthlyPoints || 0) + diff;
    logPoints(user, diff, 'tier_upgrade', '付費升級' + TIERS[order.tier] + '補每月點數差額');
  }
}
function recordCharge(order, chargeKey, amount, ok, detail) {
  if (order.charges.some(c => c.key === chargeKey)) return false; // idempotent
  order.charges.push({ key: chargeKey, amount, ok, detail: detail || '', at: new Date().toISOString() });
  order.lastChargeAt = new Date().toISOString();
  return true;
}
function createCheckout(user, tier, billing, trialBind) {
  const c = paymentCfg();
  const plan = planOf(tier);
  const amount = billing === 'yearly' ? Math.round(plan.price * 12 * 0.8) : plan.price;
  const order = {
    id: uid(), orderNo: orderNoGen(), userId: user.id, nickname: user.nickname,
    tier, billing, amount, provider: c.provider, env: c.env,
    status: 'pending', trialBind: !!trialBind, periodNo: null, tradeNo: null,
    charges: [], createdAt: new Date().toISOString(),
  };
  db.paymentOrders.unshift(order);
  const desc = 'PIPI AI ' + TIERS[tier] + '會員' + (billing === 'yearly' ? '年繳' : '月繳');
  let form;
  if (c.provider === 'newebpay') {
    const trialEnd = addPeriod(new Date(), 'monthly');
    form = pay.newebpayPeriodForm(c.newebpay, c.env, {
      orderNo: order.orderNo, desc, amount, billing, email: user.email,
      // trial: PeriodStartType=3 binds card without charging; first charge on trial-end day.
      startType: trialBind ? 3 : 2,
      periodPointMonthly: trialBind ? String(trialEnd.getDate()).padStart(2, '0') : String(new Date().getDate()).padStart(2, '0'),
      periodPointYearly: String(trialEnd.getMonth() + 1).padStart(2, '0') + String(trialEnd.getDate()).padStart(2, '0'),
      notifyUrl: c.publicBaseUrl + '/api/payment/newebpay/notify',
      returnUrl: c.publicBaseUrl + '/',
    });
  } else {
    // ECPay period orders authorize the first period immediately, so trial users
    // bind at trial end instead (handled by caller); here it is a paid start.
    form = pay.ecpayPeriodForm(c.ecpay, c.env, {
      orderNo: order.orderNo, desc, amount, billing,
      notifyUrl: c.publicBaseUrl + '/api/payment/ecpay/notify',
      periodNotifyUrl: c.publicBaseUrl + '/api/payment/ecpay/period-notify',
      returnUrl: c.publicBaseUrl + '/',
    });
  }
  saveDbNow();
  return { order, form };
}
async function cancelMandate(user) {
  const order = db.paymentOrders.find(o => o.userId === user.id && ['active', 'trial_bind'].includes(o.status));
  if (!order) return { ok: true, note: 'no_mandate' };
  const c = paymentCfg();
  try {
    let r;
    if (order.provider === 'newebpay') {
      if (!order.periodNo) return { ok: false, note: 'missing_period_no' };
      r = await pay.newebpayAlterStatus(c.newebpay, order.env, order.orderNo, order.periodNo, 'terminate');
      if (r.Status !== 'SUCCESS') return { ok: false, note: r.Status + ':' + (r.Message || '') };
    } else {
      r = await pay.ecpayCancelPeriod(c.ecpay, order.env, order.orderNo);
      if (String(r.RtnCode) !== '1') return { ok: false, note: r.RtnCode + ':' + (r.RtnMsg || '') };
    }
    order.status = 'cancelled';
    return { ok: true, note: 'terminated' };
  } catch (e) { return { ok: false, note: 'gateway_error' }; }
}
async function refundLastCharge(user, amount) {
  const order = db.paymentOrders.find(o => o.userId === user.id && o.charges.some(ch => ch.ok && !ch.refunded));
  if (!order || amount <= 0) return { ok: false, note: 'manual' };
  const charge = order.charges.find(ch => ch.ok && !ch.refunded);
  const c = paymentCfg();
  try {
    let r;
    if (order.provider === 'newebpay') {
      r = await pay.newebpayRefund(c.newebpay, order.env, order.orderNo, amount);
      if (r.Status !== 'SUCCESS') return { ok: false, note: 'gateway:' + r.Status };
    } else {
      if (!order.tradeNo) return { ok: false, note: 'manual' };
      r = await pay.ecpayRefund(c.ecpay, order.env, order.orderNo, order.tradeNo, amount);
      if (String(r.RtnCode) !== '1') return { ok: false, note: 'gateway:' + r.RtnCode };
    }
    charge.refunded = true; charge.refundAmount = amount;
    return { ok: true, note: 'refunded' };
  } catch { return { ok: false, note: 'gateway_error' }; }
}

/* ---------- HTTP plumbing ---------- */
const rateMap = new Map();
function rateLimited(ip, bucket, limit, windowMs) {
  const key = ip + ':' + bucket, now = Date.now();
  const arr = (rateMap.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now); rateMap.set(key, arr);
  return arr.length > limit;
}
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1024 * 1024) { reject(new Error('TOO_LARGE')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      if ((req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) {
        const out = {}; for (const [k, v] of new URLSearchParams(raw)) out[k] = v; return resolve(out);
      }
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('BAD_JSON')); }
    });
    req.on('error', reject);
  });
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function authUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const p = verifyToken(token);
  if (!p || p.kind !== 'user') return null;
  return db.users.find(u => u.id === p.sub) || null;
}
function authAdmin(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const p = verifyToken(token);
  return !!(p && p.kind === 'admin');
}
function plansPayload() {
  return {
    tiers: db.settings.plans.map((p, i) => ({
      tier: i, name: p.tier, price: p.price,
      yearlyPrice: Math.round(p.price * 12 * 0.8),
      monthlyPoints: p.monthlyPoints,
    })),
    models: Object.entries(MODELS).map(([key, m]) => ({
      key, name: m.name, desc: m.desc, minTier: m.minTier, minTierName: TIERS[m.minTier],
      cost: db.settings.modelCosts[key],
    })),
    emailConfigured: emailConfigured(),
    aiConfigured: aiConfigured(),
    paymentConfigured: paymentConfigured(),
    paymentProvider: paymentCfg().provider,
    referralReward: db.settings.referralReward,
    referralCap: db.settings.referralCap,
    rewards: db.settings.rewards,
  };
}

function redactedSettings() {
  const s = JSON.parse(JSON.stringify(db.settings));
  for (const g of ['newebpay', 'ecpay']) if (s.payment && s.payment[g]) { s.payment[g].hashKey = ''; s.payment[g].hashIv = ''; }
  if (s.email) { s.email.brevo.apiKey = ''; s.email.mailjet.apiKey = ''; s.email.mailjet.secretKey = ''; s.email.gmail.appPassword = ''; s.email.gas.sharedSecret = ''; }
  return s;
}
async function handleApi(req, res, url) {
  const ip = req.socket.remoteAddress || 'unknown';
  const route = url.pathname;
  let body = {};
  if (req.method === 'POST') { try { body = await readBody(req); } catch { return sendJson(res, 400, { ok: false, error: '請求格式錯誤。' }); } }
  const needUser = () => { const u = authUser(req); if (!u) sendJson(res, 401, { ok: false, error: '請先登入。' }); return u; };
  const needAdmin = () => { if (!authAdmin(req)) { sendJson(res, 401, { ok: false, error: '總管理員登入已失效，請重新登入。' }); return false; } return true; };

  /* ----- public ----- */
  if (route === '/api/plans' && req.method === 'GET') return sendJson(res, 200, { ok: true, ...plansPayload() });
  if (route === '/api/status' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, emailConfigured: emailConfigured(), aiConfigured: aiConfigured(), adminActivated: !!db.admin.passwordHash });
  }

  /* ----- registration ----- */
  if (route === '/api/register/request-code') {
    if (rateLimited(ip, 'code', 10, 10 * 60 * 1000)) return sendJson(res, 429, { ok: false, error: '操作太頻繁，請稍後再試。' });
    const email = String(body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return sendJson(res, 400, { ok: false, error: '請輸入正確的 email。' });
    if (db.users.some(u => u.email === email)) return sendJson(res, 400, { ok: false, error: '這個 email 已經註冊過了，請直接登入。' });
    const r = await requestCode(email, 'register');
    return sendJson(res, r.ok ? 200 : r.status, r.ok ? { ok: true } : { ok: false, error: r.error });
  }
  if (route === '/api/register/verify-code') {
    const email = String(body.email || '').trim().toLowerCase();
    const r = verifyCode(email, 'register', String(body.code || '').trim());
    if (!r.ok) return sendJson(res, 400, { ok: false, error: r.error });
    return sendJson(res, 200, { ok: true, regToken: signToken({ kind: 'register', email }, 30 * 60 * 1000) });
  }
  if (route === '/api/register/validate-invite') {
    const p = verifyToken(body.regToken);
    if (!p || p.kind !== 'register') return sendJson(res, 401, { ok: false, error: '註冊流程已逾時，請重新開始。' });
    const v = validateInvite(body.inviteCode, p.email);
    return sendJson(res, v.ok ? 200 : 400, v.ok ? { ok: true } : { ok: false, error: v.error });
  }
  if (route === '/api/register/complete') {
    const p = verifyToken(body.regToken);
    if (!p || p.kind !== 'register') return sendJson(res, 401, { ok: false, error: '註冊流程已逾時，請重新開始。' });
    const nickname = String(body.nickname || '').trim();
    const aiName = String(body.aiName || '').trim();
    const password = String(body.password || '');
    if (nickname.length < 1 || nickname.length > 30) return sendJson(res, 400, { ok: false, error: '暱稱需為 1–30 個字。' });
    if (db.users.some(u => u.nickname.toLowerCase() === nickname.toLowerCase())) return sendJson(res, 400, { ok: false, error: '這個暱稱已經有人用了，請換一個。' });
    if (aiName.length < 1 || aiName.length > 30) return sendJson(res, 400, { ok: false, error: 'AI 名稱需為 1–30 個字。' });
    if (password.length < 6) return sendJson(res, 400, { ok: false, error: '密碼至少 6 個字。' });
    if (db.users.some(u => u.email === p.email)) return sendJson(res, 400, { ok: false, error: '這個 email 已經註冊過了，請直接登入。' });
    if (body.hasInvite && body.inviteCode) {
      const v = validateInvite(body.inviteCode, p.email);
      if (!v.ok) return sendJson(res, 400, { ok: false, error: v.error });
    }
    const user = {
      id: uid(), email: p.email, nickname, aiName,
      passwordHash: hashPassword(password),
      tier: 0, tierSource: 'free',
      monthlyPoints: planOf(0).monthlyPoints, extraPoints: 0, pointsMonth: taipeiMonthKey(),
      shareCode: shareCodeGen(), referralCount: 0, referralEarned: 0,
      trialUsed: false, subscription: null, adminTerm: null, pendingExpiryPrompt: false,
      successfulChats: 0,
      rewards: { lastCheckinDate: null, checkinStreak: 0, dailyChat: { date: null, count: 0, claimed: false }, newcomer: { firstChat: false, profile: false, copyCode: false } },
      createdAt: new Date().toISOString(),
    };
    db.users.push(user);
    logPoints(user, user.monthlyPoints, 'monthly_refill', '註冊贈送本月點數（普通會員）');
    if (body.hasInvite && body.inviteCode) applyInvite(user, body.inviteCode);
    saveDbNow();
    return sendJson(res, 200, { ok: true, token: signToken({ kind: 'user', sub: user.id }, 30 * 24 * 3600 * 1000), user: publicUser(user) });
  }

  /* ----- login ----- */
  if (route === '/api/login/password') {
    if (rateLimited(ip, 'login', 20, 10 * 60 * 1000)) return sendJson(res, 429, { ok: false, error: '嘗試次數太多，請稍後再試。' });
    const email = String(body.email || '').trim().toLowerCase();
    const user = db.users.find(u => u.email === email);
    if (!user || !verifyPassword(String(body.password || ''), user.passwordHash)) {
      return sendJson(res, 401, { ok: false, error: 'email 或密碼不正確。' });
    }
    return sendJson(res, 200, { ok: true, token: signToken({ kind: 'user', sub: user.id }, 30 * 24 * 3600 * 1000), user: publicUser(user) });
  }
  if (route === '/api/login/request-code') {
    if (rateLimited(ip, 'code', 10, 10 * 60 * 1000)) return sendJson(res, 429, { ok: false, error: '操作太頻繁，請稍後再試。' });
    const email = String(body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return sendJson(res, 400, { ok: false, error: '請輸入正確的 email。' });
    if (!emailConfigured()) return sendJson(res, 503, { ok: false, error: '寄信服務尚未設定，驗證碼登入暫時停用，請用密碼登入。' });
    // Do not reveal whether the account exists: only actually send if it does.
    if (db.users.some(u => u.email === email)) {
      const r = await requestCode(email, 'login');
      if (!r.ok) return sendJson(res, r.status, { ok: false, error: r.error });
    }
    return sendJson(res, 200, { ok: true, message: '如果這個 email 已註冊，驗證碼已寄出。' });
  }
  if (route === '/api/login/verify-code') {
    const email = String(body.email || '').trim().toLowerCase();
    const r = verifyCode(email, 'login', String(body.code || '').trim());
    const user = db.users.find(u => u.email === email);
    if (!r.ok || !user) return sendJson(res, 401, { ok: false, error: '驗證碼不正確或已過期。' });
    return sendJson(res, 200, { ok: true, token: signToken({ kind: 'user', sub: user.id }, 30 * 24 * 3600 * 1000), user: publicUser(user) });
  }

  /* ----- user ----- */
  if (route === '/api/me' && req.method === 'GET') {
    const user = needUser(); if (!user) return;
    return sendJson(res, 200, { ok: true, user: publicUser(user), ...plansPayload() });
  }
  if (route === '/api/me/points' && req.method === 'GET') {
    const user = needUser(); if (!user) return;
    return sendJson(res, 200, { ok: true, transactions: db.pointTransactions.filter(t => t.userId === user.id).slice(0, 100) });
  }
  if (route === '/api/conversations' && req.method === 'GET') {
    const user = needUser(); if (!user) return;
    const list = db.conversations.filter(c => c.userId === user.id)
      .map(c => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return sendJson(res, 200, { ok: true, conversations: list });
  }
  if (route === '/api/conversations/get') {
    const user = needUser(); if (!user) return;
    const conv = db.conversations.find(c => c.id === body.id && c.userId === user.id);
    if (!conv) return sendJson(res, 404, { ok: false, error: '找不到對話。' });
    return sendJson(res, 200, { ok: true, conversation: conv });
  }
  if (route === '/api/chat') {
    const user = needUser(); if (!user) return;
    if (rateLimited(ip, 'chat', 60, 60 * 1000)) return sendJson(res, 429, { ok: false, error: '傳送太頻繁，請稍等一下。' });
    refillMonthly(user); checkExpiry(user);
    const modelKey = MODELS[body.model] ? body.model : 'lite';
    const model = MODELS[modelKey];
    if (user.tier < model.minTier) return sendJson(res, 403, { ok: false, error: model.name + ' 需要' + TIERS[model.minTier] + '以上會員。' });
    const message = String(body.message || '').trim();
    if (!message) return sendJson(res, 400, { ok: false, error: '請輸入訊息。' });
    if (!aiConfigured()) return sendJson(res, 503, { ok: false, error: 'AI 尚未設定（站長需設定 AI_API_KEY），目前無法回答。' });
    const cost = db.settings.modelCosts[modelKey];
    const unlimited = user.monthlyPoints === null;
    if (!unlimited && totalPoints(user) < cost) {
      return sendJson(res, 402, { ok: false, error: '點數不足（需要 ' + cost + ' 點，目前 ' + totalPoints(user) + ' 點）。可以邀請朋友賺點數，或升級會員。' });
    }
    let conv = body.conversationId ? db.conversations.find(c => c.id === body.conversationId && c.userId === user.id) : null;
    if (!conv) {
      conv = { id: uid(), userId: user.id, title: message.slice(0, 30), messages: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      db.conversations.push(conv);
    }
    const history = conv.messages.slice(-20).map(m => ({ role: m.role, content: m.content }));
    history.push({ role: 'user', content: message });
    let reply;
    try { reply = await callAI(modelKey, user, history); }
    catch { return sendJson(res, 502, { ok: false, error: 'AI 回答失敗，這次沒有扣點，請再試一次。' }); }
    // Deduct only after a successful reply: monthly points first, then extra.
    if (!unlimited) {
      let remain = cost;
      const fromMonthly = Math.min(user.monthlyPoints, remain);
      user.monthlyPoints -= fromMonthly; remain -= fromMonthly;
      if (remain > 0) user.extraPoints -= remain;
      logPoints(user, -cost, 'chat', model.name + ' 對話扣點');
    }
    user.successfulChats = (user.successfulChats || 0) + 1;
    { const r = ensureRewards(user); const today = taipeiDateKey();
      if (r.dailyChat.date !== today) r.dailyChat = { date: today, count: 0, claimed: false };
      r.dailyChat.count += 1; }
    conv.messages.push({ role: 'user', content: message, at: new Date().toISOString() });
    conv.messages.push({ role: 'assistant', content: reply, model: modelKey, at: new Date().toISOString() });
    conv.updatedAt = new Date().toISOString();
    saveDbNow();
    return sendJson(res, 200, { ok: true, reply, conversationId: conv.id, user: publicUser(user) });
  }

  /* ----- free-points rewards ----- */
  if (route === '/api/rewards' && req.method === 'GET') {
    const user = needUser(); if (!user) return;
    return sendJson(res, 200, { ok: true, rewards: rewardsState(user) });
  }
  if (route === '/api/rewards/checkin') {
    const user = needUser(); if (!user) return;
    const r = ensureRewards(user);
    const today = taipeiDateKey();
    if (r.lastCheckinDate === today) return sendJson(res, 400, { ok: false, error: '今天已經簽到過了，明天再來。' });
    r.checkinStreak = r.lastCheckinDate === shiftDateKey(today, -1) ? r.checkinStreak + 1 : 1;
    r.lastCheckinDate = today;
    const cfg = db.settings.rewards;
    let amount = cfg.checkin;
    let note = '每日簽到獎勵（連續第 ' + r.checkinStreak + ' 天）';
    if (r.checkinStreak % 7 === 0) { amount += cfg.checkinStreakBonus; note += '＋連續 7 天加碼'; }
    grantExtra(user, amount, 'checkin', note);
    saveDbNow();
    return sendJson(res, 200, { ok: true, amount, streak: r.checkinStreak, user: publicUser(user), rewards: rewardsState(user) });
  }
  if (route === '/api/rewards/claim-daily-chat') {
    const user = needUser(); if (!user) return;
    const r = ensureRewards(user);
    const today = taipeiDateKey();
    const cfg = db.settings.rewards;
    if (r.dailyChat.date !== today || r.dailyChat.count < cfg.dailyChatTarget) {
      return sendJson(res, 400, { ok: false, error: '今天還沒完成 ' + cfg.dailyChatTarget + ' 則 AI 對話。' });
    }
    if (r.dailyChat.claimed) return sendJson(res, 400, { ok: false, error: '今天的每日任務獎勵已經領過了。' });
    r.dailyChat.claimed = true;
    grantExtra(user, cfg.dailyChatReward, 'daily_task', '每日任務：完成 ' + cfg.dailyChatTarget + ' 則 AI 對話');
    saveDbNow();
    return sendJson(res, 200, { ok: true, amount: cfg.dailyChatReward, user: publicUser(user), rewards: rewardsState(user) });
  }
  if (route === '/api/rewards/claim-newcomer') {
    const user = needUser(); if (!user) return;
    const r = ensureRewards(user);
    const cfg = db.settings.rewards;
    const task = String(body.task || '');
    if (!['firstChat', 'profile', 'copyCode'].includes(task)) return sendJson(res, 400, { ok: false, error: '未知的任務。' });
    if (r.newcomer[task]) return sendJson(res, 400, { ok: false, error: '這個新手任務已經領過了。' });
    let amount, note;
    if (task === 'firstChat') {
      if (user.successfulChats < 1) return sendJson(res, 400, { ok: false, error: '先跟你的 AI 聊一次天，完成後就能領。' });
      amount = cfg.newcomerFirstChat; note = '新手任務：第一次 AI 對話';
    } else if (task === 'profile') {
      // optionally update nickname / AI name while confirming
      const nickname = body.nickname !== undefined ? String(body.nickname).trim() : user.nickname;
      const aiName = body.aiName !== undefined ? String(body.aiName).trim() : user.aiName;
      if (nickname.length < 1 || nickname.length > 30) return sendJson(res, 400, { ok: false, error: '暱稱需為 1–30 個字。' });
      if (aiName.length < 1 || aiName.length > 30) return sendJson(res, 400, { ok: false, error: 'AI 名稱需為 1–30 個字。' });
      if (db.users.some(u => u.id !== user.id && u.nickname.toLowerCase() === nickname.toLowerCase())) {
        return sendJson(res, 400, { ok: false, error: '這個暱稱已經有人用了，請換一個。' });
      }
      user.nickname = nickname; user.aiName = aiName;
      amount = cfg.newcomerProfile; note = '新手任務：確認暱稱與 AI 名稱';
    } else {
      amount = cfg.newcomerCopyCode; note = '新手任務：複製分享代碼';
    }
    r.newcomer[task] = true;
    grantExtra(user, amount, 'newcomer_task', note);
    saveDbNow();
    return sendJson(res, 200, { ok: true, amount, user: publicUser(user), rewards: rewardsState(user) });
  }

  /* ----- subscription ----- */
  if (route === '/api/subscribe/start-trial') {
    const user = needUser(); if (!user) return;
    checkExpiry(user);
    const tier = Number(body.tier);
    const billing = body.billing === 'yearly' ? 'yearly' : 'monthly';
    if (!Number.isInteger(tier) || tier < 1 || tier > 4) return sendJson(res, 400, { ok: false, error: '請選擇付費方案。' });
    if (user.trialUsed) return sendJson(res, 400, { ok: false, error: paymentConfigured() ? '免費試用每帳號只能使用一次，請改用付費訂閱。' : '免費試用每帳號只能使用一次。付款功能尚未開放，無法直接訂閱。' });
    if (user.subscription && user.subscription.status === 'trial') return sendJson(res, 400, { ok: false, error: '你已經在免費試用中。' });
    const now = new Date();
    const ends = new Date(now); ends.setMonth(ends.getMonth() + 1);
    const oldPlan = planOf(user.tier), newPlan = planOf(tier);
    user.tier = tier; user.tierSource = 'trial'; user.trialUsed = true;
    user.subscription = { status: 'trial', tier, billing, startedAt: now.toISOString(), endsAt: ends.toISOString(), autoRenew: true, amount: 0 };
    user.pendingExpiryPrompt = false;
    if (newPlan.monthlyPoints === null) user.monthlyPoints = null;
    else if (oldPlan.monthlyPoints !== null && newPlan.monthlyPoints > oldPlan.monthlyPoints) {
      const diff = newPlan.monthlyPoints - oldPlan.monthlyPoints;
      user.monthlyPoints = (user.monthlyPoints || 0) + diff;
      logPoints(user, diff, 'tier_upgrade', '升級' + TIERS[tier] + '補每月點數差額');
    }
    adminLog('subscription', user.nickname + ' 開始' + TIERS[tier] + '免費試用（' + (billing === 'yearly' ? '年繳' : '月繳') + '）');
    let checkout = null;
    if (paymentConfigured() && paymentCfg().provider === 'newebpay') {
      // Bind card now (no charge during trial); first charge after trial ends.
      checkout = createCheckout(user, tier, billing, true);
      user.subscription.orderNo = checkout.order.orderNo;
      user.subscription.provider = 'newebpay';
    } else if (paymentConfigured()) {
      user.subscription.bindAtTrialEnd = true; // ECPay charges first period immediately
    }
    saveDbNow();
    return sendJson(res, 200, { ok: true, user: publicUser(user), checkoutForm: checkout ? checkout.form : null,
      message: checkout ? '試用已開始，請完成綁卡（試用期間不扣款，試用結束後才開始扣款）。'
        : (paymentConfigured() ? '試用已開始。試用結束時會請你完成付款綁定，之後才扣款。' : '試用已開始。付款功能尚未開放，試用結束不會自動扣款。') });
  }

  if (route === '/api/subscribe/checkout') {
    const user = needUser(); if (!user) return;
    checkExpiry(user);
    const tier = Number(body.tier);
    const billing = body.billing === 'yearly' ? 'yearly' : 'monthly';
    if (!Number.isInteger(tier) || tier < 1 || tier > 4) return sendJson(res, 400, { ok: false, error: '請選擇付費方案。' });
    if (!paymentConfigured()) {
      user.pendingPaymentTier = tier;
      adminLog('subscription', user.nickname + ' 想訂閱' + TIERS[tier] + '，金流未設定，記錄待付款');
      saveDbNow();
      return sendJson(res, 200, { ok: true, pending: true, user: publicUser(user), message: '付款功能尚未開放，已記錄你的選擇，開放後即可完成付款。' });
    }
    const { order, form } = createCheckout(user, tier, billing, false);
    adminLog('payment', user.nickname + ' 建立' + TIERS[tier] + '訂閱訂單 ' + order.orderNo + '（' + order.provider + '，NT$' + order.amount + '）');
    saveDbNow();
    return sendJson(res, 200, { ok: true, checkoutForm: form, orderNo: order.orderNo });
  }
  if (route === '/api/subscribe/cancel-renewal' || route === '/api/subscribe/resume-renewal') {
    const user = needUser(); if (!user) return;
    if (!user.subscription) return sendJson(res, 400, { ok: false, error: '目前沒有訂閱。' });
    if (route.endsWith('cancel-renewal')) {
      const r = await cancelMandate(user);
      user.subscription.mandateCancel = r.ok ? 'done' : 'failed:' + r.note;
      adminLog('payment', user.nickname + ' 取消自動續訂，金流委託終止：' + (r.ok ? '成功' : '失敗（' + r.note + '，需人工確認）'));
    } else if (user.subscription.mandateCancel === 'done') {
      return sendJson(res, 400, { ok: false, error: '定期定額委託已終止，無法恢復，請重新訂閱綁卡。' });
    }
    user.subscription.autoRenew = route.endsWith('resume-renewal');
    adminLog('subscription', user.nickname + (user.subscription.autoRenew ? ' 恢復自動續訂' : ' 取消自動續訂（權益保留到 ' + user.subscription.endsAt + '）'));
    saveDbNow();
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === '/api/expiry/answer') {
    const user = needUser(); if (!user) return;
    if (body.wantMembership) {
      const tier = Number(body.tier);
      user.pendingPaymentTier = Number.isInteger(tier) ? tier : null;
      if (paymentConfigured() && Number.isInteger(tier) && tier >= 1) {
        const { order, form } = createCheckout(user, tier, body.billing === 'yearly' ? 'yearly' : 'monthly', false);
        user.pendingExpiryPrompt = false; saveDbNow();
        return sendJson(res, 200, { ok: true, user: publicUser(user), checkoutForm: form, message: '請完成付款，成功後會員立即開通。' });
      }
      adminLog('subscription', user.nickname + ' 效期到期後選擇繼續會員（方案：' + (TIERS[tier] || '未選') + '），待付款（付款功能尚未開放）');
    } else {
      adminLog('subscription', user.nickname + ' 效期到期後選擇不要會員，維持普通會員');
    }
    user.pendingExpiryPrompt = false;
    saveDbNow();
    return sendJson(res, 200, { ok: true, user: publicUser(user), message: body.wantMembership ? '已記錄你的選擇。付款功能尚未開放，開放後即可完成付款開通。' : '已維持普通會員，額外點數保留。' });
  }


  /* ----- payment callbacks (gateway server-to-server) ----- */
  if (route === '/api/payment/newebpay/notify') {
    const c = paymentCfg();
    if (body.TradeSha && body.TradeInfo) {
      if (pay.newebpayTradeSha(body.TradeInfo, c.newebpay.hashKey, c.newebpay.hashIv) !== String(body.TradeSha).toUpperCase()) {
        return sendJson(res, 400, { ok: false, error: 'BAD_SHA' });
      }
    }
    let data;
    try { data = pay.newebpayParseNotify(body.Period || body.TradeInfo, c.newebpay); }
    catch { return sendJson(res, 400, { ok: false, error: 'DECRYPT_FAILED' }); }
    const r = data.Result || {};
    const order = db.paymentOrders.find(o => o.orderNo === r.MerOrderNo && o.provider === 'newebpay');
    if (!order) return sendJson(res, 404, { ok: false, error: 'ORDER_NOT_FOUND' });
    const user = db.users.find(u => u.id === order.userId);
    if (r.PeriodNo) order.periodNo = r.PeriodNo;
    if (r.TradeNo) order.tradeNo = r.TradeNo;
    const amt = Number(r.Amt !== undefined ? r.Amt : order.amount);
    if (data.Status === 'SUCCESS') {
      if (order.trialBind && amt === 0) { order.status = 'trial_bind'; }
      else {
        if (amt !== order.amount) { adminLog('payment', '藍新通知金額不符 ' + order.orderNo + '：' + amt + ' vs ' + order.amount); saveDbNow(); return sendJson(res, 400, { ok: false, error: 'AMOUNT_MISMATCH' }); }
        const fresh = recordCharge(order, 'newebpay:' + (r.TradeNo || r.PeriodNo || '') + ':' + (r.AuthDate || r.CreateTime || order.charges.length), amt, true, data.Message);
        if (fresh && user) { order.status = 'active'; activatePaid(user, order); }
      }
      adminLog('payment', '藍新定期定額通知成功 ' + order.orderNo + ' NT$' + amt);
    } else {
      recordCharge(order, 'newebpay-fail:' + (r.TradeNo || '') + ':' + Date.now(), amt, false, data.Status + ' ' + (data.Message || ''));
      order.status = 'past_due';
      if (user && user.subscription) user.subscription.paymentStatus = 'failed';
      adminLog('payment', '藍新扣款失敗 ' + order.orderNo + '：' + data.Status + ' ' + (data.Message || ''));
    }
    saveDbNow();
    return sendJson(res, 200, { ok: true });
  }
  if (route === '/api/payment/ecpay/notify' || route === '/api/payment/ecpay/period-notify') {
    const c = paymentCfg();
    const reply = (code, msg) => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(code + '|' + msg); };
    if (!pay.ecpayVerifyMac(body, c.ecpay.hashKey, c.ecpay.hashIv)) return reply('0', 'CheckMacValue Error');
    const order = db.paymentOrders.find(o => o.orderNo.slice(0, 20) === body.MerchantTradeNo && o.provider === 'ecpay');
    if (!order) return reply('0', 'Order Not Found');
    const user = db.users.find(u => u.id === order.userId);
    if (body.TradeNo) order.tradeNo = body.TradeNo;
    const amt = Number(body.TradeAmt !== undefined ? body.TradeAmt : order.amount);
    if (String(body.RtnCode) === '1') {
      if (amt !== order.amount) { adminLog('payment', '綠界通知金額不符 ' + order.orderNo + '：' + amt + ' vs ' + order.amount); saveDbNow(); return reply('0', 'Amount Mismatch'); }
      const fresh = recordCharge(order, 'ecpay:' + (body.TradeNo || '') + ':' + (body.PaymentDate || body.TradeDate || order.charges.length), amt, true, body.RtnMsg || '');
      if (fresh && user) { order.status = 'active'; activatePaid(user, order); }
      adminLog('payment', '綠界定期定額通知成功 ' + order.orderNo + ' NT$' + amt);
    } else {
      recordCharge(order, 'ecpay-fail:' + (body.TradeNo || '') + ':' + Date.now(), amt, false, body.RtnCode + ' ' + (body.RtnMsg || ''));
      order.status = 'past_due';
      if (user && user.subscription) user.subscription.paymentStatus = 'failed';
      adminLog('payment', '綠界扣款失敗 ' + order.orderNo + '：' + body.RtnCode + ' ' + (body.RtnMsg || ''));
    }
    saveDbNow();
    return reply('1', 'OK');
  }

  /* ----- admin ----- */
  if (route === '/api/admin/status' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, activated: !!db.admin.passwordHash });
  }
  if (route === '/api/admin/activate') {
    if (db.admin.passwordHash) return sendJson(res, 400, { ok: false, error: '總管理員後台已經啟用過了，請直接登入。' });
    const account = String(body.account || '').trim().toLowerCase();
    const expectAccount = String(process.env.ADMIN_ACCOUNT || '').trim().toLowerCase();
    const expectCode = process.env.ADMIN_ACTIVATION_CODE || '';
    if (!expectAccount || !expectCode) return sendJson(res, 503, { ok: false, error: '站長需先在環境變數設定 ADMIN_ACCOUNT 與 ADMIN_ACTIVATION_CODE。' });
    if (account !== expectAccount || String(body.activationCode || '') !== expectCode) {
      return sendJson(res, 401, { ok: false, error: '總管理員帳號或啟用碼不正確。' });
    }
    const password = String(body.password || '');
    if (password.length < 8) return sendJson(res, 400, { ok: false, error: '總管理員密碼至少 8 個字。' });
    db.admin.passwordHash = hashPassword(password);
    adminLog('admin', '總管理員後台首次啟用');
    saveDbNow();
    return sendJson(res, 200, { ok: true, token: signToken({ kind: 'admin' }, 12 * 3600 * 1000) });
  }
  if (route === '/api/admin/login') {
    if (rateLimited(ip, 'admin-login', 10, 10 * 60 * 1000)) return sendJson(res, 429, { ok: false, error: '嘗試次數太多，請稍後再試。' });
    const account = String(body.account || '').trim().toLowerCase();
    const expectAccount = String(process.env.ADMIN_ACCOUNT || '').trim().toLowerCase();
    if (!db.admin.passwordHash) return sendJson(res, 400, { ok: false, error: '總管理員後台尚未啟用，請先完成首次啟用。' });
    if (account !== expectAccount || !verifyPassword(String(body.password || ''), db.admin.passwordHash)) {
      return sendJson(res, 401, { ok: false, error: '總管理員帳號或密碼不正確。' });
    }
    return sendJson(res, 200, { ok: true, token: signToken({ kind: 'admin' }, 12 * 3600 * 1000), account: expectAccount });
  }
  if (route === '/api/admin/overview' && req.method === 'GET') {
    if (!needAdmin()) return;
    db.users.forEach(u => { refillMonthly(u); checkExpiry(u); });
    const tierCounts = [0, 0, 0, 0, 0];
    db.users.forEach(u => tierCounts[u.tier]++);
    return sendJson(res, 200, {
      ok: true, userCount: db.users.length, tierCounts,
      conversationCount: db.conversations.length,
      officialCodeUsed: db.settings.officialCodeUsed,
      emailConfigured: emailConfigured(), aiConfigured: aiConfigured(),
      recentUsers: db.users.slice(-10).reverse().map(u => ({ nickname: u.nickname, email: u.email, tierName: TIERS[u.tier], createdAt: u.createdAt })),
    });
  }
  if (route === '/api/admin/users' && req.method === 'GET') {
    if (!needAdmin()) return;
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const list = db.users
      .filter(u => !q || u.nickname.toLowerCase().includes(q) || u.email.includes(q))
      .map(u => ({ ...publicUser(u), shareCode: u.shareCode }));
    return sendJson(res, 200, { ok: true, users: list });
  }
  if (route === '/api/admin/users/adjust-tier') {
    if (!needAdmin()) return;
    const user = db.users.find(u => u.id === body.userId);
    if (!user) return sendJson(res, 404, { ok: false, error: '找不到這個帳號。' });
    checkExpiry(user);
    const newTier = Number(body.newTier);
    if (!Number.isInteger(newTier) || newTier < 0 || newTier > 4) return sendJson(res, 400, { ok: false, error: '請選擇等級。' });
    const isPaidOrTrial = user.tierSource === 'paid' || user.tierSource === 'trial' || (user.subscription && user.subscription.status === 'trial');
    if (isPaidOrTrial && newTier <= user.tier) {
      return sendJson(res, 400, { ok: false, error: '付費／試用中的會員只能往更高的等級調，不能平調或往下調。' });
    }
    const oldTier = user.tier;
    if (isPaidOrTrial && newTier > oldTier) {
      const refund = user.tierSource === 'trial' ? 0 : (planOf(oldTier).price || 0);
      let refundNote = refund === 0 ? '（試用中，無需退款）' : '（待人工退款）';
      if (refund > 0 && paymentConfigured()) {
        const rr = await refundLastCharge(user, refund);
        refundNote = rr.ok ? '（已呼叫金流退款）' : '（金流退款未完成：' + rr.note + '，待人工退款）';
      }
      adminLog('refund', user.nickname + ' 由管理員從' + TIERS[oldTier] + '調升至' + TIERS[newTier] + '，原付費退還 NT$' + refund + refundNote);
    }
    const oldPlan = planOf(oldTier), newPlan = planOf(newTier);
    user.tier = newTier;
    user.tierSource = newTier === 0 ? 'free' : 'admin';
    user.subscription = null;
    if (body.permanent) user.adminTerm = { permanent: true, expiresAt: null };
    else if (body.expiresAt) user.adminTerm = { permanent: false, expiresAt: new Date(body.expiresAt).toISOString() };
    else user.adminTerm = newTier === 0 ? null : { permanent: true, expiresAt: null };
    user.pendingExpiryPrompt = false;
    if (newPlan.monthlyPoints === null) user.monthlyPoints = null;
    else if (oldPlan.monthlyPoints !== null && newPlan.monthlyPoints > oldPlan.monthlyPoints) {
      const diff = newPlan.monthlyPoints - oldPlan.monthlyPoints;
      user.monthlyPoints = (user.monthlyPoints || 0) + diff;
      logPoints(user, diff, 'tier_upgrade', '管理員調升' + TIERS[newTier] + '補每月點數差額');
    } else if (user.monthlyPoints === null) user.monthlyPoints = newPlan.monthlyPoints;
    adminLog('tier_adjust', user.nickname + '：' + TIERS[oldTier] + ' → ' + TIERS[newTier] + '（' + (user.adminTerm ? (user.adminTerm.permanent ? '永久' : '到 ' + user.adminTerm.expiresAt) : '無效期') + '）');
    saveDbNow();
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === '/api/admin/users/reset-trial') {
    if (!needAdmin()) return;
    const user = db.users.find(u => u.id === body.userId);
    if (!user) return sendJson(res, 404, { ok: false, error: '找不到這個帳號。' });
    user.trialUsed = false;
    adminLog('admin', '重置 ' + user.nickname + ' 的免費試用資格');
    saveDbNow();
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === '/api/admin/users/delete') {
    if (!needAdmin()) return;
    const user = db.users.find(u => u.id === body.userId);
    if (!user) return sendJson(res, 404, { ok: false, error: '找不到這個帳號。' });
    db.users = db.users.filter(u => u.id !== user.id);
    db.conversations = db.conversations.filter(c => c.userId !== user.id);
    db.pointTransactions = db.pointTransactions.filter(t => t.userId !== user.id);
    adminLog('admin', '刪除帳號 ' + user.nickname + '（' + user.email + '）');
    saveDbNow();
    return sendJson(res, 200, { ok: true });
  }
  if (route === '/api/admin/settings' && req.method === 'GET') {
    if (!needAdmin()) return;
    return sendJson(res, 200, { ok: true, settings: redactedSettings(), emailConfigured: emailConfigured(), aiConfigured: aiConfigured() });
  }
  if (route === '/api/admin/settings/update') {
    if (!needAdmin()) return;
    const s = body.settings || {};
    if (Array.isArray(s.plans) && s.plans.length === 5) {
      s.plans.forEach((p, i) => {
        if (Number.isFinite(Number(p.price)) && Number(p.price) >= 0) db.settings.plans[i].price = Number(p.price);
        if (p.monthlyPoints === null || p.monthlyPoints === '') db.settings.plans[i].monthlyPoints = i === 4 ? null : db.settings.plans[i].monthlyPoints;
        else if (Number.isFinite(Number(p.monthlyPoints)) && Number(p.monthlyPoints) >= 0) db.settings.plans[i].monthlyPoints = Number(p.monthlyPoints);
      });
    }
    if (s.modelCosts) for (const k of Object.keys(MODELS)) {
      if (Number.isFinite(Number(s.modelCosts[k])) && Number(s.modelCosts[k]) >= 0) db.settings.modelCosts[k] = Number(s.modelCosts[k]);
    }
    if (Number.isFinite(Number(s.referralReward))) db.settings.referralReward = Number(s.referralReward);
    if (Number.isFinite(Number(s.referralCap))) db.settings.referralCap = Number(s.referralCap);
    if (typeof s.officialCode === 'string' && s.officialCode.trim()) db.settings.officialCode = s.officialCode.trim().toUpperCase();
    if (Number.isFinite(Number(s.officialCodeLimit))) db.settings.officialCodeLimit = Number(s.officialCodeLimit);
    if (s.rewards) for (const k of Object.keys(defaultSettings().rewards)) {
      const v = Number(s.rewards[k]);
      if (Number.isFinite(v) && v >= 0) db.settings.rewards[k] = Math.floor(v);
    }
    if (db.settings.rewards.dailyChatTarget < 1) db.settings.rewards.dailyChatTarget = 1;
    adminLog('pricing', '更新定價／點數／邀請設定');
    saveDbNow();
    return sendJson(res, 200, { ok: true, settings: redactedSettings() });
  }
  if (route === '/api/admin/email' && req.method === 'GET') {
    if (!needAdmin()) return;
    return sendJson(res, 200, { ok: true, ...emailAdminView() });
  }
  if (route === '/api/admin/email/update') {
    if (!needAdmin()) return;
    const e = db.settings.email;
    if (Array.isArray(body.order)) e.order = body.order.filter(c => ['brevo', 'mailjet', 'gmail', 'gas'].includes(c));
    if (body.brevo) {
      if (typeof body.brevo.enabled === 'boolean') e.brevo.enabled = body.brevo.enabled;
      if (typeof body.brevo.senderEmail === 'string') e.brevo.senderEmail = body.brevo.senderEmail.trim().toLowerCase();
      if (typeof body.brevo.senderName === 'string') e.brevo.senderName = body.brevo.senderName.trim() || 'PIPI AI';
      if (body.brevo.apiKey) e.brevo.apiKey = String(body.brevo.apiKey).trim();
    }
    if (body.mailjet) {
      if (typeof body.mailjet.enabled === 'boolean') e.mailjet.enabled = body.mailjet.enabled;
      if (typeof body.mailjet.senderEmail === 'string') e.mailjet.senderEmail = body.mailjet.senderEmail.trim().toLowerCase();
      if (typeof body.mailjet.senderName === 'string') e.mailjet.senderName = body.mailjet.senderName.trim() || 'PIPI AI';
      if (body.mailjet.apiKey) e.mailjet.apiKey = String(body.mailjet.apiKey).trim();
      if (body.mailjet.secretKey) e.mailjet.secretKey = String(body.mailjet.secretKey).trim();
    }
    if (body.gmail) {
      if (typeof body.gmail.enabled === 'boolean') e.gmail.enabled = body.gmail.enabled;
      if (typeof body.gmail.user === 'string') e.gmail.user = body.gmail.user.trim().toLowerCase();
      if (typeof body.gmail.senderName === 'string') e.gmail.senderName = body.gmail.senderName.trim() || 'PIPI AI';
      if ([465, 587].includes(Number(body.gmail.port))) e.gmail.port = Number(body.gmail.port);
      if (body.gmail.appPassword) e.gmail.appPassword = String(body.gmail.appPassword).replace(/\s/g, '');
    }
    if (body.gas) {
      if (typeof body.gas.enabled === 'boolean') e.gas.enabled = body.gas.enabled;
      if (typeof body.gas.webhookUrl === 'string') e.gas.webhookUrl = body.gas.webhookUrl.trim();
      if (body.gas.sharedSecret) e.gas.sharedSecret = String(body.gas.sharedSecret).trim();
    }
    adminLog('admin', '更新寄信設定（順序 ' + mailer.order(emailCfg()).join('>') + '）');
    saveDbNow();
    return sendJson(res, 200, { ok: true, ...emailAdminView() });
  }
  if (route === '/api/admin/email/test') {
    if (!needAdmin()) return;
    const to = String(body.to || '').trim().toLowerCase();
    if (!EMAIL_RE.test(to)) return sendJson(res, 400, { ok: false, error: '請輸入正確的 email。' });
    const channel = ['brevo', 'mailjet', 'gmail', 'gas'].includes(body.channel) ? body.channel : undefined;
    if (!emailConfigured()) return sendJson(res, 503, { ok: false, error: '寄信尚未設定：請先設定 Brevo、Mailjet、Gmail SMTP 或 Google Apps Script 任一通道。' });
    if (channel && !mailer.configured(emailCfg(), channel)) return sendJson(res, 503, { ok: false, error: mailer.NAMES[channel] + ' 通道尚未設定或已停用。' });
    const sent = await sendEmail(to, 'PIPI AI 寄信測試', '這是 PIPI AI 的測試信，收到代表寄信設定成功，註冊與驗證碼登入可以開放了。', channel ? { channel } : undefined);
    adminLog('admin', '寄送測試信到 ' + to + '：' + (sent.ok ? '成功（' + mailer.NAMES[sent.channel] + '）' : '失敗'));
    saveDb();
    return sendJson(res, sent.ok ? 200 : 502, sent.ok
      ? { ok: true, channel: sent.channel, channelName: mailer.NAMES[sent.channel], channels: mailer.usageView(emailCfg(), emailUsageToday()) }
      : { ok: false, error: '測試信寄送失敗，請檢查該通道的金鑰／授權／額度，或換一個通道測試。' });
  }

  if (route === '/api/admin/payment' && req.method === 'GET') {
    if (!needAdmin()) return;
    const c = paymentCfg();
    const mask = g => ({ merchantId: g.merchantId, hasHashKey: !!g.hashKey, hasHashIv: !!g.hashIv });
    return sendJson(res, 200, { ok: true, provider: c.provider, env: c.env, publicBaseUrl: c.publicBaseUrl,
      configured: paymentConfigured(), newebpay: mask(c.newebpay), ecpay: mask(c.ecpay),
      recentOrders: db.paymentOrders.slice(0, 20).map(o => ({ orderNo: o.orderNo, nickname: o.nickname, provider: o.provider, amount: o.amount, status: o.status, createdAt: o.createdAt })) });
  }
  if (route === '/api/admin/payment/update') {
    if (!needAdmin()) return;
    const p = db.settings.payment;
    if (['none', 'newebpay', 'ecpay'].includes(body.provider)) p.provider = body.provider;
    if (['test', 'production'].includes(body.env)) p.env = body.env;
    if (typeof body.publicBaseUrl === 'string') p.publicBaseUrl = body.publicBaseUrl.trim().replace(/\/$/, '');
    for (const g of ['newebpay', 'ecpay']) {
      if (!body[g]) continue;
      if (typeof body[g].merchantId === 'string') p[g].merchantId = body[g].merchantId.trim();
      if (body[g].hashKey) p[g].hashKey = String(body[g].hashKey).trim();
      if (body[g].hashIv) p[g].hashIv = String(body[g].hashIv).trim();
    }
    adminLog('payment', '更新金流設定：' + p.provider + '（' + p.env + '）');
    saveDbNow();
    return sendJson(res, 200, { ok: true, configured: paymentConfigured() });
  }
  if (route === '/api/admin/logs' && req.method === 'GET') {
    if (!needAdmin()) return;
    return sendJson(res, 200, {
      ok: true,
      adminLogs: db.adminLogs.slice(0, 200),
      pointTransactions: db.pointTransactions.slice(0, 200),
      referrals: db.referrals.slice(0, 200),
    });
  }
  if (route === '/api/admin/change-password') {
    if (!needAdmin()) return;
    if (!verifyPassword(String(body.currentPassword || ''), db.admin.passwordHash)) {
      return sendJson(res, 401, { ok: false, error: '目前密碼不正確。' });
    }
    const next = String(body.newPassword || '');
    if (next.length < 8) return sendJson(res, 400, { ok: false, error: '新密碼至少 8 個字。' });
    db.admin.passwordHash = hashPassword(next);
    db.sessionSecret = crypto.randomBytes(32).toString('hex'); // invalidate other sessions
    adminLog('admin', '更改總管理員密碼');
    saveDbNow();
    return sendJson(res, 200, { ok: true, token: signToken({ kind: 'admin' }, 12 * 3600 * 1000) });
  }

  return sendJson(res, 404, { ok: false, error: '找不到這個功能。' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let filePath = url.pathname === '/' ? '/index.html' : url.pathname;
  filePath = path.normalize(path.join(PUBLIC_DIR, filePath));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

loadDb();
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch(() => sendJson(res, 500, { ok: false, error: '伺服器發生錯誤，請稍後再試。' }));
  } else serveStatic(req, res, url);
});
server.listen(PORT, () => console.log('PIPI AI running at http://localhost:' + PORT));
