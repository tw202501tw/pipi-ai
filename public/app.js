'use strict';
const $ = id => document.getElementById(id);
let token = localStorage.getItem('pipi_token') || '';
let adminToken = sessionStorage.getItem('pipi_admin_token') || '';
let me = null, plansData = null, billing = 'monthly';
let regToken = '', regEmail = '', hasInvite = false, inviteCode = '';
let currentConv = '';

async function api(path, body, useAdmin) {
  const headers = { 'Content-Type': 'application/json' };
  const t = useAdmin ? adminToken : token;
  if (t) headers.Authorization = 'Bearer ' + t;
  const res = await fetch(path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || '發生錯誤，請稍後再試。');
  return data;
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function submitGatewayForm(form) {
  const f = document.createElement('form');
  f.method = 'POST'; f.action = form.url;
  for (const [k, v] of Object.entries(form.fields)) {
    const i = document.createElement('input');
    i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i);
  }
  document.body.appendChild(f); f.submit();
}
function fmt(n) { return n === null || n === undefined ? '無限制' : Number(n).toLocaleString('zh-TW'); }

/* ---------- plans ---------- */
async function loadPlans() {
  plansData = await api('/api/plans');
  renderPlans(); renderModels();
  if (!plansData.emailConfigured) {
    $('emailNotice').hidden = false;
    $('emailNotice').textContent = '寄信服務設定中，新帳號註冊暫時停用，驗證碼不會顯示在畫面上。站長完成寄信設定並寄測試信成功後，註冊就會開放；已經有帳號的人請點上方「登入」用密碼登入。';
    $('regSendCode').disabled = true;
    $('regSendCode').textContent = '寄信服務設定中，註冊暫時停用';
  }
}
function renderPlans() {
  if (!plansData) return;
  $('plansBox').innerHTML = plansData.tiers.map(p => {
    const price = billing === 'yearly' ? p.yearlyPrice : p.price;
    const current = me && me.tier === p.tier;
    const btn = p.tier === 0 ? '<p class="hint">免費</p>'
      : current ? '<p class="hint">目前方案</p>'
      : me && me.trialUsed ? `<button class="primary" data-checkout="${p.tier}">${plansData.paymentConfigured ? '付費訂閱' : '訂閱（付款即將開放）'}</button>`
      : me ? `<button class="primary" data-trial="${p.tier}">開始免費試用</button>`
      : '<p class="hint">登入後可開始免費試用</p>';
    return `<div class="plan ${current ? 'current' : ''}"><h3>${esc(p.name)}會員</h3>
      <div class="price">NT$${fmt(price)}</div><p class="hint">${billing === 'yearly' ? '／年' : '／月'}${p.tier ? '，首月免費' : ''}</p>
      <p>每月點數：${fmt(p.monthlyPoints)}</p>${btn}</div>`;
  }).join('');
  document.querySelectorAll('[data-trial]').forEach(b => b.onclick = async () => {
    $('planError').textContent = '';
    try {
      const r = await api('/api/subscribe/start-trial', { tier: Number(b.dataset.trial), billing });
      me = r.user; renderApp(); renderPlans(); renderModels();
      alert(r.message || '免費試用開始！');
      if (r.checkoutForm) submitGatewayForm(r.checkoutForm);
    } catch (e) { $('planError').textContent = e.message; }
  });
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-checkout]');
  if (!b) return;
  $('planError').textContent = '';
  try {
    const r = await api('/api/subscribe/checkout', { tier: Number(b.dataset.checkout), billing });
    if (r.checkoutForm) submitGatewayForm(r.checkoutForm);
    else alert(r.message || '已記錄。');
  } catch (err) { $('planError').textContent = err.message; }
});
function renderModels() {
  if (!plansData) return;
  $('modelSelect').innerHTML = plansData.models.map(m => {
    const locked = me && me.tier < m.minTier;
    return `<option value="${m.key}" ${locked ? 'disabled' : ''}>${esc(m.name)}（${m.cost} 點）${locked ? '— ' + esc(m.minTierName) + '以上' : ''}</option>`;
  }).join('');
}
$('billMonthly').onclick = () => { billing = 'monthly'; $('billMonthly').classList.add('active'); $('billYearly').classList.remove('active'); renderPlans(); };
$('billYearly').onclick = () => { billing = 'yearly'; $('billYearly').classList.add('active'); $('billMonthly').classList.remove('active'); renderPlans(); };

/* ---------- auth tabs ---------- */
$('tabRegister').onclick = () => { $('registerBox').hidden = false; $('loginBox').hidden = true; $('tabRegister').classList.add('active'); $('tabLogin').classList.remove('active'); };
$('tabLogin').onclick = () => { $('registerBox').hidden = true; $('loginBox').hidden = false; $('tabLogin').classList.add('active'); $('tabRegister').classList.remove('active'); };
$('tabLoginPassword').onclick = () => { $('loginPasswordBox').hidden = false; $('loginCodeBox').hidden = true; $('tabLoginPassword').classList.add('active'); $('tabLoginCode').classList.remove('active'); };
$('tabLoginCode').onclick = () => { $('loginPasswordBox').hidden = true; $('loginCodeBox').hidden = false; $('tabLoginCode').classList.add('active'); $('tabLoginPassword').classList.remove('active'); };

