# 匿名聊天室 架構文件

> 寫給不寫程式的人看。專有名詞第一次出現時，括號裡會用一句話解釋。

## 1. 專案說明與目標

一個不用註冊、不用登入的網頁聊天室。打開網址、輸入一個代號，就能和所有在線上的人即時聊天。電腦和手機都能用。

目標：
- 打開網址就能用，不用安裝任何東西
- 兩個人互傳訊息，幾秒內就收到
- 看得到誰在線上，有人進出時有提示
- 網頁本身免費放在 GitHub Pages（GitHub 提供的免費網站空間），即時傳訊交給 Supabase（一個雲端服務，提供資料庫和即時連線）

## 2. 整體架構圖

```mermaid
flowchart LR
    subgraph gh["GitHub"]
        repo["repo<br/>anonymous-chat"]
        actions["GitHub Actions<br/>自動部署，寫入金鑰設定"]
        pages["GitHub Pages<br/>https://帳號.github.io/anonymous-chat/"]
        repo --> actions --> pages
    end

    subgraph users["使用者"]
        pc["電腦瀏覽器"]
        phone["手機瀏覽器"]
    end

    subgraph supa["Supabase"]
        rt["Realtime（WebSocket）<br/>Presence：誰在線上<br/>Broadcast：正在輸入<br/>Postgres Changes：新訊息"]
        db[("Database<br/>messages 資料表<br/>最近 200 則")]
        db -->|"新增一筆就通知"| rt
    end

    pages -->|"載入網頁（HTML/CSS/JS）"| pc
    pages -->|"載入網頁"| phone
    pc <-->|"wss 即時連線"| rt
    phone <-->|"wss 即時連線"| rt
    pc -->|"寫入訊息 / 讀歷史"| db
    phone -->|"寫入訊息 / 讀歷史"| db
```

- **GitHub Pages** 只負責把網頁檔案送到瀏覽器，訊息不經過 GitHub。
- **WebSocket**（瀏覽器和伺服器之間一條一直開著的連線，雙方隨時可以傳東西）：每個瀏覽器和 Supabase Realtime 之間各有一條。
- 送訊息的路線：瀏覽器把訊息**寫進資料庫** → 資料庫檢查規則（長度、頻率、髒話）→ 寫入成功 → Realtime 把這筆新訊息**推給所有連著的人**。

## 3. 技術選擇

| 項目 | 選了什麼 | 為什麼 |
|---|---|---|
| 前端語言 | 原生 HTML + CSS + JavaScript（ES Modules） | 不需要安裝 Node.js、不需要 build（把程式打包轉換的步驟），檔案原封不動就能放上 GitHub Pages。聊天室只有兩個畫面，用不到框架 |
| 前端框架 | 不用框架 | React、Vue 這類框架適合大型網站；這裡用框架反而多了安裝和 build 的步驟，出錯的地方更多 |
| Supabase 函式庫 | `@supabase/supabase-js` v2，從 jsDelivr CDN（公開的檔案下載站）載入 | 不用安裝，網頁直接 `import` |
| 線上名單 | Supabase Realtime **Presence**（自動記錄誰連著、誰斷了） | 不用自己寫「心跳」，有人關掉網頁，名單會自動更新 |
| 訊息傳遞 | 寫進 Supabase **Database**，再用 Realtime **Postgres Changes**（資料庫有新資料時自動推送）送給所有人 | 訊息一定先通過資料庫的規則才會被別人看到，所以頻率限制、字詞過濾是伺服器端強制的，改前端也繞不過去；新進來的人也能讀到歷史 |
| 正在輸入 | Realtime **Broadcast**（把一個小訊號直接轉給所有連著的人，不存資料庫） | 「正在輸入」不需要保存，用 Broadcast 最快、也不佔資料庫 |
| 部署 | GitHub Actions（GitHub 上自動執行的腳本）部署到 Pages | push 之後自動上線，部署時順便把金鑰設定寫成 `js/config.js` |

