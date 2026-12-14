// 畫面層：只透過「通訊介面」和外界溝通，不知道背後是本機版還是 Supabase 版。
// 見 docs/architecture.md 第 4、5、6 節。
// 安全規則：使用者的內容（代號、訊息）一律用 textContent，不使用 innerHTML。

import { createTransport } from './transport/index.js';

const NAME_MAX = 12;
const BODY_MAX = 500;
const LEAVE_GRACE_MS = 3000;   // 名單少了人，等這麼久才顯示「離開」
const GROUP_GAP_MS = 5 * 60 * 1000;
const TYPING_SHOW_MS = 3000;
const TYPING_SEND_EVERY_MS = 2000;
const NAME_KEY = 'anon-chat:last-name';
const BASE_TITLE = '匿名聊天室';

const $ = (id) => document.getElementById(id);
const els = {
  loginScreen: $('login-screen'), loginForm: $('login-form'), nameInput: $('name-input'),
  loginError: $('login-error'), loginButton: $('login-button'),
  chatScreen: $('chat-screen'), onlineToggle: $('online-toggle'), onlineCount: $('online-count'),
  onlineCountSide: $('online-count-side'), onlinePanel: $('online-panel'), onlineList: $('online-list'),
  leaveButton: $('leave-button'), connBanner: $('conn-banner'), messagesWrap: document.querySelector('.messages-wrap'),
  messages: $('messages'), typing: $('typing'), sendForm: $('send-form'), msgInput: $('msg-input'),
  sendButton: $('send-button'), sendError: $('send-error'), charCount: $('char-count'),
};

const isTouch = window.matchMedia('(pointer: coarse)').matches;

// ---------- 狀態 ----------
let transport = null;
let me = null;                 // 自己的代號
let connected = false;
let seenIds = new Set();
let maxId = 0;
let lastRendered = null;       // { kind:'msg', name, time } 或 { kind:'sys' }
let lastDateKey = null;
let onlineNames = new Map();   // 小寫代號 -> 顯示用代號
let presenceReady = false;
let leaveTimers = new Map();   // 小寫代號 -> timer
let recentlyByed = new Set();
let typingTimers = new Map();
let lastTypingSent = 0;
let unread = 0;
let unreadMention = false;

// ---------- 小工具 ----------
export function normalizeName(raw) {
  return String(raw ?? '').trim();
}
function charLen(s) { return Array.from(s).length; }
function nameKey(name) { return name.toLowerCase(); }

export function validateName(name) {
  if (!name) return '請輸入代號';
  if (charLen(name) > NAME_MAX) return `代號最多 ${NAME_MAX} 個字`;
  return null;
}

