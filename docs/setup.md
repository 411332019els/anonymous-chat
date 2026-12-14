# 設定步驟（GitHub + Supabase）

不使用 Supabase CLI，全部在網頁上操作。

## A. Supabase

1. 到 <https://supabase.com> → 用 GitHub 登入 → **New project**。
   - Name：`anonymous-chat`
   - Database Password：按 Generate，存進自己的密碼管理器（這個專案用不到，但**不要貼到任何地方**）
   - Region：選 **Northeast Asia (Tokyo)** 或 **Southeast Asia (Singapore)**（離台灣近）
   - 方案：Free
2. 等專案建立完成（約 1～2 分鐘）。
3. 左側 **SQL Editor** → **New query** → 把 repo 裡 `supabase/schema.sql` 整份貼上 → **Run**。看到 `Success. No rows returned` 就好。
4. 左側 **Database → Publications** → `supabase_realtime`：確認 `messages` 是開啟的（上一步已經自動加入）。
5. 左側 **Realtime → Settings**：確認 **Allow public access** 是開啟的（線上名單、正在輸入需要它）。
6. 拿金鑰：左上角專案名稱旁的 **Connect** 按鈕，或 **Project Settings → API Keys**：
   - **Project URL**：`https://xxxx.supabase.co` → 可以用
   - **Publishable key**：`sb_publishable_...` → 可以用
   - **Secret key**：`sb_secret_...` → **不要複製、不要貼到任何地方**
   - 如果只看到舊版的 `anon` 和 `service_role`：用 `anon`，**不要用** `service_role`

## B. 本機測試（可略過）

1. 把 `js/config.example.js` 複製成 `js/config.js`，填入 Project URL 和 publishable key。
2. 在 repo 資料夾執行 `python3 -m http.server 8000`（Windows：`py -m http.server 8000`）。
3. 打開 <http://localhost:8000>，再開一個無痕視窗，用兩個代號互傳。
4. `git status` 確認**看不到** `js/config.js`（它在 `.gitignore` 裡）。

## C. GitHub

1. repo → **Settings → Secrets and variables → Actions → New repository secret**，新增兩個：
   - `SUPABASE_URL` = Project URL
   - `SUPABASE_PUBLISHABLE_KEY` = publishable key（`sb_publishable_...`）
2. repo → **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。
3. **Actions** 分頁 → 最新一次 `Deploy to GitHub Pages` → 如果是紅色，按 **Re-run all jobs**；之後每次 push 都會自動部署。
4. 打開 `https://<你的 GitHub 帳號>.github.io/anonymous-chat/`，「本機示範模式」標籤消失就代表接上 Supabase 了。

## D. 交作業前檢查

- Supabase 專案是開啟的（閒置一週會被暫停，到 Supabase 網頁按 **Restore**）。
- `git grep -n "sb_secret_\|service_role"` 沒有結果。
- 用電腦和手機同時打開網址互傳。
