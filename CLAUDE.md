# CLAUDE.md

這是一個不用登入的匿名聊天室，網頁放在 GitHub Pages，即時傳訊用 Supabase。

- 開始任何工作前，先讀 `docs/architecture.md`。
- 目前在「階段二」：通訊用 `js/transport/supabase.js`；沒有 `js/config.js` 時自動退回 `js/transport/local.js`（本機示範模式）。資料庫設定在 `supabase/schema.sql`。
- 不可以把金鑰檔案（`js/config.js`、`.env`）commit 進 git；任何地方都不可以出現 Supabase 的 secret key / service_role key / 資料庫密碼。
- 使用者的內容（代號、訊息）一律用 `textContent` 顯示，不可以用 `innerHTML`。
