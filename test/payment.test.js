'use strict';
const test = require('node:test');
const assert = require('node:assert');
const pay = require('../payment');

const NP = { merchantId: 'MS123456789', hashKey: '12345678901234567890123456789012', hashIv: '1234567890123456' };
const EC = { merchantId: '2000132', hashKey: 'ejCk326UnaZWKisg', hashIv: 'q9jcZX8Ib9LM8wYk' };

test('NewebPay AES known-answer (official manual vector)', () => {
  // Manual example: key=1234...32, iv=1234...16, plain=abcdefghijklmnop
  const hex = pay.newebpayEncrypt('abcdefghijklmnop', NP.hashKey, NP.hashIv);
  assert.strictEqual(hex, 'b91d3ece42c203729b38ae004e96efb9b64c41eeb074cad7ebafa3973181d233');
  assert.strictEqual(pay.newebpayDecrypt(hex, NP.hashKey, NP.hashIv), 'abcdefghijklmnop');
});

test('NewebPay period form + notify round-trip', () => {
  const form = pay.newebpayPeriodForm(NP, 'test', {
    orderNo: 'PIPITEST001', desc: 'PIPI AI 一般會員月繳', amount: 50, billing: 'monthly',
    email: 'a@example.com', startType: 3, periodPointMonthly: '16', periodPointYearly: '0116',
    notifyUrl: 'https://example.com/api/payment/newebpay/notify', returnUrl: 'https://example.com/',
  });
  assert.strictEqual(form.url, 'https://ccore.newebpay.com/MPG/period');
  const plain = pay.newebpayDecrypt(form.fields.PostData_, NP.hashKey, NP.hashIv);
  assert.match(plain, /PeriodStartType=3/);
  assert.match(plain, /PeriodAmt=50/);
  const notify = pay.newebpayEncrypt(JSON.stringify({
    Status: 'SUCCESS', Message: 'ok',
    Result: { MerOrderNo: 'PIPITEST001', PeriodNo: 'P123', TradeNo: 'T123', Amt: 50 },
  }), NP.hashKey, NP.hashIv);
  const data = pay.newebpayParseNotify(notify, NP);
  assert.strictEqual(data.Result.Amt, 50);
  assert.throws(() => pay.newebpayParseNotify(notify, { ...NP, hashKey: 'x'.repeat(32) }));
});

test('NewebPay TradeSha format', () => {
  const sha = pay.newebpayTradeSha('abc123', NP.hashKey, NP.hashIv);
  assert.match(sha, /^[0-9A-F]{64}$/);
  assert.notStrictEqual(sha, pay.newebpayTradeSha('abc124', NP.hashKey, NP.hashIv));
});

test('ECPay CheckMacValue verify + tamper reject', () => {
  const params = {
    MerchantID: EC.merchantId, MerchantTradeNo: 'PIPITEST001', RtnCode: '1',
    TradeAmt: '50', TradeNo: '2601010001', PaymentDate: '2026/01/01 10:00:00',
  };
  params.CheckMacValue = pay.ecpayCheckMac(params, EC.hashKey, EC.hashIv);
  assert.strictEqual(pay.ecpayVerifyMac(params, EC.hashKey, EC.hashIv), true);
  assert.strictEqual(pay.ecpayVerifyMac({ ...params, TradeAmt: '1' }, EC.hashKey, EC.hashIv), false);
  assert.strictEqual(pay.ecpayVerifyMac({ ...params, CheckMacValue: 'DEADBEEF' }, EC.hashKey, EC.hashIv), false);
});

test('ECPay period form fields', () => {
  const form = pay.ecpayPeriodForm(EC, 'test', {
    orderNo: 'PIPITEST002', desc: 'PIPI AI 低階會員年繳', amount: 1248, billing: 'yearly',
    notifyUrl: 'https://example.com/api/payment/ecpay/notify',
    periodNotifyUrl: 'https://example.com/api/payment/ecpay/period-notify',
    returnUrl: 'https://example.com/',
  });
  assert.strictEqual(form.url, 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5');
  assert.strictEqual(form.fields.PeriodType, 'Y');
  assert.strictEqual(form.fields.PeriodAmount, 1248);
  assert.strictEqual(form.fields.EncryptType, 1);
  assert.strictEqual(pay.ecpayVerifyMac(form.fields, EC.hashKey, EC.hashIv), true);
});