function regStep(n) {
  [1, 2, 3, 4, 5].forEach(i => { $('regStep' + i).hidden = i !== n; });
  [...$('regSteps').children].forEach((li, i) => li.classList.toggle('on', i === n - 1));
}
$('regSendCode').onclick = async () => {
  $('authError').textContent = '';
  regEmail = $('regEmail').value.trim();
  try { await api('/api/register/request-code', { email: regEmail }); regStep(2); }
  catch (e) { $('authError').textContent = e.message; }
};
$('regResend').onclick = () => $('regSendCode').click();
$('regVerify').onclick = async () => {
  $('authError').textContent = '';
  try {
    const r = await api('/api/register/verify-code', { email: regEmail, code: $('regCode').value.trim() });
    regToken = r.regToken; regStep(3);
  } catch (e) { $('authError').textContent = e.message; }
};
$('inviteYes').onclick = () => { $('inviteInputBox').hidden = false; };
$('inviteNo').onclick = () => { hasInvite = false; inviteCode = ''; regStep(4); };
$('inviteConfirm').onclick = async () => {
  $('authError').textContent = '';
  inviteCode = $('inviteCode').value.trim();
  try { await api('/api/register/validate-invite', { regToken, inviteCode }); hasInvite = true; regStep(4); }
  catch (e) { $('authError').textContent = e.message; }
};
$('regToPassword').onclick = () => {
  if (!$('regNickname').value.trim() || !$('regAiName').value.trim()) { $('authError').textContent = '請填暱稱和 AI 名稱。'; return; }
  $('authError').textContent = ''; regStep(5);
};
$('regComplete').onclick = async () => {
  $('authError').textContent = '';
  try {
    const r = await api('/api/register/complete', {
      regToken, nickname: $('regNickname').value.trim(), aiName: $('regAiName').value.trim(),
      password: $('regPassword').value, hasInvite, inviteCode,
    });
    token = r.token; localStorage.setItem('pipi_token', token); me = r.user;
    await afterLogin();
  } catch (e) { $('authError').textContent = e.message; }
};
$('loginBtn').onclick = async () => {
  $('authError').textContent = '';
  try {
    const r = await api('/api/login/password', { email: $('loginEmail').value.trim(), password: $('loginPassword').value });
    token = r.token; localStorage.setItem('pipi_token', token); me = r.user;
    await afterLogin();
  } catch (e) { $('authError').textContent = e.message; }
};
$('loginSendCode').onclick = async () => {
  $('authError').textContent = '';
  try { const r = await api('/api/login/request-code', { email: $('loginEmail').value.trim() }); alert(r.message || '驗證碼已寄出。'); }
  catch (e) { $('authError').textContent = e.message; }
};
$('loginCodeBtn').onclick = async () => {
  $('authError').textContent = '';
  try {
    const r = await api('/api/login/verify-code', { email: $('loginEmail').value.trim(), code: $('loginCode').value.trim() });
    token = r.token; localStorage.setItem('pipi_token', token); me = r.user;
    await afterLogin();
  } catch (e) { $('authError').textContent = e.message; }
};
$('logoutBtn').onclick = () => { token = ''; me = null; localStorage.removeItem('pipi_token'); location.reload(); };

