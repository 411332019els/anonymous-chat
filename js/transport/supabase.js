// 階段二的通訊：Supabase Realtime（Presence、Broadcast、Postgres Changes）+ Database。
// 介面和 local.js 完全一樣，見 docs/architecture.md 第 4、5、6 節。

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const ROOM = 'room:lobby';
const TABLE = 'messages';
const HISTORY = 50;
const FIRST_SYNC_WAIT_MS = 1500;
const SUBSCRIBE_TIMEOUT_MS = 10000;

export function createSupabaseTransport(config, h) {
  const sb = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 10 } },
  });
  const key = crypto.randomUUID();
  let channel = null;
  let me = null;               // { name, online_at }
  let leaving = false;

  function presenceList() {
    if (!channel) return [];
    const state = channel.presenceState();
    const list = [];
    for (const [k, metas] of Object.entries(state)) {
      const m = metas[0];
      if (m && typeof m.name === 'string') list.push({ key: k, name: m.name, online_at: Number(m.online_at) || 0 });
    }
    return list;
  }

  function sameNameOthers(name) {
    const n = name.toLowerCase();
    return presenceList().filter((p) => p.key !== key && p.name.trim().toLowerCase() === n);
  }

  return {
    mode: 'supabase',

    join(name) {
      leaving = false;
      me = { name, online_at: Date.now() };
      channel = sb.channel(ROOM, {
        config: { presence: { key }, broadcast: { self: false } },
      });

      let firstSyncDone;
      const firstSync = new Promise((r) => { firstSyncDone = r; });

      channel
        .on('presence', { event: 'sync' }, () => {
          firstSyncDone();
          h.onPresence(presenceList());
        })
        .on('broadcast', { event: 'typing' }, ({ payload }) => h.onTyping(String(payload?.name ?? '')))
        .on('broadcast', { event: 'bye' }, ({ payload }) => h.onBye(String(payload?.name ?? '')))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: TABLE }, ({ new: row }) => h.onMessage(row));

      return new Promise((resolve) => {
        let settled = false;
        const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
        const timer = setTimeout(() => {
          finish({ ok: false, reason: 'timeout' });
          sb.removeChannel(channel);
          channel = null;
        }, SUBSCRIBE_TIMEOUT_MS);

        channel.subscribe(async (status) => {
          if (leaving) return;
          if (status === 'SUBSCRIBED') {
            if (!settled) {
              // 第一次連上：先看名單，代號被用了就不登記
              await Promise.race([firstSync, new Promise((r) => setTimeout(r, FIRST_SYNC_WAIT_MS))]);
              clearTimeout(timer);
              if (sameNameOthers(name).length > 0) {
                leaving = true;
                await sb.removeChannel(channel);
                channel = null;
                me = null;
                finish({ ok: false, reason: 'taken' });
                return;
              }
              await channel.track(me);
              // 兩個人幾乎同時用同一個代號：比較誰先，晚到的退出
              await new Promise((r) => setTimeout(r, 400));
              const rival = sameNameOthers(name).find((p) => p.online_at < me.online_at
                || (p.online_at === me.online_at && p.key < key));
              if (rival) {
                leaving = true;
                await channel.untrack();
                await sb.removeChannel(channel);
                channel = null;
                me = null;
                finish({ ok: false, reason: 'taken' });
                return;
              }
              finish({ ok: true });
              h.onStatus('online');
            } else {
              // 斷線後重新連上：重新登記自己，畫面層會補漏掉的訊息
              if (me) await channel.track(me);
              h.onStatus('online');
            }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (settled) h.onStatus('reconnecting');
          }
        });
      });
    },

    async loadHistory() {
      const { data, error } = await sb.from(TABLE)
        .select('id, name, body, created_at')
        .order('id', { ascending: false })
        .limit(HISTORY);
      if (error) throw error;
      return data.reverse();
    },

    async loadSince(id) {
      const { data, error } = await sb.from(TABLE)
        .select('id, name, body, created_at')
        .gt('id', id)
        .order('id', { ascending: true })
        .limit(200);
      if (error) throw error;
      return data;
    },

    async send(body) {
      if (!me) return { ok: false, reason: 'not_joined' };
      const { data, error } = await sb.from(TABLE)
        .insert({ name: me.name, body })
        .select('id, name, body, created_at')
        .single();
      if (error) {
        const text = `${error.message ?? ''} ${error.details ?? ''} ${error.hint ?? ''}`;
        return { ok: false, reason: text.includes('rate_limited') ? 'rate_limited' : 'error' };
      }
      return { ok: true, row: data };
    },

    typing() {
      if (me && channel) channel.send({ type: 'broadcast', event: 'typing', payload: { name: me.name } });
    },

    bye() {
      if (me && channel) channel.send({ type: 'broadcast', event: 'bye', payload: { name: me.name } });
    },

    async leave() {
      if (!channel) { me = null; return; }
      leaving = true;
      try {
        if (me) await channel.send({ type: 'broadcast', event: 'bye', payload: { name: me.name } });
        await channel.untrack();
      } finally {
        await sb.removeChannel(channel);
        channel = null;
        me = null;
      }
    },
  };
}
