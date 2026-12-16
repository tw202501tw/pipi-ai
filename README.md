# PIPI AI

可獨立部署的 AI 助理服務完整版原始碼。Node.js 18+、零外部依賴（只用內建模組），繁體中文介面。

## 功能

- **註冊**：email → 寄驗證碼到信箱 → 輸入驗證碼（10 分鐘有效、錯誤上限 5 次、重寄冷卻 60 秒）→ 問「是否有邀請碼？」必須按是/否 → 唯一暱稱 + AI 名稱 → 設定密碼（scrypt 雜湊儲存）。驗證碼永遠不會顯示在畫面上。
- **登入**：密碼登入與驗證碼登入（寄信未設定時驗證碼登入停用）。
- **AI 聊天**：真的呼叫 OpenAI 相容 API，多輪上下文、對話保存/切換/開新對話，AI 用你取的名字自稱、稱呼你的暱稱。未設定 `AI_API_KEY` 時誠實顯示未設定，不假裝回答。
- **模型與點數**：PIPI-Lite（全階，10 點）、PIPI-Coder（全階，30 點）、PIPI-Pro（低階以上，100 點）、PIPI-Ultra（中階/高階，300 點）。每月點數：普通 10,000／一般 30,000／低階 100,000／中階 500,000／高階無限制，每月 1 日（Asia/Taipei）補滿不累積，先扣每月點數再扣額外點數，AI 回答失敗不扣點，點數明細可查。
- **邀請賺點數**：每帳號有分享代碼，註冊填代碼雙方各得 100,000 額外點數，分享者最多算 30 人（超過只有被邀請者得點）；官方代碼 `PIPI-OFFICIAL` 預設 100 次。防自邀、重複領取。
- **免費賺點數**（不用花錢，獎勵都是不會消失的額外點數，全部伺服器驗證、防重複領、寫入點數明細）：
  - 每日簽到（Asia/Taipei）：+500 點，連續第 7 天（每 7 天）再加碼 +2,000 點；同一天只能簽一次，畫面顯示連續天數，斷一天重新計算。
  - 每日任務：當天完成 3 則成功 AI 對話可領 +300 點，每天一次，進度由伺服器計算。
  - 新手任務（每項一次）：第一次 AI 對話 +1,000 點；確認暱稱/AI 名稱資料 +500 點；複製分享代碼 +500 點。
  - 以上獎勵點數（與每日任務則數）可在總管理員後台「定價管理」調整，立即生效。
- **會員方案**：五級（普通 NT$0／一般 50／低階 130／中階 600／高階 3,000），月繳/年繳（年繳 = 月費 × 12 × 0.8）。付費等級首月免費（每帳號一次試用）、隨時取消自動續訂（包括剛訂高階馬上取消，權益保留到免費月結束、不扣款、可恢復）。試用/效期到期會詢問是否還要會員：要就選方案（付款尚未接通，只記錄待付款，不假裝扣款）；不要就降回普通會員，額外點數保留。
- **總管理員後台**（頁面最下方入口）：帳號 + 密碼登入，密碼首次啟用時由站長設定、只存雜湊。總覽、會員管理（搜尋、調階、重置試用、刪除帳號）、定價管理、寄信設定、紀錄查詢、帳號設定（改密碼）。調階規則：付費/試用中的會員只能往上調、不可平調或下調，往上調產生原付費退還紀錄（試用中為 NT$0 紀錄）；效期可設日期或永久，永久可再調走。
- AI 訓練 AI 只在線下進行，網站沒有這個分頁。

## 安裝與啟動（本機）

需要 Node.js 18 以上，不用 `npm install`（零依賴）。

```bash
cp .env.example .env   # 填入你的設定（見下方環境變數）
# 用環境變數啟動（.env 不會被自動讀取，請用平台設定或 export）
export $(grep -v '^#' .env | xargs)
npm start
```

打開 http://localhost:3000 即可。

## 環境變數