/* ---------- app ---------- */
async function afterLogin() {
  const r = await api('/api/me');
  me = r.user; plansData = r;
  $('authCard').hidden = true; $('appBox').hidden = false;
  $('tagline').textContent = me.nickname + '，你好！你的 AI「' + me.aiName + '」在這裡。';
  renderApp(); renderPlans(); renderModels();
  await loadConversations(); await loadPoints(); await loadRewards();
}
function renderApp() {
  if (!me) return;
  const sub = me.subscription;
  const subHtml = sub ? `<p>訂閱狀態：${sub.status === 'trial' ? '免費試用中' : esc(sub.status)}，權益到 ${new Date(sub.endsAt).toLocaleDateString('zh-TW')}，
    自動續訂：${sub.autoRenew ? '開' : '已取消（到期降回普通會員，不扣款）'}
    ${sub.autoRenew ? '<button class="ghost" id="cancelRenewal">取消自動續訂</button>' : '<button class="ghost" id="resumeRenewal">恢復自動續訂</button>'}</p>` : '';
  $('profileCard').innerHTML = `<h2>${esc(me.nickname)}（${esc(me.tierName)}會員）</h2>
    <span class="stat">總點數<br><b>${fmt(me.totalPoints)}</b></span>
    <span class="stat">每月點數<br><b>${fmt(me.monthlyPoints)}</b></span>
    <span class="stat">額外點數<br><b>${fmt(me.extraPoints)}</b></span>
    <p class="hint">每月 1 日補滿每月點數（不累積），額外點數不會消失。</p>${subHtml}`;
  const cr = $('cancelRenewal'), rr = $('resumeRenewal');
  if (cr) cr.onclick = async () => { const r = await api('/api/subscribe/cancel-renewal', {}); me = r.user; renderApp(); };
  if (rr) rr.onclick = async () => { const r = await api('/api/subscribe/resume-renewal', {}); me = r.user; renderApp(); };
  $('referralCard').innerHTML = `<h2>邀請賺點數</h2>
    <p>你的分享代碼：<b>${esc(me.shareCode)}</b> <button class="ghost" id="copyCode">一鍵複製</button></p>
    <p class="hint">朋友註冊時填你的代碼，你們各得 ${fmt(plansData.referralReward)} 點。已邀請 ${me.referralCount}／${plansData.referralCap} 人，已賺 ${fmt(me.referralEarned)} 點。</p>`;
  $('copyCode').onclick = async () => {
    await navigator.clipboard.writeText(me.shareCode);
    try {
      const r = await api('/api/rewards/claim-newcomer', { task: 'copyCode' });
      me = r.user; renderApp(); renderRewards(r.rewards); await loadPoints();
      alert('已複製分享代碼，新手任務 +' + fmt(r.amount) + ' 點！');
    } catch { alert('已複製分享代碼'); }
  };
  const ex = $('expiryCard');
  if (me.pendingExpiryPrompt) {
    ex.hidden = false;
    ex.innerHTML = `<h2>會員效期已到期</h2><p>是否還要會員？</p>
      <div class="row"><button class="primary" id="expiryYes">要，選方案</button><button class="ghost" id="expiryNo">不要，普通方案就好</button></div>`;
    $('expiryNo').onclick = async () => { const r = await api('/api/expiry/answer', { wantMembership: false }); me = r.user; renderApp(); alert(r.message); };
    $('expiryYes').onclick = async () => {
      const r = await api('/api/expiry/answer', { wantMembership: true });
      me = r.user; renderApp(); alert(r.message + ' 請在下方會員方案選一個開始。');
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    };
  } else ex.hidden = true;
}
async function loadRewards() {
  if (!me) return;
  try {
    const r = await api('/api/rewards');
    renderRewards(r.rewards);
  } catch (e) { $('rewardsCard').innerHTML = '<h2>免費賺點數</h2><p class="error">' + esc(e.message) + '</p>'; }
}
function renderRewards(rw) {
  const c = rw.checkin, d = rw.dailyChat;
  const taskRow = t => `<div class="item"><span>${esc(t.name)}<br><small>獎勵 +${fmt(t.reward)} 額外點數</small></span>
    ${t.done ? '<span class="hint">已領取</span>'
      : t.canClaim ? `<button class="primary" data-claim-newcomer="${t.key}">${t.key === 'copyCode' ? '複製並領取' : t.key === 'profile' ? '確認並領取' : '領取'}</button>`
      : '<span class="hint">未完成</span>'}</div>`;
  $('rewardsCard').innerHTML = `<h2>免費賺點數</h2>
    <div class="item"><span>每日簽到（連續 ${c.streak} 天）<br><small>每天 +${fmt(c.reward)} 點，連續第 7 天再加碼 +${fmt(c.streakBonus)} 點${c.bonusToday ? '，今天簽到就有加碼！' : ''}</small></span>
      ${c.todayDone ? '<span class="hint">今天已簽到</span>' : '<button class="primary" id="checkinBtn">簽到領點數</button>'}</div>
    <div class="item"><span>每日任務：完成 ${d.target} 則 AI 對話（${d.count}／${d.target}）<br><small>獎勵 +${fmt(d.reward)} 額外點數，每天一次</small></span>
      ${d.claimed ? '<span class="hint">今天已領取</span>'
        : d.canClaim ? '<button class="primary" id="claimDailyBtn">領取</button>'
        : '<span class="hint">未完成</span>'}</div>
    <h3>新手任務（一次）</h3>
    ${rw.newcomer.map(taskRow).join('')}
    <p class="hint">獎勵都是額外點數，不會消失；邀請朋友註冊雙方各得 ${fmt(plansData.referralReward)} 點，見下方邀請區。</p>
    <p class="error" id="rewardsError"></p>`;
  const done = async r => { me = r.user; renderApp(); renderRewards(r.rewards); await loadPoints(); alert('領取成功，+' + fmt(r.amount) + ' 額外點數！'); };
  const fail = e => { $('rewardsError').textContent = e.message; };
  const cb = $('checkinBtn');
  if (cb) cb.onclick = async () => { try { await done(await api('/api/rewards/checkin', {})); } catch (e) { fail(e); } };
  const db = $('claimDailyBtn');
  if (db) db.onclick = async () => { try { await done(await api('/api/rewards/claim-daily-chat', {})); } catch (e) { fail(e); } };
  document.querySelectorAll('[data-claim-newcomer]').forEach(b => b.onclick = async () => {
    const task = b.dataset.claimNewcomer;
    try {
      if (task === 'copyCode') await navigator.clipboard.writeText(me.shareCode);
      const body = { task };
      if (task === 'profile') { body.nickname = me.nickname; body.aiName = me.aiName; }
      await done(await api('/api/rewards/claim-newcomer', body));
    } catch (e) { fail(e); }
  });
}
async function loadPoints() {
  const r = await api('/api/me/points');
  $('pointsList').innerHTML = r.transactions.length ? r.transactions.map(t =>
    `<div class="item"><span>${esc(t.note)}<br><small>${new Date(t.at).toLocaleString('zh-TW')}</small></span>
     <b class="${t.amount >= 0 ? 'pos' : 'neg'}">${t.amount >= 0 ? '+' : ''}${fmt(t.amount)}</b></div>`).join('')
    : '<p class="hint">還沒有點數紀錄。</p>';
}
async function loadConversations() {
  const r = await api('/api/conversations');
  $('convSelect').innerHTML = '<option value="">新對話</option>' + r.conversations.map(c =>
    `<option value="${c.id}" ${c.id === currentConv ? 'selected' : ''}>${esc(c.title)}</option>`).join('');
}
$('convSelect').onchange = async () => {
  currentConv = $('convSelect').value;
  $('chatLog').innerHTML = '';
  if (!currentConv) return;
  const r = await api('/api/conversations/get', { id: currentConv });
  r.conversation.messages.forEach(m => addMsg(m.role, m.content));
};
$('newConvBtn').onclick = () => { currentConv = ''; $('convSelect').value = ''; $('chatLog').innerHTML = ''; };
function addMsg(role, text) {
  const div = document.createElement('div');
  div.className = 'msg ' + role; div.textContent = text;
  $('chatLog').appendChild(div);
  $('chatLog').scrollTop = $('chatLog').scrollHeight;
}
async function sendChat() {
  const message = $('chatInput').value.trim();
  if (!message) return;
  $('chatError').textContent = '';
  $('chatInput').value = '';
  addMsg('user', message);
  $('chatSend').disabled = true;
  try {
    const r = await api('/api/chat', { message, model: $('modelSelect').value, conversationId: currentConv || undefined });
    currentConv = r.conversationId; me = r.user;
    addMsg('assistant', r.reply);
    renderApp(); renderPlans(); renderModels();
    await loadConversations(); await loadPoints(); await loadRewards();
  } catch (e) { $('chatError').textContent = e.message; }
  $('chatSend').disabled = false;
}
$('chatSend').onclick = sendChat;
$('chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

/* ---------- admin ---------- */
$('adminEntry').onclick = async () => {
  $('adminBox').hidden = false;
  const st = await api('/api/admin/status');
  if (adminToken) return renderAdmin();
  if (!st.activated) {
    $('adminBox').innerHTML = `<h2>總管理員首次啟用</h2>
      <label>總管理員帳號<input id="admAccount"></label>
      <label>站長啟用碼<input id="admCode"></label>
      <label>設定總管理員密碼（至少 8 個字）<input id="admPassword" type="password"></label>
      <button class="primary" id="admActivate">啟用並登入後台</button><p class="error" id="admError"></p>`;
    $('admActivate').onclick = async () => {
      try {
        const r = await api('/api/admin/activate', { account: $('admAccount').value, activationCode: $('admCode').value, password: $('admPassword').value });
        adminToken = r.token; sessionStorage.setItem('pipi_admin_token', adminToken); renderAdmin();
      } catch (e) { $('admError').textContent = e.message; }
    };
  } else {
    $('adminBox').innerHTML = `<h2>總管理員登入</h2>
      <label>總管理員帳號<input id="admAccount"></label>
      <label>密碼<input id="admPassword" type="password"></label>
      <button class="primary" id="admLogin">登入後台</button><p class="error" id="admError"></p>`;
    $('admLogin').onclick = async () => {
      try {
        const r = await api('/api/admin/login', { account: $('admAccount').value, password: $('admPassword').value });
        adminToken = r.token; sessionStorage.setItem('pipi_admin_token', adminToken); renderAdmin();
      } catch (e) { $('admError').textContent = e.message; }
    };
  }
};
async function renderAdmin(tab) {
  tab = tab || 'overview';
  const tabs = [['overview', '總覽'], ['users', '會員管理'], ['pricing', '定價管理'], ['email', '寄信設定'], ['payment', '金流設定'], ['logs', '紀錄查詢'], ['account', '帳號設定']];
  $('adminBox').innerHTML = `<h2>總管理員後台</h2>
    <div class="admin-tabs">${tabs.map(([k, n]) => `<button data-atab="${k}" class="${k === tab ? 'active' : ''}">${n}</button>`).join('')}
    <button id="admLogout">登出後台</button></div><div id="adminContent">載入中…</div>`;
  document.querySelectorAll('[data-atab]').forEach(b => b.onclick = () => renderAdmin(b.dataset.atab));
  $('admLogout').onclick = () => { adminToken = ''; sessionStorage.removeItem('pipi_admin_token'); $('adminBox').hidden = true; };
  const box = $('adminContent');
  try {
    if (tab === 'overview') {
      const r = await api('/api/admin/overview', null, true);
      box.innerHTML = `<span class="stat">帳號總數<br><b>${r.userCount}</b></span>
        <span class="stat">對話數<br><b>${r.conversationCount}</b></span>
        <span class="stat">官方代碼已用<br><b>${r.officialCodeUsed}</b></span>
        <p>各等級人數：${r.tierCounts.map((c, i) => ['普通', '一般', '低階', '中階', '高階'][i] + ' ' + c).join('、')}</p>
        <p>寄信：${r.emailConfigured ? '已設定' : '未設定'}；AI：${r.aiConfigured ? '已設定' : '未設定'}</p>
        <h3>最近註冊</h3>${r.recentUsers.map(u => `<div class="item"><span>${esc(u.nickname)}（${esc(u.email)}）</span><span>${esc(u.tierName)}</span></div>`).join('') || '<p class="hint">尚無帳號</p>'}`;
    } else if (tab === 'users') {
      box.innerHTML = `<div class="row"><input id="admSearch" placeholder="搜尋暱稱或 email" style="flex:1"><button class="ghost" id="admSearchBtn">搜尋</button></div><div id="admUsers"></div>`;
      const load = async () => {
        const r = await api('/api/admin/users?q=' + encodeURIComponent($('admSearch').value), null, true);
        $('admUsers').innerHTML = r.users.length ? `<table><tr><th>暱稱／email</th><th>等級</th><th>點數</th><th>邀請</th><th>操作</th></tr>
          ${r.users.map(u => `<tr><td>${esc(u.nickname)}<br><small>${esc(u.email)}</small><br><small>AI：${esc(u.aiName)}</small></td>
            <td>${esc(u.tierName)}<br><small>${u.adminTerm ? (u.adminTerm.permanent ? '永久' : '到 ' + new Date(u.adminTerm.expiresAt).toLocaleDateString('zh-TW')) : ''}${u.subscription ? '試用中' : ''}</small></td>
            <td>總 ${fmt(u.totalPoints)}<br><small>月 ${fmt(u.monthlyPoints)}／額外 ${fmt(u.extraPoints)}</small></td>
            <td>${u.referralCount} 人</td>
            <td><select id="tier-${u.id}">${['普通', '一般', '低階', '中階', '高階'].map((n, i) => `<option value="${i}" ${i === u.tier ? 'selected' : ''}>${n}</option>`).join('')}</select>
            <label><input type="checkbox" id="perm-${u.id}" style="width:auto"> 永久</label>
            <input type="date" id="exp-${u.id}">
            <button class="ghost" data-adjust="${u.id}">調階</button>
            <button class="ghost" data-reset-trial="${u.id}">重置試用</button>
            <button class="ghost" data-del="${u.id}">刪除帳號</button></td></tr>`).join('')}</table>`
          : '<p class="hint">沒有符合的帳號。</p>';
        document.querySelectorAll('[data-adjust]').forEach(b => b.onclick = async () => {
          const id = b.dataset.adjust;
          try {
            await api('/api/admin/users/adjust-tier', { userId: id, newTier: Number($('tier-' + id).value), permanent: $('perm-' + id).checked, expiresAt: $('exp-' + id).value || null }, true);
            alert('調階完成'); load();
          } catch (e) { alert(e.message); }
        });
        document.querySelectorAll('[data-reset-trial]').forEach(b => b.onclick = async () => { await api('/api/admin/users/reset-trial', { userId: b.dataset.resetTrial }, true); alert('已重置試用資格'); });
        document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
          if (!confirm('確定刪除這個帳號？對話和點數都會不見，無法復原。')) return;
          await api('/api/admin/users/delete', { userId: b.dataset.del }, true); load();
        });
      };
      $('admSearchBtn').onclick = load; load();
    } else if (tab === 'pricing') {
      const r = await api('/api/admin/settings', null, true);
      const s = r.settings;
      box.innerHTML = `<h3>方案月費與每月點數</h3>
        ${s.plans.map((p, i) => `<div class="row"><span style="width:60px">${esc(p.tier)}</span>
          <label style="flex:1">月費 NT$<input id="price-${i}" type="number" value="${p.price}"></label>
          <label style="flex:1">每月點數<input id="mp-${i}" type="number" value="${p.monthlyPoints ?? ''}" placeholder="空白=無限制（僅高階）"></label></div>`).join('')}
        <h3>模型扣點</h3>
        ${Object.entries(s.modelCosts).map(([k, v]) => `<label>${k}<input id="cost-${k}" type="number" value="${v}"></label>`).join('')}
        <h3>邀請設定</h3>
        <label>邀請獎勵點數<input id="refReward" type="number" value="${s.referralReward}"></label>
        <label>分享者上限人數<input id="refCap" type="number" value="${s.referralCap}"></label>
        <label>官方代碼<input id="offCode" value="${esc(s.officialCode)}"></label>
        <label>官方代碼可用次數<input id="offLimit" type="number" value="${s.officialCodeLimit}"></label>
        <p class="hint">官方代碼已使用 ${s.officialCodeUsed} 次。</p>
        <h3>免費賺點數獎勵</h3>
        <label>每日簽到點數<input id="rwCheckin" type="number" value="${s.rewards.checkin}"></label>
        <label>連續第 7 天加碼點數<input id="rwBonus" type="number" value="${s.rewards.checkinStreakBonus}"></label>
        <label>每日任務對話則數<input id="rwDailyTarget" type="number" value="${s.rewards.dailyChatTarget}"></label>
        <label>每日任務獎勵點數<input id="rwDailyReward" type="number" value="${s.rewards.dailyChatReward}"></label>
        <label>新手任務：第一次對話<input id="rwNewChat" type="number" value="${s.rewards.newcomerFirstChat}"></label>
        <label>新手任務：確認暱稱／AI 名稱<input id="rwNewProfile" type="number" value="${s.rewards.newcomerProfile}"></label>
        <label>新手任務：複製分享代碼<input id="rwNewCopy" type="number" value="${s.rewards.newcomerCopyCode}"></label>
        <button class="primary" id="saveSettings">儲存設定</button>`;
      $('saveSettings').onclick = async () => {
        const settings = {
          plans: s.plans.map((p, i) => ({ price: Number($('price-' + i).value), monthlyPoints: $('mp-' + i).value === '' ? null : Number($('mp-' + i).value) })),
          modelCosts: Object.fromEntries(Object.keys(s.modelCosts).map(k => [k, Number($('cost-' + k).value)])),
          referralReward: Number($('refReward').value), referralCap: Number($('refCap').value),
          officialCode: $('offCode').value, officialCodeLimit: Number($('offLimit').value),
          rewards: {
            checkin: Number($('rwCheckin').value), checkinStreakBonus: Number($('rwBonus').value),
            dailyChatTarget: Number($('rwDailyTarget').value), dailyChatReward: Number($('rwDailyReward').value),
            newcomerFirstChat: Number($('rwNewChat').value), newcomerProfile: Number($('rwNewProfile').value),
            newcomerCopyCode: Number($('rwNewCopy').value),
          },
        };
        await api('/api/admin/settings/update', { settings }, true);
        alert('已儲存，會員方案頁立即更新'); loadPlans();
      };
    } else if (tab === 'email') {
      const r = await api('/api/admin/email', null, true);
      const chRow = c => `<div class="item"><span>${esc(c.name)}：${c.configured ? '已設定' : (c.enabled ? '未設定' : '已停用')}</span><span>今日已寄 ${c.sentToday}／${c.limit}，剩約 ${c.remainingEstimate} 封</span></div>`;
      box.innerHTML = `<p>寄信狀態：<b>${r.configured ? '已設定' : '未設定'}</b>。驗證碼依序使用 <b>Brevo（免費 300 封/天）→ Mailjet（免費 200 封/天、6,000 封/月）→ Gmail SMTP（約 500 封/天）→ Google Apps Script（100 封/天）</b>，前一條失敗或額度滿自動換下一條，四條都設定合計約 1,100 封/天。</p>
        ${r.channels.map(chRow).join('')}
        <h3>1. Brevo（免費 300 封/天，不需網域）</h3>
        <ol style="line-height:2">
          <li>到 <a href="https://www.brevo.com" target="_blank" rel="noopener" style="color:#ffb066">brevo.com</a> 免費註冊（新帳號需等審核通過才能寄信）</li>
          <li>左邊 Settings → Senders, domains, IPs → Senders → Add a sender，填寄件 email，到該信箱點驗證連結</li>
          <li>右上角帳號 → SMTP &amp; API → API Keys → Generate a new API key，複製金鑰貼到下面</li>
          <li>注意：用 Gmail 當寄件人時，收件人看到的寄件地址會被改成 @brevosend.com，信件底部有 Brevo 標誌，這是免費版的正常現象</li>
        </ol>
        <label><input type="checkbox" id="brevoEnabled" style="width:auto" ${r.brevo.enabled ? 'checked' : ''}> 啟用 Brevo</label>
        <label>寄件 email（已在 Brevo 驗證的）<input id="brevoSender" value="${esc(r.brevo.senderEmail)}"></label>
        <label>寄件顯示名稱<input id="brevoName" value="${esc(r.brevo.senderName)}"></label>
        <label>Brevo API 金鑰<input id="brevoKey" type="password" placeholder="${r.brevo.hasApiKey ? '已設定，留空不改' : ''}"></label>
        <h3>2. Mailjet（免費 200 封/天、6,000 封/月，不需網域）</h3>
        <ol style="line-height:2">
          <li>到 <a href="https://www.mailjet.com" target="_blank" rel="noopener" style="color:#ffb066">mailjet.com</a> 免費註冊（新帳號可能需等審核通過才能寄信）</li>
          <li>右上角帳號 → Account settings → Senders &amp; Domains → Add a sender address，填寄件 email，到該信箱點驗證連結</li>
          <li>Account settings → REST API → API Key Management，複製 API Key 與 Secret Key 貼到下面（兩把都要，絕對不要外流）</li>
          <li>注意：免費版信件會帶 Mailjet 標誌，這是正常現象</li>
        </ol>
        <label><input type="checkbox" id="mailjetEnabled" style="width:auto" ${r.mailjet.enabled ? 'checked' : ''}> 啟用 Mailjet</label>
        <label>寄件 email（已在 Mailjet 驗證的）<input id="mailjetSender" value="${esc(r.mailjet.senderEmail)}"></label>
        <label>寄件顯示名稱<input id="mailjetName" value="${esc(r.mailjet.senderName)}"></label>
        <label>Mailjet API Key<input id="mailjetApiKey" type="password" placeholder="${r.mailjet.hasApiKey ? '已設定，留空不改' : ''}"></label>
        <label>Mailjet Secret Key<input id="mailjetSecretKey" type="password" placeholder="${r.mailjet.hasSecretKey ? '已設定，留空不改' : ''}"></label>
        <h3>3. Gmail SMTP（免費約 500 封/天）</h3>
        <ol style="line-height:2">
          <li>Gmail 帳號先開啟「兩步驟驗證」（Google 帳戶 → 安全性）</li>
          <li>Google 帳戶 → 安全性 → 應用程式密碼，新增一組（名稱填 PIPI AI），複製 16 碼貼到下面，絕對不要外流</li>
          <li>寄件人會顯示你的 Gmail。有些主機（雲端平台）會封鎖 SMTP 連接埠，測試失敗可改用 587 或只用 Brevo／GAS</li>
        </ol>
        <label><input type="checkbox" id="gmailEnabled" style="width:auto" ${r.gmail.enabled ? 'checked' : ''}> 啟用 Gmail SMTP</label>
        <label>Gmail 帳號<input id="gmailUser" value="${esc(r.gmail.user)}"></label>
        <label>寄件顯示名稱<input id="gmailName" value="${esc(r.gmail.senderName)}"></label>
        <label>連接埠<select id="gmailPort"><option value="465" ${r.gmail.port === 465 ? 'selected' : ''}>465（SSL）</option><option value="587" ${r.gmail.port === 587 ? 'selected' : ''}>587（STARTTLS）</option></select></label>
        <label>應用程式密碼<input id="gmailPw" type="password" placeholder="${r.gmail.hasAppPassword ? '已設定，留空不改' : ''}"></label>
        <h3>4. Google Apps Script（免費 100 封/天）</h3>
        <ol style="line-height:2">
          <li>到 <a href="https://script.google.com" target="_blank" rel="noopener" style="color:#ffb066">Google Apps Script</a> 新增專案，把專案裡的 gas/Code.gs 整段貼上</li>
          <li>左邊齒輪「專案設定」→「指令碼屬性」新增 PIPI_EMAIL_SECRET，值填一組長隨機密鑰（與下面共用密鑰相同）</li>
          <li>「部署」→「新增部署作業」→「網頁應用程式」：執行身分「我」、誰可以存取「任何人」，授權後複製結尾 /exec 的網址貼到下面</li>
        </ol>
        <label><input type="checkbox" id="gasEnabled" style="width:auto" ${r.gas.enabled ? 'checked' : ''}> 啟用 Google Apps Script</label>
        <label>GAS 部署網址（/exec）<input id="gasUrl" value="${esc(r.gas.webhookUrl)}"></label>
        <label>共用密鑰<input id="gasSecret" type="password" placeholder="${r.gas.hasSharedSecret ? '已設定，留空不改' : ''}"></label>
        <button class="primary" id="emailSave">儲存寄信設定</button>
        <p class="hint">金鑰與密碼只存在伺服器，畫面不會顯示明文；也可以改用環境變數（見 README）。</p>
        <h3>寄測試信</h3>
        <label>測試信收件 email<input id="testEmail" type="email"></label>
        <label>測試通道<select id="testChannel"><option value="">自動（依順序）</option><option value="brevo">Brevo</option><option value="mailjet">Mailjet</option><option value="gmail">Gmail SMTP</option><option value="gas">Google Apps Script</option></select></label>
        <button class="primary" id="sendTest">寄送測試信</button><p class="error" id="testResult"></p>`;
      $('emailSave').onclick = async () => {
        await api('/api/admin/email/update', {
          brevo: { enabled: $('brevoEnabled').checked, senderEmail: $('brevoSender').value, senderName: $('brevoName').value, apiKey: $('brevoKey').value },
          mailjet: { enabled: $('mailjetEnabled').checked, senderEmail: $('mailjetSender').value, senderName: $('mailjetName').value, apiKey: $('mailjetApiKey').value, secretKey: $('mailjetSecretKey').value },
          gmail: { enabled: $('gmailEnabled').checked, user: $('gmailUser').value, senderName: $('gmailName').value, port: Number($('gmailPort').value), appPassword: $('gmailPw').value },
          gas: { enabled: $('gasEnabled').checked, webhookUrl: $('gasUrl').value, sharedSecret: $('gasSecret').value },
        }, true);
        alert('寄信設定已儲存'); renderAdmin('email');
      };
      $('sendTest').onclick = async () => {
        try {
          const r2 = await api('/api/admin/email/test', { to: $('testEmail').value, channel: $('testChannel').value || undefined }, true);
          $('testResult').style.color = '#9fe08a';
          $('testResult').textContent = '測試信已用 ' + r2.channelName + ' 寄出，請去信箱確認。';
        } catch (e) { $('testResult').style.color = ''; $('testResult').textContent = e.message; }
      };
    } else if (tab === 'payment') {
      const r = await api('/api/admin/payment', null, true);
      box.innerHTML = `
        <p>金流狀態：<b>${r.configured ? '已設定（' + (r.provider === 'newebpay' ? '藍新' : '綠界') + '／' + (r.env === 'production' ? '正式' : '測試') + '）' : '未啟用，付款維持待付款說明'}</b></p>
        <label>啟用金流<select id="payProvider">
          <option value="none" ${r.provider === 'none' ? 'selected' : ''}>未啟用</option>
          <option value="newebpay" ${r.provider === 'newebpay' ? 'selected' : ''}>藍新 NewebPay</option>
          <option value="ecpay" ${r.provider === 'ecpay' ? 'selected' : ''}>綠界 ECPay</option></select></label>
        <label>環境<select id="payEnv">
          <option value="test" ${r.env === 'test' ? 'selected' : ''}>測試環境</option>
          <option value="production" ${r.env === 'production' ? 'selected' : ''}>正式環境</option></select></label>
        <label>公開網址（callback 用）<input id="payBase" value="${esc(r.publicBaseUrl)}" placeholder="https://你的網域"></label>
        <h3>藍新 NewebPay</h3>
        <label>商店代號<input id="npMid" value="${esc(r.newebpay.merchantId)}"></label>
        <label>HashKey（32字元）<input id="npKey" type="password" placeholder="${r.newebpay.hasHashKey ? '已設定，留空不改' : ''}"></label>
        <label>HashIV（16字元）<input id="npIv" type="password" placeholder="${r.newebpay.hasHashIv ? '已設定，留空不改' : ''}"></label>
        <h3>綠界 ECPay</h3>
        <label>特店編號<input id="ecMid" value="${esc(r.ecpay.merchantId)}"></label>
        <label>HashKey<input id="ecKey" type="password" placeholder="${r.ecpay.hasHashKey ? '已設定，留空不改' : ''}"></label>
        <label>HashIV<input id="ecIv" type="password" placeholder="${r.ecpay.hasHashIv ? '已設定，留空不改' : ''}"></label>
        <button class="primary" id="paySave">儲存金流設定</button>
        <p class="hint">金鑰只存在伺服器，畫面不會顯示明文。申請資格與步驟見 README 金流章節。</p>
        <h3>最近訂單</h3>
        ${r.recentOrders.map(o => `<div class="item"><span>${esc(o.orderNo)} ${esc(o.nickname)} ${esc(o.provider)} NT$${o.amount} ${esc(o.status)}</span><small>${new Date(o.createdAt).toLocaleString('zh-TW')}</small></div>`).join('') || '<p class="hint">尚無訂單</p>'}`;
      $('paySave').onclick = async () => {
        const r2 = await api('/api/admin/payment/update', {
          provider: $('payProvider').value, env: $('payEnv').value, publicBaseUrl: $('payBase').value,
          newebpay: { merchantId: $('npMid').value, hashKey: $('npKey').value, hashIv: $('npIv').value },
          ecpay: { merchantId: $('ecMid').value, hashKey: $('ecKey').value, hashIv: $('ecIv').value },
        }, true);
        alert(r2.configured ? '金流已設定完成' : '已儲存（尚未完整設定，付款維持待付款）');
        renderAdmin('payment');
      };
    } else if (tab === 'logs') {
      const r = await api('/api/admin/logs', null, true);
      box.innerHTML = `<h3>後台紀錄（調階／退款／改價／訂閱）</h3>
        ${r.adminLogs.map(l => `<div class="item"><span>${esc(l.detail)}</span><small>${new Date(l.at).toLocaleString('zh-TW')}</small></div>`).join('') || '<p class="hint">尚無紀錄</p>'}
        <h3>點數紀錄</h3>
        ${r.pointTransactions.slice(0, 50).map(t => `<div class="item"><span>${esc(t.nickname)}：${esc(t.note)}</span><b class="${t.amount >= 0 ? 'pos' : 'neg'}">${t.amount >= 0 ? '+' : ''}${fmt(t.amount)}</b></div>`).join('') || '<p class="hint">尚無紀錄</p>'}
        <h3>邀請紀錄</h3>
        ${r.referrals.map(x => `<div class="item"><span>${x.type === 'official' ? '官方代碼' : esc(x.sharer) + ' 邀請'} → ${esc(x.invitee)}</span><small>${new Date(x.at).toLocaleString('zh-TW')}</small></div>`).join('') || '<p class="hint">尚無紀錄</p>'}`;
    } else if (tab === 'account') {
      box.innerHTML = `<h3>更改總管理員密碼</h3>
        <label>目前密碼<input id="curPw" type="password"></label>
        <label>新密碼（至少 8 個字）<input id="newPw" type="password"></label>
        <button class="primary" id="changePw">更改密碼</button><p class="error" id="pwResult"></p>`;
      $('changePw').onclick = async () => {
        try {
          const r = await api('/api/admin/change-password', { currentPassword: $('curPw').value, newPassword: $('newPw').value }, true);
          adminToken = r.token; sessionStorage.setItem('pipi_admin_token', adminToken);
          $('pwResult').style.color = '#9fe08a'; $('pwResult').textContent = '密碼已更改，其他裝置的後台登入已失效。';
        } catch (e) { $('pwResult').style.color = ''; $('pwResult').textContent = e.message; }
      };
    }
  } catch (e) { box.innerHTML = '<p class="error">' + esc(e.message) + '</p>'; }
}

/* ---------- init ---------- */
(async () => {
  await loadPlans();
  if (token) { try { await afterLogin(); } catch { token = ''; localStorage.removeItem('pipi_token'); } }
})();
