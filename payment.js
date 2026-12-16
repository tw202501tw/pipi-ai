'use strict';
/*
 * PIPI AI payment gateways: NewebPay (藍新) + ECPay (綠界), recurring billing.
 * Specs per official manuals:
 * - NewebPay 信用卡定期定額技術串接手冊 (NPA-B05 create, NPA-B051 alter status):
 *   AES-256-CBC, HashKey 32 chars / HashIV 16 chars, custom padding to 32-byte blocks,
 *   form fields MerchantID_ + PostData_; notify body field `Period` (AES hex).
 *   Credit-card refund: POST /API/CreditCard/Close, CloseType=2.
 * - ECPay 全方位金流 API: AioCheckOut/V5 period params, CreditCardPeriodAction Cancel,
 *   CreditDetail/DoAction refund (Action=R), CheckMacValue SHA256 (EncryptType=1).
 * No secrets in this file; credentials are passed in from server settings/env.
 */
const crypto = require('crypto');

/* ---------------- NewebPay ---------------- */
function phpQuery(obj) {
  return Object.entries(obj)
    .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v)).replace(/%20/g, '+'))
    .join('&');
}
function newebpayPad(buf) {
  const block = 32;
  const pad = block - (buf.length % block);
  return Buffer.concat([buf, Buffer.alloc(pad, pad)]);
}
function newebpayEncrypt(plain, hashKey, hashIV) {
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(hashKey), Buffer.from(hashIV));
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(newebpayPad(Buffer.from(plain, 'utf8'))), cipher.final()]).toString('hex');
}
function newebpayDecrypt(hex, hashKey, hashIV) {
  const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(hashKey), Buffer.from(hashIV));
  decipher.setAutoPadding(false);
  const out = Buffer.concat([decipher.update(Buffer.from(String(hex).trim(), 'hex')), decipher.final()]);
  const pad = out[out.length - 1];
  if (pad < 1 || pad > 32 || pad > out.length) throw new Error('BAD_PADDING');
  for (let i = out.length - pad; i < out.length; i++) if (out[i] !== pad) throw new Error('BAD_PADDING');
  return out.subarray(0, out.length - pad).toString('utf8');
}
function newebpayTradeSha(tradeInfo, hashKey, hashIV) {
  return crypto.createHash('sha256')
    .update('HashKey=' + hashKey + '&' + tradeInfo + '&HashIV=' + hashIV)
    .digest('hex').toUpperCase();
}
function newebpayBase(env) { return env === 'production' ? 'https://core.newebpay.com' : 'https://ccore.newebpay.com'; }

/* Create recurring mandate form (browser POST). startType: 1=NT$10 auth, 2=full amount now, 3=no auth check. */
function newebpayPeriodForm(cfg, env, o) {
  const data = {
    RespondType: 'JSON', TimeStamp: Math.floor(Date.now() / 1000), Version: '1.5', LangType: 'zh-Tw',
    MerOrderNo: o.orderNo, ProdDesc: o.desc, PeriodAmt: o.amount,
    PeriodType: o.billing === 'yearly' ? 'Y' : 'M',
    PeriodPoint: o.billing === 'yearly' ? o.periodPointYearly : o.periodPointMonthly,
    PeriodStartType: o.startType, PeriodTimes: o.billing === 'yearly' ? 9 : 99,
    PayerEmail: o.email, PaymentInfo: 'Y', OrderInfo: 'N', EmailModify: 0,
    NotifyURL: o.notifyUrl, ReturnURL: o.returnUrl, BackURL: o.returnUrl,
  };
  return {
    url: newebpayBase(env) + '/MPG/period',
    fields: { MerchantID_: cfg.merchantId, PostData_: newebpayEncrypt(phpQuery(data), cfg.hashKey, cfg.hashIv) },
  };
}
function newebpayParseNotify(periodHex, cfg) {
  const plain = newebpayDecrypt(periodHex, cfg.hashKey, cfg.hashIv);
  return JSON.parse(plain); // { Status, Message, Result: { MerchantID, MerOrderNo, PeriodNo, TradeNo, Amt, ... } }
}
async function newebpayPost(cfg, env, pathName, data) {
  const res = await fetch(newebpayBase(env) + pathName, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      MerchantID_: cfg.merchantId,
      PostData_: newebpayEncrypt(phpQuery(data), cfg.hashKey, cfg.hashIv),
    }).toString(),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* may be encrypted string */ }
  if (parsed && typeof parsed === 'object') return parsed;
  // Some endpoints reply with an AES-encrypted JSON string.
  try { return JSON.parse(newebpayDecrypt(text, cfg.hashKey, cfg.hashIv)); } catch { return { Status: 'ERROR', Message: text.slice(0, 200) }; }
}
function newebpayAlterStatus(cfg, env, orderNo, periodNo, alterType) {
  return newebpayPost(cfg, env, '/MPG/period/AlterStatus', {
    RespondType: 'JSON', Version: '1.0', MerOrderNo: orderNo, PeriodNo: periodNo,
    AlterType: alterType, TimeStamp: Math.floor(Date.now() / 1000),
  });
}
function newebpayRefund(cfg, env, orderNo, amount) {
  return newebpayPost(cfg, env, '/API/CreditCard/Close', {
    RespondType: 'JSON', Version: '1.1', Amt: amount, MerchantOrderNo: orderNo,
    TimeStamp: Math.floor(Date.now() / 1000), IndexType: 1, CloseType: 2,
  });
}