| 變數 | 說明 |
| --- | --- |
| `PORT` | 伺服器連接埠（預設 3000） |
| `ADMIN_ACCOUNT` | 總管理員帳號（email 格式，站長自設） |
| `ADMIN_ACTIVATION_CODE` | 首次啟用後台的一次性啟用碼（站長自設長隨機字串，啟用後可移除） |
| `SESSION_SECRET` | session 簽章密鑰（長隨機字串） |
| `AI_API_KEY` | AI 服務的 API 金鑰（OpenAI 相容） |
| `AI_BASE_URL` | AI API 位址（預設 `https://api.openai.com/v1`） |
| `MODEL_LITE` / `MODEL_CODER` / `MODEL_PRO` / `MODEL_ULTRA` | 四個 PIPI 模型對應的實際模型名稱 |
| `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` / `BREVO_SENDER_NAME` | Brevo 寄信（免費 300 封/天）；寄件 email 需先在 Brevo 驗證 |
| `MAILJET_API_KEY` / `MAILJET_SECRET_KEY` / `MAILJET_SENDER_EMAIL` / `MAILJET_SENDER_NAME` | Mailjet 寄信（免費 200 封/天、6,000 封/月）；寄件 email 需先在 Mailjet 驗證 |
| `GMAIL_SMTP_USER` / `GMAIL_APP_PASSWORD` / `GMAIL_SMTP_PORT` | Gmail SMTP 寄信（約 500 封/天）；應用程式密碼需先開兩步驟驗證，port 465 或 587 |
| `GAS_WEBHOOK_URL` | Google Apps Script 寄信程式部署後的 /exec 網址（100 封/天） |
| `GAS_SHARED_SECRET` | GAS 共用密鑰（要跟 Apps Script 指令碼屬性 `PIPI_EMAIL_SECRET` 一模一樣） |

**絕對不要把真正的密鑰寫進程式碼或 commit 到 GitHub**，只放在主機平台的環境變數設定裡。

## 總管理員首次啟用

1. 先在環境變數設定 `ADMIN_ACCOUNT` 與 `ADMIN_ACTIVATION_CODE`，啟動伺服器。
2. 打開網站，滑到最下面點「總管理員登入」。
3. 輸入總管理員帳號、啟用碼，並設定你的總管理員密碼（只存雜湊）。
4. 之後登入後台用帳號 + 密碼即可；啟用碼用過一次就失效，建議從環境變數移除。

## 寄信設定（驗證碼免費額度疊加，合計約 1,100 封/天）

驗證碼有四條免費通道，依序使用 **Brevo（300 封/天）→ Mailjet（200 封/天）→ Gmail SMTP（約 500 封/天）→ Google Apps Script（100 封/天）**：前一條失敗或今日額度滿，自動換下一條寄，所以四條都設定時每天合計約 1,100 封。只設定其中一條也可以用。設定方式二選一：總管理員後台「寄信設定」填寫（金鑰只存伺服器、畫面遮罩、後台會顯示今日各通道已寄／剩餘估計，也可逐通道寄測試信），或用環境變數（見上方表格）。未設定任何通道時，新帳號註冊與驗證碼登入停用並顯示說明（既有帳號仍可用密碼登入）。

### 通道比較

| 通道 | 免費額度 | 需要網域 | 寄件人顯示 | 注意 |
| --- | --- | --- | --- | --- |
| Brevo | 300 封/天 | 不用，驗證單一寄件 email | Gmail 寄件人會被改成 @brevosend.com，信底有 Brevo 標誌 | 新帳號需等審核通過才能寄 |
| Mailjet | 200 封/天、6,000 封/月 | 不用，驗證單一寄件 email | 你的寄件 email（顯示名稱 PIPI AI），信件帶 Mailjet 標誌 | 新帳號可能需等審核通過才能寄 |
| Gmail SMTP | 約 500 封/天 | 不用 | 你的 Gmail（顯示名稱 PIPI AI） | 需兩步驟驗證＋應用程式密碼；部分雲端主機會封鎖 SMTP 連接埠 |
| Google Apps Script | 100 封/天 | 不用 | 你的 Gmail（顯示名稱 PIPI AI） | 一般 Gmail 額度固定 100，Workspace 才有 1,500 |

### Brevo 設定步驟（免費 300 封/天）