## 4. 兩個階段

### 程式怎麼切，階段二才不用重寫

程式分成兩層：

```mermaid
flowchart LR
    ui["畫面層 js/app.js<br/>輸入代號、訊息列表、線上名單、提示"]
    iface["通訊介面（固定的幾個函式）<br/>join / loadHistory / send / typing / leave<br/>+ 事件 onMessage / onPresence / onTyping / onBye / onStatus"]
    local["階段一：js/transport/local.js<br/>BroadcastChannel（同一個瀏覽器的分頁互通）"]
    supa["階段二：js/transport/supabase.js<br/>Supabase Realtime + Database"]
    pick["js/transport/index.js<br/>決定用哪一個"]
    ui <--> iface <--> pick
    pick --> local
    pick --> supa
```

畫面層只認得「通訊介面」那幾個函式，不知道背後是誰。階段二只新增 `supabase.js`、修改 `index.js`（有 Supabase 設定就用 Supabase，沒有就退回本機版），`app.js` 不用動。

### 階段一：還沒接 Supabase

- 通訊用瀏覽器內建的 **BroadcastChannel**（同一個瀏覽器、同一個網站的分頁之間互傳訊息的功能），訊息存在 **localStorage**（瀏覽器裡的小倉庫）。
- 在 GitHub Pages 上可以做到：輸入代號、進入聊天室、在**同一個瀏覽器開兩個分頁**互傳訊息、看到線上名單、看到進出提示、代號重複會被擋、重新整理後看得到最近的訊息、手機版排版。
- 做不到：不同電腦／手機之間互傳（因為訊息沒有離開你的瀏覽器）；伺服器端規則（頻率限制、字詞過濾）。
- 畫面頂端會顯示「本機示範模式」，避免誤會。

### 階段二：接上 Supabase

- `index.js` 讀得到 `js/config.js` 裡的 Supabase 網址和金鑰，就改用 `supabase.js`。
- 不同裝置之間可以即時聊天；歷史訊息從資料庫讀；資料庫強制長度、頻率、髒話、只留 200 則。
- 「本機示範模式」標籤消失。

## 5. 通訊約定

### 訊息（資料庫 `messages` 資料表的一筆，也是畫面收到的格式）

```json
{
  "id": 123,
  "name": "小明",
  "body": "大家好",
  "created_at": "2026-12-15T06:32:10.123Z"
}
```

| 欄位 | 說明 | 規則（資料庫強制） |
|---|---|---|
| `id` | 流水號，資料庫產生 | 前端不能指定 |
| `name` | 送出者代號 | 去掉前後空白後 1～12 字 |
| `body` | 訊息內容，純文字 | 去掉前後空白後 1～500 字；髒話換成 `***` |
| `created_at` | 送出時間 | 一律用資料庫的時間，前端填了也會被蓋掉 |

### Realtime 頻道

頻道名稱：`room:lobby`（全部人都在同一個頻道）。

| 種類 | 事件名稱 | 資料 | 用途 |
|---|---|---|---|
| Presence | （自動） | `{ "name": "小明", "online_at": 1765780330123 }`，key 是每個分頁隨機產生的 id | 線上名單、判斷代號是否被佔用 |
| Postgres Changes | `INSERT` on `public.messages` | 上面的訊息格式 | 新訊息 |
| Broadcast | `typing` | `{ "name": "小明" }` | 正在輸入（最多 2 秒送一次） |
| Broadcast | `bye` | `{ "name": "小明" }` | 按「離開」或關閉分頁時通知，讓別人馬上看到離開提示 |

## 6. 資料流

### 進入聊天室
1. 使用者輸入代號，前端檢查：去掉前後空白後 1～12 字。
2. 連上 `room:lobby` 頻道，等第一次線上名單同步（最多 1.5 秒）。
3. 名單裡已經有同樣的代號（英文不分大小寫）→ 不加入，顯示「這個代號已經有人用了，請換一個」。
4. 沒有 → 用 Presence 登記自己（`track`），代號存進 localStorage，下次預先填入。
5. 讀資料庫最近 50 則訊息顯示出來，捲到最下面。
6. 其他人的線上名單多了一個人，訊息區插入「小明 加入了聊天室」。