function hueOf(name) {
  let h = 0;
  for (const ch of nameKey(name)) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function pad(n) { return String(n).padStart(2, '0'); }
function hhmm(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function dateKey(d) { return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }
function dateLabel(d) {
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (dateKey(d) === dateKey(today)) return '今天';
  if (dateKey(d) === dateKey(y)) return '昨天';
  const base = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === today.getFullYear() ? base : `${d.getFullYear()}年${base}`;
}

function isMention(body) {
  if (!me) return false;
  return body.toLowerCase().includes('@' + nameKey(me));
}

function nearBottom() {
  const w = els.messagesWrap;
  return w.scrollHeight - w.scrollTop - w.clientHeight < 80;
}
function scrollToBottom() { els.messagesWrap.scrollTop = els.messagesWrap.scrollHeight; }

// ---------- 訊息畫面 ----------
function addDateSepIfNeeded(d) {
  const k = dateKey(d);
  if (k === lastDateKey) return;
  lastDateKey = k;
  const li = document.createElement('li');
  li.className = 'date-sep';
  li.textContent = dateLabel(d);
  els.messages.append(li);
  lastRendered = { kind: 'sep' };
}

function addSystem(text) {
  const stick = nearBottom();
  addDateSepIfNeeded(new Date());
  const li = document.createElement('li');
  li.className = 'sys';
  li.textContent = `· ${text} ·`;
  els.messages.append(li);
  lastRendered = { kind: 'sys' };
  if (stick) scrollToBottom();
}

// 收到的訊息先檢查格式才顯示
function isValidRow(row) {
  return row && Number.isFinite(Number(row.id)) && typeof row.name === 'string' && typeof row.body === 'string'
    && row.name.length > 0 && row.body.length > 0 && !Number.isNaN(Date.parse(row.created_at));
}

function renderMessage(row, { fromHistory = false } = {}) {
  if (!isValidRow(row)) return;
  const id = Number(row.id);
  if (seenIds.has(id)) return;
  seenIds.add(id);
  if (id > maxId) maxId = id;

  const name = row.name.slice(0, 40);
  const body = row.body.slice(0, BODY_MAX * 2);
  const time = new Date(row.created_at);
  const mine = me && nameKey(name) === nameKey(me);
  const mention = !mine && isMention(body);
  const stick = mine || nearBottom();

  addDateSepIfNeeded(time);
  const cont = lastRendered?.kind === 'msg' && nameKey(lastRendered.name) === nameKey(name)
    && time - lastRendered.time < GROUP_GAP_MS;

  const li = document.createElement('li');
  li.className = 'msg' + (mine ? ' mine' : '') + (cont ? ' cont' : '') + (mention ? ' mention' : '');
  li.style.setProperty('--h', hueOf(name));
  li.dataset.id = id;

  if (!mine && !cont) {
    const head = document.createElement('div');
    head.className = 'msg-head';
    const n = document.createElement('span');
    n.className = 'msg-name';
    n.textContent = name;
    const t = document.createElement('time');
    t.className = 'msg-time';
    t.dateTime = time.toISOString();
    t.textContent = hhmm(time);
    head.append(n, t);
    if (mention) {
      const tag = document.createElement('span');
      tag.className = 'mention-tag';
      tag.textContent = '提及你';
      head.append(tag);
    }
    li.append(head);
  }

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = body;             // 純文字，絕不當 HTML
  bubble.title = hhmm(time);
  li.append(bubble);

  if (mine && !cont) {
    const t = document.createElement('time');
    t.className = 'mine-time';
    t.dateTime = time.toISOString();
    t.textContent = hhmm(time);
    li.append(t);
  }

  els.messages.append(li);
  lastRendered = { kind: 'msg', name, time };
  if (stick) scrollToBottom();

  if (!fromHistory && !mine && document.hidden) {
    unread += 1;
    if (mention) unreadMention = true;
    updateTitle();
  }
  if (!mine) clearTyping(name);
}

// 新增功能 A：分頁標題顯示未讀數
function updateTitle() {
  if (unread > 0) document.title = `(${unread}${unreadMention ? '·@' : ''}) ${BASE_TITLE}`;
  else document.title = BASE_TITLE;
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { unread = 0; unreadMention = false; updateTitle(); }
});

// ---------- 線上名單與進出提示 ----------
function handlePresence(list) {
  const next = new Map();
  for (const p of list) {
    const n = normalizeName(p.name);
    if (n) next.set(nameKey(n), n);
  }

  if (presenceReady) {
    for (const [k, n] of next) {
      if (onlineNames.has(k)) continue;
      if (leaveTimers.has(k)) { clearTimeout(leaveTimers.get(k)); leaveTimers.delete(k); continue; }
      if (me && k === nameKey(me)) continue;
      recentlyByed.delete(k);
      addSystem(`${n} 加入了聊天室`);
    }
    for (const [k, n] of onlineNames) {
      if (next.has(k) || leaveTimers.has(k)) continue;
      if (recentlyByed.has(k)) { recentlyByed.delete(k); continue; }
      leaveTimers.set(k, setTimeout(() => {
        leaveTimers.delete(k);
        if (!onlineNames.has(k)) addSystem(`${n} 離開了聊天室`);
      }, LEAVE_GRACE_MS));
    }
  }
  onlineNames = next;
  presenceReady = true;
  renderOnline();
}

function handleBye(name) {
  const n = normalizeName(name);
  if (!n || (me && nameKey(n) === nameKey(me))) return;
  const k = nameKey(n);
  if (recentlyByed.has(k)) return;
  recentlyByed.add(k);
  if (leaveTimers.has(k)) { clearTimeout(leaveTimers.get(k)); leaveTimers.delete(k); }
  clearTyping(n);
  addSystem(`${n} 離開了聊天室`);
}

function renderOnline() {
  const names = [...onlineNames.values()].sort((a, b) => {
    if (me && nameKey(a) === nameKey(me)) return -1;
    if (me && nameKey(b) === nameKey(me)) return 1;
    return a.localeCompare(b, 'zh-Hant');
  });
  els.onlineCount.textContent = names.length;
  els.onlineCountSide.textContent = names.length;
  els.onlineList.replaceChildren(...names.map((n) => {
    const li = document.createElement('li');
    li.style.setProperty('--h', hueOf(n));
    const dot = document.createElement('span'); dot.className = 'dot';
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = n;
    li.append(dot, nm);
    if (me && nameKey(n) === nameKey(me)) {
      const you = document.createElement('span'); you.className = 'you'; you.textContent = '（你）';
      li.append(you);
    } else {
      // 新增功能 A：點名單插入 @代號
      li.className = 'other';
      li.title = '點一下 @ 他';
      li.addEventListener('click', () => insertMention(n));
    }
    return li;
  }));
}

function insertMention(n) {
  const input = els.msgInput;
  const add = `@${n} `;
  const v = input.value;
  input.value = (v && !v.endsWith(' ') && !v.endsWith('\n') ? v + ' ' : v) + add;
  input.focus();
  onInput();
  els.onlinePanel.classList.remove('open');
  els.onlineToggle.setAttribute('aria-expanded', 'false');
}

// ---------- 正在輸入（新增功能 B） ----------
function renderTyping() {
  const names = [...typingTimers.keys()];
  if (names.length === 0) els.typing.textContent = '';
  else if (names.length <= 2) els.typing.textContent = `${names.join('、')} 正在輸入…`;
  else els.typing.textContent = `${names.length} 個人正在輸入…`;
}
function handleTyping(name) {
  const n = normalizeName(name).slice(0, NAME_MAX * 2);
  if (!n || (me && nameKey(n) === nameKey(me))) return;
  clearTimeout(typingTimers.get(n));
  typingTimers.set(n, setTimeout(() => { typingTimers.delete(n); renderTyping(); }, TYPING_SHOW_MS));
  renderTyping();
}
function clearTyping(name) {
  for (const k of typingTimers.keys()) {
    if (nameKey(k) === nameKey(name)) { clearTimeout(typingTimers.get(k)); typingTimers.delete(k); }
  }
  renderTyping();
}

// ---------- 連線狀態 ----------
async function handleStatus(status) {
  if (status === 'online') {
    const wasDown = !connected;
    connected = true;
    els.connBanner.hidden = true;
    setComposerEnabled(true);
    if (wasDown && transport && maxId > 0) {
      try {
        const rows = await transport.loadSince(maxId);
        rows.forEach((r) => renderMessage(r));
      } catch { /* 下次重連再補 */ }
    }
  } else {
    connected = false;
    els.connBanner.hidden = false;
    setComposerEnabled(false);   // 已經打的字會保留
  }
}

function setComposerEnabled(on) {
  els.msgInput.disabled = !on;
  els.sendButton.disabled = !on || !els.msgInput.value.trim();
}

// ---------- 進入 / 離開 ----------
function resetChatState() {
  seenIds = new Set(); maxId = 0; lastRendered = null; lastDateKey = null;
  onlineNames = new Map(); presenceReady = false;
  leaveTimers.forEach(clearTimeout); leaveTimers = new Map();
  recentlyByed = new Set();
  typingTimers.forEach(clearTimeout); typingTimers = new Map();
  unread = 0; unreadMention = false; updateTitle();
  els.messages.replaceChildren();
  els.typing.textContent = '';
  els.sendError.textContent = '';
}

async function enter(event) {
  event.preventDefault();
  const name = normalizeName(els.nameInput.value);
  const err = validateName(name);
  if (err) { els.loginError.textContent = err; return; }
  els.loginError.textContent = '';
  els.loginButton.disabled = true;
  els.loginButton.textContent = '連線中…';

  resetChatState();
  me = name;
  try {
    const result = await transport.join(name);
    if (!result.ok) {
      me = null;
      els.loginError.textContent = result.reason === 'taken'
        ? '這個代號已經有人用了，請換一個'
        : '連不上聊天室，請稍後再試';
      return;
    }
    try { localStorage.setItem(NAME_KEY, name); } catch { /* 無痕模式可能不能存 */ }

    els.loginScreen.hidden = true;
    els.chatScreen.hidden = false;
    connected = true;
    els.connBanner.hidden = true;
    setComposerEnabled(true);

    const history = await transport.loadHistory().catch(() => []);
    history.forEach((r) => renderMessage(r, { fromHistory: true }));
    addSystem('你已加入聊天室');
    scrollToBottom();
    if (!isTouch) els.msgInput.focus();
  } catch (e) {
    console.error(e);
    me = null;
    els.loginError.textContent = '連不上聊天室，請稍後再試';
  } finally {
    els.loginButton.disabled = false;
    els.loginButton.textContent = '進入聊天室';
  }
}

async function leave() {
  try { await transport.leave(); } catch { /* 忽略 */ }
  me = null;
  connected = false;
  els.chatScreen.hidden = true;
  els.loginScreen.hidden = false;
  els.onlinePanel.classList.remove('open');
  els.nameInput.focus();
}

// ---------- 送出 ----------
function onInput() {
  const len = charLen(els.msgInput.value);
  els.charCount.textContent = `${len}/${BODY_MAX}`;
  els.sendButton.disabled = !connected || !els.msgInput.value.trim();
  els.msgInput.style.height = 'auto';
  els.msgInput.style.height = Math.min(els.msgInput.scrollHeight + 2, 140) + 'px';
  if (els.msgInput.value.trim() && connected && Date.now() - lastTypingSent > TYPING_SEND_EVERY_MS) {
    lastTypingSent = Date.now();
    transport.typing();
  }
}

let sending = false;
async function send(event) {
  event?.preventDefault();
  if (sending || !connected) return;
  const body = els.msgInput.value.trim();
  if (!body) return;
  if (charLen(body) > BODY_MAX) { els.sendError.textContent = `訊息最多 ${BODY_MAX} 字`; return; }
  sending = true;
  els.sendButton.disabled = true;
  try {
    const res = await transport.send(body);
    if (res.ok) {
      els.msgInput.value = '';
      els.sendError.textContent = '';
      lastTypingSent = 0;
      onInput();
      if (res.row) renderMessage(res.row);
    } else if (res.reason === 'rate_limited') {
      els.sendError.textContent = '送太快了，請稍等幾秒';
    } else {
      els.sendError.textContent = '送出失敗，請再試一次';
    }
  } finally {
    sending = false;
    els.sendButton.disabled = !connected || !els.msgInput.value.trim();
  }
}

// ---------- 事件綁定 ----------
els.loginForm.addEventListener('submit', enter);
els.leaveButton.addEventListener('click', leave);
els.sendForm.addEventListener('submit', send);
els.msgInput.addEventListener('input', onInput);
els.msgInput.addEventListener('keydown', (e) => {
  // 電腦：Enter 送出、Shift+Enter 換行；手機：Enter 換行，用按鈕送出
  if (e.key === 'Enter' && !e.shiftKey && !isTouch && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    send();
  }
});
els.onlineToggle.addEventListener('click', () => {
  if (window.matchMedia('(min-width: 768px)').matches) return;
  const open = els.onlinePanel.classList.toggle('open');
  els.onlineToggle.setAttribute('aria-expanded', String(open));
});
window.addEventListener('offline', () => { if (me) handleStatus('reconnecting'); });
window.addEventListener('pagehide', () => { if (me) transport.bye(); });

// ---------- 啟動 ----------
async function start() {
  transport = await createTransport({
    onMessage: (row) => renderMessage(row),
    onPresence: handlePresence,
    onTyping: handleTyping,
    onBye: handleBye,
    onStatus: (s) => { if (me) handleStatus(s); },
  });
  if (transport.mode === 'local') {
    document.querySelectorAll('[data-mode-badge]').forEach((b) => { b.hidden = false; });
  }
  try {
    const last = localStorage.getItem(NAME_KEY);
    if (last) els.nameInput.value = last;
  } catch { /* 忽略 */ }
  els.nameInput.focus();
}
start();