1. 到 [brevo.com](https://www.brevo.com) 免費註冊，等帳號審核通過（新帳號審核前不能寄信）。
2. 左邊 Settings → Senders, domains, IPs → Senders → Add a sender，填寄件 email 與名稱 PIPI AI，到該信箱點驗證連結完成驗證。
3. 右上角帳號選單 → SMTP & API → API Keys → Generate a new API key，複製金鑰。
4. 到總管理員後台「寄信設定」填寄件 email、顯示名稱與 API 金鑰（或設環境變數 `BREVO_API_KEY`、`BREVO_SENDER_EMAIL`），按儲存，再用 Brevo 通道寄測試信確認。

### Mailjet 設定步驟（免費 200 封/天、6,000 封/月）

1. 到 [mailjet.com](https://www.mailjet.com) 免費註冊（新帳號可能需等審核通過才能寄信）。
2. 右上角帳號 → Account settings → Senders & Domains → Add a sender address，填寄件 email，到該信箱點驗證連結完成驗證。
3. Account settings → REST API → API Key Management，複製 API Key 與 Secret Key（兩把都要，絕對不要外流或 commit 到 GitHub）。
4. 到總管理員後台「寄信設定」填寄件 email、顯示名稱、API Key 與 Secret Key（或設環境變數 `MAILJET_API_KEY`、`MAILJET_SECRET_KEY`、`MAILJET_SENDER_EMAIL`），按儲存，再用 Mailjet 通道寄測試信確認。

### Gmail SMTP 設定步驟（免費約 500 封/天）

1. Google 帳戶 → 安全性，先開啟「兩步驟驗證」。
2. Google 帳戶 → 安全性 → 應用程式密碼，新增一組（名稱填 PIPI AI），複製 16 碼。**應用程式密碼等同寄信權限，絕對不要外流或 commit 到 GitHub。**
3. 到後台「寄信設定」填 Gmail 帳號、應用程式密碼、連接埠（465 SSL 或 587 STARTTLS），儲存後寄測試信。若主機封鎖 SMTP（連不上 smtp.gmail.com），改試另一個 port，或只用 Brevo／GAS。

### Google Apps Script 設定步驟（免費 100 封/天）

1. 到 [Google Apps Script](https://script.google.com) 新增專案，把 `gas/Code.gs` 整段貼上。
2. 左邊齒輪「專案設定」→「指令碼屬性」新增 `PIPI_EMAIL_SECRET`，值填一組長隨機密鑰。
3. 「部署」→「新增部署作業」→「網頁應用程式」：執行身分選「我」，誰可以存取選「任何人」，完成授權。
4. 複製 /exec 網址與同一組密鑰填到後台「寄信設定」（或環境變數 `GAS_WEBHOOK_URL`、`GAS_SHARED_SECRET`），寄測試信確認。

## 部署

### Render
1. 把這個倉庫連到 Render，New → Web Service。
2. Build Command 留空（或 `echo ok`），Start Command 填 `npm start`。
3. 在 Environment 設定上方所有環境變數。
4. 注意：Render 免費方案檔案系統不持久，`data/db.json` 重啟會消失，正式使用請加 Persistent Disk 掛在 `data/`，或改用資料庫（見限制）。

### Railway
1. New Project → Deploy from GitHub repo。
2. Start Command 填 `npm start`，在 Variables 設定環境變數。
3. 同樣注意檔案持久化：加 Volume 掛到 `data/`。

### VPS（自己的主機）
```bash
git clone <你的倉庫網址> pipi-ai && cd pipi-ai
# 設定環境變數後
npm start
# 建議用 systemd 或 pm2 讓它常駐，並用 Nginx/Caddy 反向代理 + HTTPS
```

## 資料儲存與限制

- 資料存在 `data/db.json`（已在 `.gitignore` 排除，不會上 GitHub）。適合小規模/測試；**正式上線建議換成資料庫**（PostgreSQL/MySQL/SQLite），並定期備份。
- 付款：已接藍新 NewebPay 與綠界 ECPay 定期定額（見下方金流章節）；未在後台啟用金流前，試用結束或效期到期選「要會員」只會記錄待付款選擇，不會扣款。
- 寄信額度：四通道疊加約 1,100 封/天（Brevo 300＋Mailjet 200＋Gmail SMTP 約 500＋GAS 100；Mailjet 另有每月 6,000 封上限），額度以台北時間每日重置估計；實際額度以各服務為準，Brevo／Mailjet 新帳號可能需審核、Gmail SMTP 可能被主機封鎖。
- AI 回答品質與費用取決於你接的 AI 服務與模型；點數扣點只是站內計量，跟 AI 服務的實際計費無關。
- 密碼與驗證碼都雜湊儲存、session 有過期、基本 rate limit、登入失敗統一訊息不洩漏帳號是否存在；但公開上線前仍建議加 HTTPS、備份與更完整的監控。

## 專案結構

```
server.js          後端（API、點數、會員、後台，零依賴）
payment.js         藍新/綠界金流（定期定額、callback 驗簽、取消、退款）
email.js           寄驗證碼四通道（Brevo／Mailjet／Gmail SMTP／GAS，自動 fallback）
docs/payment-inquiry.md  詢問兩家金流客服的文字範本
test/payment.test.js     金流簽章/加解密測試（node --test）
test/email.test.js       寄信通道優先序/fallback/額度測試（mock）
public/            前端單頁（index.html / style.css / app.js）
gas/Code.gs        Google Apps Script 寄信程式
data/db.json       資料檔（執行後自動建立，不進 Git）
.env.example       環境變數範例
```


## 金流（藍新 NewebPay／綠界 ECPay）

兩家都已接好，總管理員後台「金流設定」選擇啟用哪一家、測試/正式環境、填商店代號與金鑰（只存伺服器、畫面遮罩、不回傳明文）、填公開網址（callback 用，必須是 https 公開網址）。也可以用環境變數 `PUBLIC_BASE_URL`、`NEWEBPAY_*`、`ECPAY_*`（見 `.env.example`，只放佔位符，真金鑰不要 commit）。

運作方式：
- 付費方案首月免費。藍新：開始試用時先綁卡（PeriodStartType=3，不授權不扣款），試用結束當天開始定期扣款。綠界定期定額第一期會立即授權，所以試用結束時才請使用者完成付款綁定，之後每月/年自動扣。
- 月繳/年繳（年繳 8 折）皆為信用卡定期定額；扣款成功自動開通/延長會員，失敗會記錄並在訂閱狀態標示。
- 隨時取消自動續訂：同步呼叫金流終止委託（藍新 AlterStatus terminate／綠界 CreditCardPeriodAction Cancel），權益保留到當期結束；終止後無法恢復，要再訂閱需重新綁卡。
- 管理員調階退費：有真實扣款訂單時呼叫金流退款（藍新 CreditCard/Close CloseType=2／綠界 CreditDetail/DoAction Action=R），失敗或無訂單則標記待人工退款並寫入紀錄。
- Callback 都驗簽（藍新 AES 解密＋TradeSha、綠界 CheckMacValue SHA256）、核對金額與訂單號、防重複處理。

### 申請資格與步驟

- 兩家個人會員都要求申請人是**具完全行為能力的成年自然人**，或以公司/行號（統一編號）申請。未成年站長不能用自己名字申請，需由家人（成年）或店家名義申請，收款帳戶綁申請人。
- 藍新：官網註冊個人/企業會員 → 身分與銀行帳戶驗證 → 申請信用卡定期定額服務 → 取得商店代號、HashKey（32 字元）、HashIV（16 字元）。信用卡手續費約 2.8%（含稅），個人額度約 20 萬，撥款約請款日 +10 天（以官網公告為準）。
- 綠界：官網註冊一般賣家（個人身分證一證一帳／商務統編）→ 驗證與銀行帳戶綁定 → 開通信用卡定期定額 → 取得特店編號、HashKey、HashIV。國內信用卡約 2.75%（未稅、每筆最低 NT$5，另加 NT$1 處理費），個人 30 日額度約 20 萬，撥款約付款後 10 日內（以官網公告為準）。
- 詢問客服範本見 `docs/payment-inquiry.md`（兩家各一份）。

### 測試環境與測試卡

- 後台金流設定切「測試環境」：藍新走 `ccore.newebpay.com`、綠界走 `payment-stage.ecpay.com.tw`。
- 測試商店代號/金鑰向各家申請測試帳號取得（藍新測試區註冊、綠界廠商後台申請測試特店）；測試卡號以各家官方文件公告為準（常見測試卡 4311-9522-2222-2222，效期填未來日期、安全碼任意 3 碼，實際以官方文件為準）。
- 本地跑簽章測試：`node --test test/payment.test.js`。

### 正式上線前檢查清單

- [ ] 網站已部署到公開 https 網址，`PUBLIC_BASE_URL` 正確，callback 網址可被金流連到
- [ ] 金流帳號審核通過、定期定額服務已開通，正式金鑰填入後台（切「正式環境」）
- [ ] 用小額方案實測：綁卡、首扣、取消續訂、退款、扣款失敗通知
- [ ] 網站頁尾聯絡資訊、退款/取消政策、服務條款與隱私政策已上線（金流審核會看）
- [ ] 資料庫已備份；`data/db.json` 含金鑰設定時務必保管好，不要外流或 commit
- [ ] 月銷售額達稅籍登記起徵點時，依法辦理稅籍/商業登記與發票