### 送出訊息
1. 電腦按 Enter（Shift+Enter 換行）、手機按送出按鈕。
2. 前端檢查 1～500 字，寫入資料庫。
3. 資料庫的觸發器（trigger，資料寫入前自動執行的小程式）檢查頻率、過濾字詞。被拒絕 → 前端顯示「送太快了，請稍等幾秒」，打的字保留。
4. 寫入成功 → 自己的畫面馬上顯示；Realtime 把這筆推給所有人，大家用 `id` 去重複，同一則不會出現兩次。
5. 收到的訊息一律用 `textContent`（把內容當純文字放進畫面的方法）顯示，絕不當 HTML。

### 離開
- 按「離開」：送出 `bye`、取消 Presence、斷開頻道，回到輸入代號畫面，代號馬上可以被別人用。
- 直接關掉分頁：盡量送出 `bye`；就算沒送出去，Supabase 偵測到連線斷掉，也會把這個人從名單移除。
- 其他人：名單立刻更新；收到 `bye` 立刻顯示「小明 離開了聊天室」；只是名單少了人（沒有 `bye`）則等 3 秒，3 秒內回來就不顯示，避免網路閃斷時一直跳「離開／加入」。

### 斷線重連
1. 網路斷掉或頻道出錯 → 頂端顯示「連線中斷，重新連線中…」，輸入框和送出按鈕鎖住，已經打的字保留。
2. supabase-js 會自動重連。連回來後重新登記 Presence，並向資料庫要「比我最後看到的 `id` 更新的訊息」補上。
3. 提示條消失，輸入框解鎖。

## 7. 畫面清單

### 畫面一：輸入代號
| 元素 | 行為 |
|---|---|
| 標題「匿名聊天室」與一句說明 | 靜態 |
| 代號輸入框 | 預先填入上次的代號；Enter 等於按「進入」 |
| 「進入」按鈕 | 檢查代號；成功切到聊天畫面；失敗在下方顯示原因 |
| 錯誤訊息區 | 代號空白、超過 12 字、已被使用、連不上 |
| 模式標籤 | 階段一顯示「本機示範模式」 |

### 畫面二：聊天室
| 元素 | 行為 |
|---|---|
| 頂端列：標題、在線人數、「離開」 | 手機點人數展開／收起線上名單；「離開」回到畫面一 |
| 連線狀態提示條 | 斷線時出現，連回來消失 |
| 訊息列表 | 自己靠右、別人靠左；代號固定顏色；時:分；連續訊息合併；跨日分隔線；進出提示是灰色小字；@ 到自己的訊息特別標示；新訊息時若人在底部就自動捲動 |
| 線上名單 | 電腦固定在右側；手機收在頂端；自己標「（你）」；點別人名字插入「@代號 」 |
| 正在輸入提示 | 「小明 正在輸入…」，3 秒沒動作就消失 |
| 輸入框 + 字數 | 最多 500 字，顯示「n/500」；自動長高 |
| 送出按鈕 | 空白時不能按 |
| 保留說明 | 「訊息只保留最近的 200 則」 |

## 8. 金鑰

Supabase 專案會給你兩種金鑰：

| 金鑰 | 長相 | 可以公開嗎 | 用在哪裡 |
|---|---|---|---|
| **Project URL** | `https://xxxx.supabase.co` | 可以 | 前端 |
| **Publishable key**（舊版叫 anon key） | `sb_publishable_...`（舊版是 `eyJ...` 開頭） | **可以**。它本來就會出現在網頁裡，任何人打開開發者工具都看得到。能做什麼由資料庫的 RLS 規則決定 | 前端 |
| **Secret key**（舊版叫 service_role key） | `sb_secret_...` | **絕對不可以**。它可以跳過所有規則，拿到就能刪光資料 | 這個專案**完全不用**，不要複製、不要貼到任何地方 |
| 資料庫密碼 | 建立專案時自己設的 | **絕對不可以** | 這個專案不用，存在自己的密碼管理器 |