/* ---------------- ECPay ---------------- */
function ecpayUrlEncodeDotNet(s) {
  // .NET UrlEncode flavour required by ECPay checksum appendix.
  return encodeURIComponent(s)
    .replace(/%20/g, '+')
    .replace(/%2D/gi, '-').replace(/%5F/gi, '_').replace(/%2E/gi, '.')
    .replace(/%21/gi, '!').replace(/%2A/gi, '*').replace(/%28/gi, '(').replace(/%29/gi, ')');
}
function ecpayCheckMac(params, hashKey, hashIV) {
  const sorted = Object.keys(params)
    .filter(k => k !== 'CheckMacValue' && params[k] !== undefined && params[k] !== null)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .map(k => k + '=' + params[k]).join('&');
  const raw = 'HashKey=' + hashKey + '&' + sorted + '&HashIV=' + hashIV;
  const encoded = ecpayUrlEncodeDotNet(raw).toLowerCase();
  return crypto.createHash('sha256').update(encoded).digest('hex').toUpperCase();
}
function ecpayVerifyMac(params, hashKey, hashIV) {
  if (!params || !params.CheckMacValue) return false;
  const expect = ecpayCheckMac(params, hashKey, hashIV);
  const a = Buffer.from(String(params.CheckMacValue).toUpperCase());
  const b = Buffer.from(expect);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function ecpayBase(env) { return env === 'production' ? 'https://payment.ecpay.com.tw' : 'https://payment-stage.ecpay.com.tw'; }
function taipeiDateTime(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d).reduce((acc, x) => (acc[x.type] = x.value, acc), {});
  return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
/* Create recurring order form (browser POST). First authorization happens immediately at ECPay. */
function ecpayPeriodForm(cfg, env, o) {
  const params = {
    MerchantID: cfg.merchantId,
    MerchantTradeNo: o.orderNo.slice(0, 20),
    MerchantTradeDate: taipeiDateTime(),
    PaymentType: 'aio',
    TotalAmount: o.amount,
    TradeDesc: o.desc,
    ItemName: o.desc,
    ReturnURL: o.notifyUrl,
    PeriodReturnURL: o.periodNotifyUrl || o.notifyUrl,
    OrderResultURL: o.returnUrl,
    ClientBackURL: o.returnUrl,
    ChoosePayment: 'Credit',
    PeriodAmount: o.amount,
    PeriodType: o.billing === 'yearly' ? 'Y' : 'M',
    Frequency: 1,
    ExecTimes: o.billing === 'yearly' ? 9 : 99,
    EncryptType: 1,
  };
  params.CheckMacValue = ecpayCheckMac(params, cfg.hashKey, cfg.hashIv);
  return { url: ecpayBase(env) + '/Cashier/AioCheckOut/V5', fields: params };
}
async function ecpayPost(cfg, env, pathName, params) {
  const body = { ...params, CheckMacValue: ecpayCheckMac(params, cfg.hashKey, cfg.hashIv) };
  const res = await fetch(ecpayBase(env) + pathName, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString(),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  const out = {};
  for (const [k, v] of new URLSearchParams(text)) out[k] = v;
  if (!Object.keys(out).length) { try { return JSON.parse(text); } catch { return { RtnCode: '0', RtnMsg: text.slice(0, 200) }; } }
  return out;
}
function ecpayCancelPeriod(cfg, env, orderNo) {
  return ecpayPost(cfg, env, '/Cashier/CreditCardPeriodAction', {
    MerchantID: cfg.merchantId, MerchantTradeNo: orderNo.slice(0, 20),
    Action: 'Cancel', TimeStamp: Math.floor(Date.now() / 1000),
  });
}
function ecpayRefund(cfg, env, orderNo, tradeNo, amount) {
  return ecpayPost(cfg, env, '/CreditDetail/DoAction', {
    MerchantID: cfg.merchantId, MerchantTradeNo: orderNo.slice(0, 20),
    TradeNo: tradeNo, Action: 'R', TotalAmount: amount,
  });
}

module.exports = {
  phpQuery, newebpayEncrypt, newebpayDecrypt, newebpayTradeSha, newebpayPeriodForm,
  newebpayParseNotify, newebpayAlterStatus, newebpayRefund,
  ecpayCheckMac, ecpayVerifyMac, ecpayPeriodForm, ecpayCancelPeriod, ecpayRefund,
};
