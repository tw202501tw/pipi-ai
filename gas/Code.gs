/**
 * PIPI AI 寄信程式（Google Apps Script）
 *
 * 部署步驟：
 * 1. 到 https://script.google.com 新增專案，把這整份程式碼貼上（刪掉原本的內容）。
 * 2. 左邊齒輪「專案設定」→「指令碼屬性」→ 新增屬性：
 *    名稱 PIPI_EMAIL_SECRET，值填一組長隨機密鑰（要跟伺服器環境變數 GAS_SHARED_SECRET 一模一樣）。
 * 3. 右上角「部署」→「新增部署作業」→ 齒輪選「網頁應用程式」：
 *    執行身分選「我」，誰可以存取選「任何人」，按「部署」並完成授權。
 * 4. 複製結尾是 /exec 的網址，設為伺服器環境變數 GAS_WEBHOOK_URL。
 *
 * 注意：一般 Gmail 帳號每天最多寄給 100 位收件者（Google Apps Script 配額）。
 * 寄件人會顯示你的 Gmail，顯示名稱是 PIPI AI。
 */
function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('PIPI_EMAIL_SECRET');
    if (!secret || data.secret !== secret) {
      return jsonOut({ ok: false, error: 'UNAUTHORIZED' });
    }
    var to = String(data.to || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      return jsonOut({ ok: false, error: 'BAD_EMAIL' });
    }
    if (MailApp.getRemainingDailyQuota() <= 0) {
      return jsonOut({ ok: false, error: 'QUOTA_EXCEEDED', remainingQuota: 0 });
    }
    MailApp.sendEmail({
      to: to,
      subject: String(data.subject || 'PIPI AI'),
      body: String(data.body || ''),
      name: 'PIPI AI'
    });
    return jsonOut({ ok: true, remainingQuota: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return jsonOut({ ok: false, error: 'SEND_FAILED' });
  }
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
