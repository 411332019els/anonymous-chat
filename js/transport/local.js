// 階段一的通訊：BroadcastChannel（同一個瀏覽器的分頁互通）+ localStorage（保存最近訊息）。
// 介面和 supabase.js 完全一樣，見 docs/architecture.md 第 4、5 節。

const CHANNEL = 'anon-chat:room:lobby';
const STORE_KEY = 'anon-chat:local-messages';
const KEEP = 200;
const HISTORY = 50;
const HEARTBEAT_MS = 2000;
const EXPIRE_MS = 6000;

export function createLocalTransport(h) {
  const key = crypto.randomUUID();
  const bc = new BroadcastChannel(CHANNEL);
  const peers = new Map();       // key -> { name, online_at, seen }
  let me = null;                  // { name, online_at }
  let heartbeat = null;
  let sweeper = null;

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
  }
  function save(list) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(-KEEP))); } catch { /* 忽略 */ }
  }
  function emitPresence() {
    const list = [...peers.entries()].map(([k, p]) => ({ key: k, name: p.name, online_at: p.online_at }));
    if (me) list.push({ key, name: me.name, online_at: me.online_at });
    h.onPresence(list);
  }
  function post(type, payload = {}) { bc.postMessage({ type, from: key, ...payload }); }

  bc.onmessage = ({ data }) => {
    if (!data || data.from === key) return;
    switch (data.type) {
      case 'who':
        if (me) post('here', { name: me.name, online_at: me.online_at });
        break;
      case 'here': {
        const isNew = !peers.has(data.from);
        peers.set(data.from, { name: String(data.name), online_at: data.online_at, seen: Date.now() });
        if (me && isNew) emitPresence();
        break;
      }
      case 'bye':
        if (peers.delete(data.from) && me) {
          h.onBye(String(data.name));
          emitPresence();
        }
        break;
      case 'message':
        if (me) h.onMessage(data.row);
        break;
      case 'typing':
        if (me) h.onTyping(String(data.name));
        break;
    }
  };

  function sweep() {
    let changed = false;
    for (const [k, p] of peers) {
      if (Date.now() - p.seen > EXPIRE_MS) { peers.delete(k); changed = true; }
    }
    if (changed && me) emitPresence();
  }

  return {
    mode: 'local',

    async join(name) {
      peers.clear();
      post('who');
      await new Promise((r) => setTimeout(r, 400));
      h.onPresence([...peers.entries()].map(([k, p]) => ({ key: k, ...p })));
      const taken = [...peers.values()].some((p) => p.name.toLowerCase() === name.toLowerCase());
      if (taken) return { ok: false, reason: 'taken' };
      me = { name, online_at: Date.now() };
      post('here', me);
      heartbeat = setInterval(() => { post('here', me); }, HEARTBEAT_MS);
      sweeper = setInterval(sweep, 1000);
      emitPresence();
      h.onStatus('online');
      return { ok: true };
    },

    async loadHistory() { return load().slice(-HISTORY); },

    async loadSince(id) { return load().filter((r) => r.id > id); },

    async send(body) {
      const list = load();
      const last = list.length ? list[list.length - 1].id : 0;
      const row = { id: Math.max(Date.now(), last + 1), name: me.name, body, created_at: new Date().toISOString() };
      list.push(row);
      save(list);
      post('message', { row });
      return { ok: true, row };
    },

    typing() { if (me) post('typing', { name: me.name }); },

    bye() { if (me) post('bye', { name: me.name }); },

    async leave() {
      if (me) post('bye', { name: me.name });
      me = null;
      clearInterval(heartbeat);
      clearInterval(sweeper);
      peers.clear();
    },
  };
}