**RLS**（Row Level Security，資料庫的存取規則）：決定拿著 publishable key 的人能做什麼。本專案只允許「讀訊息」和「新增訊息」，不能修改、不能刪除。

### 存放位置
| 地方 | 放在哪 | 為什麼不會被 commit |
|---|---|---|
| 自己電腦（本機測試） | `js/config.js`（從 `js/config.example.js` 複製後填入） | `.gitignore` 裡有 `js/config.js`，git 會忽略它 |
| GitHub | repo → Settings → Secrets and variables → Actions，兩個 secret：`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` | Secrets 不在程式碼裡；部署時 GitHub Actions 才把它寫成 `js/config.js` 放上 Pages |

### 怎麼避免 commit 進去
- `.gitignore` 包含 `js/config.js`、`.env`、`.env.*`。
- commit 前執行 `git status`，確認沒有 `js/config.js`。
- 搜尋整個 repo：`git grep -n "sb_secret_\|service_role"` 應該什麼都找不到。
- 萬一 secret key 被 commit：到 Supabase 撤銷（rotate）那把金鑰，重建 repo。只刪檔案再 commit 不夠，舊 commit 裡還看得到。

## 9. 安全與限制

### 別人可能送進來的東西，以及怎麼擋
| 情況 | 怎麼處理 |
|---|---|
| HTML / JavaScript，例如 `<img src=x onerror=alert(1)>` | 所有訊息和代號都用 `textContent` 顯示，瀏覽器只當文字，不會執行。程式裡不使用 `innerHTML` 放使用者內容 |
| 超長訊息、超長代號 | 前端限制 500 / 12 字；資料庫的 `check` 再擋一次（有人繞過前端直接呼叫 API 也擋得到） |
| 超長不換行的字串把版面撐破 | CSS 設 `overflow-wrap: anywhere`，手機不會出現左右捲動 |
| 洗版 | 資料庫觸發器：同一個代號 10 秒內超過 5 則就拒絕 |
| 髒話 | 資料庫觸發器把清單裡的字換成 `***` |
| 偽造時間、偽造 id | 資料庫一律自己產生 |
| 修改或刪除別人的訊息 | RLS 沒開放 update / delete，做不到 |

### 已知限制（刻意接受）
- **代號可以被冒用**：沒有登入，任何人只要等某個代號離線後就能用同一個代號，也可以繞過前端用別人的代號寫入資料庫。
- **訊息不會永久保存**：只留最近 200 則，更早的會被自動刪除。
- 代號不能重複只靠 Presence 檢查，兩個人在同一瞬間用同一個代號進入，有很小的機率兩個都進得去。
- 頻率限制是以代號計算，換代號就能繞過。
- 所有訊息都是公開的，任何人拿 publishable key 都能讀。

### 免費方案上限（以 Supabase 官方說明為準）
- Realtime 同時連線數、每秒訊息數有上限（免費版約 200 個同時連線）。
- 資料庫容量 500 MB（本專案只留 200 則，遠低於上限）。
- **專案閒置約一週會被自動暫停**，要到 Supabase 網頁按「Restore」恢復。交作業和評分期間要確認專案是開啟的。

## 10. 這一版刻意不做的事

| 不做 | 為什麼 |
|---|---|
| 註冊、登入 | 需求就是匿名、打開就用 |
| 圖片、檔案 | 要處理儲存空間、檔案大小、不當圖片，超出這一版範圍 |
| 管理者踢人、刪訊息 | 需要管理者身分，等於要有登入，和「不用登入」衝突 |
| 私訊、多個聊天室 | 需求是所有人在同一個聊天室 |
| 網址自動變成連結 | 避免釣魚連結，訊息一律純文字 |
| 編輯、刪除自己的訊息 | 沒有登入就無法確認「是不是本人」 |

