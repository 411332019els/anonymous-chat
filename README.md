# 匿名聊天室 anonymous-chat

不用註冊、不用登入，輸入代號就能和所有在線上的人即時聊天。電腦、手機都能用。
網頁放在 GitHub Pages，即時傳訊用 Supabase（Realtime Presence / Broadcast / Postgres Changes + Database）。

- 需求：[docs/requirements.md](docs/requirements.md)
- 架構：[docs/architecture.md](docs/architecture.md)
- 視覺設計：[docs/design.md](docs/design.md)
- 設定步驟：[docs/setup.md](docs/setup.md)
- 資料庫：[supabase/schema.sql](supabase/schema.sql)

## 新增功能

標準版（代號規則、線上名單、進出提示、斷線重連、深色模式、歷史訊息）之外，另外做了：

| 等級 | 功能 | 程式位置 |
|---|---|---|
| A 只在自己的畫面上 | **@ 提及高亮**：別人訊息裡有「@你的代號」時，那則訊息黃底標示並顯示「提及你」 | `js/app.js` `isMention()` |
| A 只在自己的畫面上 | **分頁標題顯示未讀數**：切到別的分頁時標題變成「(3) 匿名聊天室」，被 @ 時「(3·@)」 | `js/app.js` `updateTitle()` |
| A 只在自己的畫面上 | **點線上名單插入 @代號** | `js/app.js` `insertMention()` |
| B 和所有人即時同步 | **「正在輸入…」**：用 Realtime Broadcast `typing` 事件同步給所有人 | `js/transport/supabase.js`、`js/app.js` `handleTyping()` |
| C 伺服器端強制的規則 | **資料庫限制發送頻率**：同一代號 10 秒內最多 5 則，超過由資料庫拒絕 | `supabase/schema.sql` `messages_before_insert()` |
| C 伺服器端強制的規則 | **伺服器端過濾字詞**：髒話在寫入資料庫前換成 `***` | `supabase/schema.sql` `messages_before_insert()` |
| C 伺服器端強制的規則 | **資料庫檢查長度、自動只留最近 200 則、時間由資料庫決定** | `supabase/schema.sql` |

因為訊息是「先寫進資料庫、再由 Realtime Postgres Changes 推給大家」，所以 C 級規則是真正由伺服器端強制的：有人改前端程式或直接呼叫 API，也一樣會被擋。
