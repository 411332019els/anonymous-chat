-- 匿名聊天室：Supabase 資料庫設定
-- 用法：Supabase 網頁 → SQL Editor → New query → 貼上整份 → Run。
-- 可以重複執行，不會出錯。說明見 docs/architecture.md 第 5、8、9 節。

-- 1. 訊息資料表 -------------------------------------------------------------
create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  name        text        not null,
  body        text        not null,
  created_at  timestamptz not null default now(),
  -- 資料庫強制：代號 1～12 字、訊息 1～500 字（有人繞過前端也擋得到）
  constraint messages_name_len check (char_length(name) between 1 and 12),
  constraint messages_body_len check (char_length(body) between 1 and 500)
);

create index if not exists messages_name_time_idx on public.messages (lower(name), created_at desc);

-- 2. RLS：拿 publishable key 的人只能「讀」和「新增」，不能改、不能刪 ----------
alter table public.messages enable row level security;

drop policy if exists "anyone can read messages" on public.messages;
create policy "anyone can read messages"
  on public.messages for select
  to anon, authenticated
  using (true);

drop policy if exists "anyone can post messages" on public.messages;
create policy "anyone can post messages"
  on public.messages for insert
  to anon, authenticated
  with check (true);

revoke all on public.messages from anon, authenticated;
grant select, insert (name, body) on public.messages to anon, authenticated;

-- 3. 寫入前的伺服器端規則（新增功能 C） ---------------------------------------
--    - 去掉前後空白、時間一律用資料庫時間
--    - 頻率限制：同一個代號 10 秒內最多 5 則，超過就拒絕（rate_limited）
--    - 字詞過濾：清單裡的字換成 ***
create or replace function public.messages_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count int;
  banned text[] := array[
    '幹你娘', '幹您娘', '操你媽', '操你妈', '靠北', '機掰', '雞掰', '王八蛋', '白癡', '智障',
    'fuck', 'shit', 'bitch', 'asshole'
  ];
  w text;
begin
  new.name := btrim(new.name);
  new.body := btrim(new.body);
  new.created_at := now();

  select count(*) into recent_count
  from public.messages
  where lower(name) = lower(new.name)
    and created_at > now() - interval '10 seconds';

  if recent_count >= 5 then
    raise exception 'rate_limited'
      using errcode = 'P0001',
            hint = '同一個代號 10 秒內最多 5 則訊息';
  end if;

  foreach w in array banned loop
    new.body := regexp_replace(new.body, w, '***', 'gi');
  end loop;

  return new;
end;
$$;

drop trigger if exists messages_before_insert on public.messages;
create trigger messages_before_insert
  before insert on public.messages
  for each row execute function public.messages_before_insert();

-- 4. 只保留最近 200 則 -------------------------------------------------------
create or replace function public.messages_keep_latest()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.messages
  where id <= (
    select id from public.messages order by id desc offset 200 limit 1
  );
  return null;
end;
$$;

drop trigger if exists messages_keep_latest on public.messages;
create trigger messages_keep_latest
  after insert on public.messages
  for each statement execute function public.messages_keep_latest();

-- 這兩個函式只給觸發器用，不讓外部直接呼叫
revoke all on function public.messages_before_insert() from public, anon, authenticated;
revoke all on function public.messages_keep_latest()   from public, anon, authenticated;

-- 5. 讓 Realtime 推送新訊息（Postgres Changes） ------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