## 11. repo 的資料夾結構

```
anonymous-chat/
├── index.html                  # 唯一的網頁，兩個畫面都在裡面
├── css/
│   └── style.css               # 樣式（淺色、深色跟隨系統）
├── js/
│   ├── app.js                  # 畫面層：所有畫面行為
│   ├── config.example.js       # 金鑰設定範本（會 commit，裡面沒有真的金鑰）
│   ├── config.js               # 真的設定（不 commit；部署時由 Actions 產生）
│   └── transport/
│       ├── index.js            # 決定用本機版還是 Supabase 版
│       ├── local.js            # 階段一：BroadcastChannel
│       └── supabase.js         # 階段二：Supabase
├── supabase/
│   └── schema.sql              # 在 Supabase SQL Editor 執行的資料表、規則、觸發器
├── docs/
│   ├── requirements.md
│   ├── architecture.md
│   ├── design.md
│   └── setup.md                # GitHub / Supabase 操作步驟
├── .github/workflows/
│   └── deploy.yml              # 部署到 GitHub Pages
├── .gitignore
├── CLAUDE.md
└── README.md
```

## 12. 部署到 GitHub Pages 的方式

1. repo 設成 Public。
2. repo → Settings → Pages → Build and deployment → Source 選 **GitHub Actions**。
3. 每次 push 到 `main`，`.github/workflows/deploy.yml` 會自動：
   - 取出程式
   - 如果有 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` 兩個 secret，就寫出 `js/config.js`；沒有就不寫（網頁會變成本機示範模式）
   - 把整個資料夾上傳到 Pages
4. 網址：`https://<GitHub 帳號>.github.io/anonymous-chat/`。程式裡的路徑全部用相對路徑（`./css/style.css`），所以 repo 換名字也能用。

## 13. 驗證清單

### 階段一（沒有 Supabase）
- [ ] GitHub Pages 網址打得開，看到輸入代號畫面與「本機示範模式」
- [ ] 代號空白、超過 12 字會被擋並顯示原因
- [ ] 同一個瀏覽器開兩個分頁，用兩個代號進入，互傳訊息兩邊都看得到
- [ ] 第二個分頁用相同代號（例如 `Amy` 和 `amy`）會顯示「已經有人用了」
- [ ] 線上名單顯示兩個人，自己標「（你）」
- [ ] 一個分頁按「離開」，另一個分頁名單更新並出現「離開了聊天室」
- [ ] 送出 `<b>粗體</b><img src=x onerror=alert(1)>`，畫面顯示原本的文字，沒有變粗、沒有跳出視窗
- [ ] 手機寬度（或手機打開）可以進入、送訊息，沒有左右捲動；在線人數點了可展開名單
- [ ] 重新整理後代號預先填好，看得到之前的訊息
- [ ] 別人的訊息出現「@我的代號」時被特別標示；切到別的分頁時標題出現未讀數

### 階段二（接上 Supabase）
- [ ] 「本機示範模式」標籤消失
- [ ] 電腦和手機（不同裝置）互傳訊息，10 秒內收到
- [ ] 不同裝置用相同代號會被擋
- [ ] 線上名單看得到對方；對方按離開或關掉分頁後名單更新、出現離開提示
- [ ] 新進來的人看得到最近 50 則
- [ ] 對方打字時出現「正在輸入…」
- [ ] 10 秒內連送 6 則，第 6 則顯示「送太快了」，資料庫裡沒有這一則
- [ ] 送出髒話清單裡的字，所有人看到的都是 `***`
- [ ] 關掉 Wi-Fi 幾秒：出現「重新連線中」、輸入框鎖住；打開後自動恢復，期間別人送的訊息有補上
- [ ] `git grep -n "sb_secret_\|service_role"` 沒有結果；`git log --all -- js/config.js` 沒有結果
- [ ] 網頁原始碼（開發者工具）只看得到 publishable key，看不到 secret key
