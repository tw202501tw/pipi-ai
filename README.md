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
| `GAS_WEBHOOK_URL` | Google Apps Script 寄信程式部署後的 /exec 網址 |
| `GAS_SHARED_SECRET` | 寄信共用密鑰（要跟 Apps Script 指令碼屬性 `PIPI_EMAIL_SECRET` 一模一樣） |

**絕對不要把真正的密鑰寫進程式碼或 commit 到 GitHub**，只放在主機平台的環境變數設定裡。

## 總管理員首次啟用

1. 先在環境變數設定 `ADMIN_ACCOUNT` 與 `ADMIN_ACTIVATION_CODE`，啟動伺服器。
2. 打開網站，滑到最下面點「總管理員登入」。
3. 輸入總管理員帳號、啟用碼，並設定你的總管理員密碼（只存雜湊）。
4. 之後登入後台用帳號 + 密碼即可；啟用碼用過一次就失效，建議從環境變數移除。

## 寄信設定（免費 Google 寄信）

驗證碼用你自己的 Gmail 寄出（顯示名稱 PIPI AI），免費，一般 Gmail 每天最多寄給 100 位收件者。額度不夠時可改 Google Workspace（每天 1,500 封）或買網域接 Brevo/Resend 等寄信服務。

1. 到 [Google Apps Script](https://script.google.com) 新增專案，把 `gas/Code.gs` 整段貼上。
2. 左邊齒輪「專案設定」→「指令碼屬性」新增 `PIPI_EMAIL_SECRET`，值填一組長隨機密鑰。
3. 「部署」→「新增部署作業」→「網頁應用程式」：執行身分選「我」，誰可以存取選「任何人」，完成授權。
4. 複製 /exec 網址設為 `GAS_WEBHOOK_URL`，同一組密鑰設為 `GAS_SHARED_SECRET`，重新啟動伺服器。
5. 到總管理員後台「寄信設定」寄測試信，成功後註冊與驗證碼登入自動開放。

未設定寄信時，新帳號註冊與驗證碼登入會停用並顯示說明（既有帳號仍可用密碼登入）。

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
- 付款尚未接通：試用結束或效期到期選「要會員」只會記錄待付款選擇，不會扣款。要收錢需另外接金流（如 Stripe、綠界、藍新）。
- 寄信額度：免費 Gmail 每天 100 位收件者；寄件人會顯示站長的 Gmail。
- AI 回答品質與費用取決於你接的 AI 服務與模型；點數扣點只是站內計量，跟 AI 服務的實際計費無關。
- 密碼與驗證碼都雜湊儲存、session 有過期、基本 rate limit、登入失敗統一訊息不洩漏帳號是否存在；但公開上線前仍建議加 HTTPS、備份與更完整的監控。

## 專案結構

```
server.js          後端（API、點數、會員、後台，零依賴）
public/            前端單頁（index.html / style.css / app.js）
gas/Code.gs        Google Apps Script 寄信程式
data/db.json       資料檔（執行後自動建立，不進 Git）
.env.example       環境變數範例
```
