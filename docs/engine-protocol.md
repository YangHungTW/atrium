# 引擎介面：atrium 這一端（CLI＋JSON，協定 1）

這份文件寫 atrium 對「引擎 CLI 契約」的理解和要求。這份契約由 pi-atrium 團隊（Elif）提議，atrium 已經接受。

方向是：atrium 是框架，背後的流程由引擎負責，而且可以換掉。使用者的操作方式維持現狀。

- 型別與讀取：`src/core/engine.ts`
- 範例：`test/fixtures/engine-contract/`（每個子指令的輸出、每種事件、錯誤格式各一份）
- 測試：`node --test test/engine.test.ts`
- pi-atrium 的正式文件：pi-atrium repo 的 `docs/engine-protocol.md` 和 `docs/engine.schema.json`。本文寫作時，這兩個檔在 pi-atrium 的 main（a156b88），`feat/engine-interface` 上還沒有。兩邊不一致的地方列在最後的〈待對齊〉。

## 分工

| | 引擎（例如 pi-atrium） | 框架（atrium） |
| --- | --- | --- |
| 流程 | 需求、階段、agent 的生命週期 | 顯示階段卡片、「待你處理」 |
| 使用者的決定 | 只改引擎自己的狀態 | 收下使用者按的鍵，用 `decide`／`answer` 轉交 |
| 關卡 | 說要跑哪個關卡 | 自己跑 gate，用 `report` 回報結果 |
| 不可逆的動作 | **不做**：不 push、不開 PR、不 merge、不 land | 只在使用者按下時才做，做完用 `report` 回報 |

在 `src/core/engine.ts` 裡：

- `Engine`：atrium 向引擎要的東西，有 `info`、`status`、`board`、`get`、`events(sinceSeq)`、`dispatch`、`decide`、`answer`、`report`。
- `Framework`：引擎的流程可以向 atrium 要的東西，有 `show`、`ask`、`withdraw`、`gate`。`Framework` 刻意**沒有** land、merge、push，測試會檢查這一點。

每個辦公室用 `Office.engine` 選引擎。沒寫時是 `builtin`，就是 hub 自己的計畫流程。內建引擎的辦公室行為完全照舊。

## Elif 提議的契約（atrium 的理解）

- atrium 只設定一個 `engine.command`，其他一律透過子指令。
- 每個輸出都帶 `"protocol": 1`；`events` 是每一行都帶。
- 失敗時 exit 不是 0，stdout 沒有東西，stderr 是 `{ "protocol": 1, "error": { "kind", "message" } }`。程式只看 `kind`，`message` 是給人看的。
- 子指令：

| 子指令 | 輸出 | 範例 |
| --- | --- | --- |
| `engine info` | 引擎名稱、版本、協定、能力 | `engine-info.json` |
| `status [--all]` | `awaiting`、`attention`、`requirements` | `status.json` |
| `board [--project p] [--all]` | `requirements` | `board.json` |
| `req get <project>/<id>` | `requirement`、`history` | `req-get.json` |
| `events [--since] [--follow]` | JSONL，每行一個事件 | `events/<type>.json` |
| `dispatch --project p --text "…"`（草案） | `project`、`id`、`owner` | `dispatch.json` |
| `decide verify\|approve\|kill\|accept <project>/<id>`（草案） | `ok`、`requirement` | `decide.json` |

- 事件 `type`：`req.created`、`req.status`、`req.stage`、`pr.opened`、`pr.verified`、`awaiting.changed`、`attention`。
- Req 至少有 `id`、`project`、`title`、`status`、`stage`、`prs`、`verified`、`spec`、`updated`。

### atrium 怎麼讀

讀取的程式是 `readOutput(子指令, 值)` 和 `readEvent(一行)`。下列輸出一律**拒用**，不會只是警告：

- 沒有 `protocol`，或 `protocol` 不是數字 `1`。字串 `"1"` 也拒用。
- 階段的 `kind`（`stages[].kind`、`stage.type`、`engine info` 的 `stageKinds`）不在 7 種裡。7 種是 `approve`、`implement`、`gate`、`hook`、`pr`、`verify`、`wait`，大小寫要一致。
- 缺少必要欄位，或型別不對。
- `stages[i].index` 不等於 `i`，或 `total` 不等於 `stages` 的長度。
- 事件的 `seq` 不是正整數。

不認得的**欄位**會被略過。不認得的**事件 type** 也會略過，`readEvent` 回 `null`，不算錯誤。

## atrium 要求加上的部分（已定案，待 pi-atrium 確認）

以下 1 到 9 點，atrium 已經定案，每一點都**待 pi-atrium 確認**。pi-atrium 已經有的部分會註明。

### 1. `engine info` 帶 commit 和 stageKinds；engines.lock.json

- `engine info` 要多帶 `commit`（引擎的 git commit）和 `stageKinds`（7 種之內）。pi-atrium 已經有。
- atrium 用 `engines.lock.json` 鎖住每個引擎的 `version`、`commit`、`protocol`，例如：

  ```json
  { "pi-atrium": { "version": "0.7.0", "commit": "abe0efe5d0769983abc4db0e1c4234d2ca004ad5", "protocol": 1 } }
  ```

- 下列情況，atrium **不啟用**那個引擎，並在「待你處理」寫明原因（哪一項、鎖的是什麼、引擎說的是什麼）：
  - `engine info` 的版本、commit 或協定和鎖定的不一樣。
  - `commit` 是 `null`，沒辦法鎖定。
  - `stageKinds` 裡有 7 種以外的值。

### 2. 事件用 seq 續接

- `events` 的每一行要帶單調遞增的 `seq`，並支援 `--since-seq <n>`，只輸出 `seq > n` 的事件。
- `ts` 可能重複，也不保證和寫入順序一致，所以沒辦法用 `ts` 做到不漏也不重複。atrium 只用 `--since-seq` 續接。
- 啟動時，atrium 先讀 `status` 拿到 `eventsSeq`，再用 `events --since-seq <eventsSeq> --follow` 追後續的變化。atrium 會記住最後處理的 `seq`，斷線或重開後從那裡接。
- pi-atrium 已經有 `seq`、`--since-seq` 和 `eventsSeq`。

### 3. 新增事件

每個事件共同的欄位是 `protocol`、`seq`、`ts`、`type`、`project`、`id`。例外：`awaiting.changed` 沒有 `project`、`id`；`usage` 可以不帶。

| `type` | 額外欄位 | 意思 |
| --- | --- | --- |
| `confirm.asked` | `confirmId`、`kind`、`title`、`choices`（`[{ id, label, risk?, default? }]`） | 引擎要問使用者，對應 pi 的 12 處確認。atrium 把它放進「待你處理」 |
| `confirm.withdrawn` | `confirmId` | 那個確認不用問了，atrium 把它拿掉 |
| `pr.prepared` | `branch`、`base`、`env`、`review`（`{ verdict, summary }`，REVIEW.md 的結論） | 分支已經準備好，可以開 PR。**引擎不 push、不開 PR**；要不要開由使用者決定，由 atrium 執行 |
| `merge.requested` | `env`，可以帶 `url` | 引擎認為可以 merge 了。atrium 請使用者決定，由 atrium 執行 |
| `usage` | `inputTokens`、`outputTokens`，可以帶 `model`、`usd` | 引擎的 agent 用了多少，算進辦公室的花費 |

### 4. 新增子指令 `answer` 和 `report`

- `answer <project>/<id> <confirmId> <choice>`：轉交使用者對某個確認的回答。驗證方式和 `decide` 一樣（見第 8 點）。輸出和 `decide` 相同，是 `{ protocol, ok: true, requirement }`。
- `report <project>/<id> --kind gate|pr_opened|pr_merged|landed ...`：atrium 把框架做完的結果告訴引擎。輸出和 `decide` 相同。

  | `--kind` | 其他參數 | 什麼時候 |
  | --- | --- | --- |
  | `gate` | `--passed true\|false --command <指令>` | atrium 跑完關卡 |
  | `pr_opened` | `--env <env> --url <url>` | 使用者按下後，atrium 開好了 PR |
  | `pr_merged` | `--env <env> --url <url>` | PR 已經 merge |
  | `landed` | `--commit <sha>` | 使用者按下後，atrium 在本機合併完成 |

  `src/core/engine.ts` 的 `FrameworkReport` 就是這四種。

### 5. 階段列：stages、index、total

- Req 要帶完整的階段列 `stages`，每一階是 `{ id, kind, name, index }`，`kind` 屬於 7 種之一。
- 另外要有 `index`（目前在第幾階，從 0 開始，全部做完時等於 `total`）和 `total`，畫面才能顯示「第 3/8 階」（`index + 1` / `total`）。
- 任務沒有流程：`stages` 是空陣列，`total` 是 0，`index` 是 `null`。
- pi-atrium 已經有這些欄位。

內建引擎的計畫用 `stagesOf(plan)` 對應成同樣的階段列：

| 階段 | `id` | `kind` | 有幾個 |
| --- | --- | --- | --- |
| 使用者核准計畫 | `approve` | `approve` | 一個 |
| 工作項目 | `item:<id>` | `implement` | 每個 work item 一個，照計畫的順序 |
| 檢查項目 | `item:<id>` | `gate` | 每個 check item 一個，和工作項目一起照計畫的順序 |
| 計畫的 gate 指令 | `gate` | `gate` | 有 gate 時一個 |
| 合併或開 PR | `deliver` | `pr` | 一個，由使用者按下 |

項目本身的 `verify` 指令算在那個項目的 `implement` 階段裡，不另外列一階。

### 6. awaiting.items 帶 kind

`status` 的 `awaiting.items[]` 要帶 `kind`，說明為什麼在等使用者：

| `kind` | 意思 | 使用者的動作 |
| --- | --- | --- |
| `verify` | 等使用者在某個環境驗證 | `decide verify` |
| `approve` | 等使用者核准（計畫、流程、關卡） | `decide approve` |
| `answer` | 等使用者回答一個確認，帶 `confirmId` | `answer` |

### 7. 環境

- atrium 用 env 把資料路徑告訴引擎。每個辦公室的資料全部放在 `data/engines/pi-atrium/<officeId>/` 底下：看板、事件、狀態、ledger、記憶、session 都在這裡。
- 關掉 pi-admin 和總管。這些事改由 atrium 做。
- 引擎不寫 `~/.pi`。
- 不傳憑證，也不傳外掛的路徑。
- argv 和 env 裡都不放任何秘密。token 的傳法見第 8 點。
- atrium 這一端（`src/hub/engine-cli.ts`）的做法：
  - 用 execFile／spawn 直接執行 `engine.command`，不經過 shell；工作目錄是那個辦公室的資料目錄。
  - env 用白名單：hub 自己的 env 只帶 `PATH`、`LANG`、`LC_ALL`、`TZ`、`TMPDIR`，另外設：
    - `PI_ATRIUM_DATA`：資料目錄；
    - `HOME`：同一個資料目錄，所以引擎寫不到 `~/.pi`；
    - `PI_ATRIUM_ADMIN=0`、`PI_ATRIUM_MANAGER=0`：關掉 pi-admin 和總管。這兩個名稱是 atrium 提議的，待 pi-atrium 確認。
  - 每個子指令都有逾時（預設 30 秒），逾時就停掉，並告訴使用者原因。

### 8. decide 和 answer 的驗證

- 用 hub 持有的 token，不用 socket。每次 hub 啟動時隨機產生一個新的。
- token **只從 stdin 傳**，不放 env，也不放 argv（同一台機器上的程式可以從行程列表看到 argv 和 env）。
- pi 只存 token 的雜湊，不存 token 本身。
- 每次決定都要記錄來源。
- 引擎的確認閘要擋下 agent 自己執行 `decide`、`answer`。

**限制（誠實寫明）**：agent 和 hub 是同一個 OS 使用者執行的。作業系統沒辦法完全擋住這樣的 agent：它可以讀 hub 的記憶體或檔案，也可以模仿 hub 呼叫引擎。token 只能擋住誤用和一般的繞道，擋不住刻意的攻擊。所以：

- 不可逆的動作（push、開 PR、merge、land）**只由 atrium 做，而且一定要使用者按下**。引擎和 agent 都不做。
- `decide` 和 `answer` 只改 pi 自己的狀態。就算被繞過，最壞的結果是引擎的流程往前走了，不會有任何東西被推出這台電腦或合併。

### 9. dispatch 的分工

- 由 atrium 呼叫引擎的 `dispatch`，把使用者的需求交給引擎。
- 辦公室切到 pi 之後，agent 的生命週期由引擎自己管，包括啟動、結束和交接。
- 引擎在 herdr 裡的 session 名稱要加上辦公室前綴（例如 `office-7f3a-owner-shop`），不同辦公室才不會撞名。
- atrium 不在那個辦公室雇人。它只負責：
  - 顯示；
  - 轉交使用者的決定；
  - 處理 PR 和 merge。
- 內建引擎的辦公室照舊。

## 待對齊

以下是本文和 pi-atrium 的文件（main a156b88 的 `docs/engine-protocol.md`、`docs/engine.schema.json`）不一致，或對方還沒寫到的地方。

1. **awaiting.items[].kind 的值**：
   - pi 用 `verify`、`plan`、`land`、`question`、`stuck`、`refused`；atrium 要的是 `verify`、`approve`、`answer`。
   - 建議 `plan` 改成 `approve`，`question` 改成 `answer`。
   - `land` 不應該由引擎提出，因為 land 是框架的事（第 8 點）。
   - 在對齊之前，atrium 讀取時只檢查它是字串，不拒絕，也不依它決定動作。
2. **確認的識別名稱**：pi 在 awaiting 預留的是 `askId`，atrium 用 `confirmId`，兩邊要選一個。
3. **`attention` 事件**：Elif 的提議有這種事件，但 pi 的文件和 schema 沒有。atrium 定義的欄位是 `kind`、`title`、可以帶 `detail`。
4. **階段種類可以增加**：pi 寫 `stageKinds`、`stage.type`「之後可能增加」。atrium 會拒絕 7 種以外的值，因為畫面和框架關卡要知道每一種是什麼。所以要加新的種類，必須升協定版本，或是 atrium 先跟著加。
5. **`req.stage` 事件**：atrium 讀取時可以接受選填的 `index`、`total`，這樣不必重讀 `req get` 就能更新「第幾階」。pi 目前沒有。
6. **`engine info` 的 commit 可以是 null**：pi 允許 `null`。atrium 可以讀，但這樣的引擎沒辦法鎖定，就不啟用（第 1 點）。
7. **未實作的子指令與事件**：pi 還沒有 `answer`、`report`、`confirm.asked`、`confirm.withdrawn`、`pr.prepared`、`merge.requested`、`usage`。`dispatch`、`decide` 目前會回 `unsupported`。
8. **`decide` 的驗證（pi 的 R1）**：
   - pi 提的選項是「用 env 帶 token，或改用 hub 的 socket」。atrium 定案的是「token 只從 stdin 傳、不用 socket、pi 只存雜湊」（第 8 點）。
   - pi 的 R1 另外要求「確認閘擋下 agent 執行 decide」和「寫進 ledger」，atrium 同意，並且延伸到 `answer`。
9. **資料路徑與設定**：
   - pi 用 `PI_ATRIUM_DATA` 等 env 指定資料位置。atrium 會把 `PI_ATRIUM_DATA` 設成 `data/engines/pi-atrium/<officeId>/`。
   - 但有兩點要對齊：
     - 沒設定時，pi 會退回 `~/.pi`。
     - `PI_ATRIUM_ENV` 指向的 atrium.env 放的是模型和帳號，和「不傳憑證」衝突。帳號要怎麼給引擎，要另外談。
   - pi 的文件也還沒寫怎麼關掉 pi-admin 和總管。
10. **dispatch**：
    - pi 的草案輸出的 `owner` 是 herdr 的名稱（`owner-shop`），沒有辦公室前綴（第 9 點）。
    - pi 另外有 `--task`（不屬於任何專案的任務）。atrium 的 `Engine.dispatch` 目前只有專案。
11. **`events --since <ts>`**：pi 保留了這個選項。atrium 不用它，續接只用 `--since-seq`。
12. **錯誤也帶 protocol**：Elif 的提議只寫了 `{error:{kind,message}}`，pi 的文件則是 `{ protocol: 1, error: {…} }`。atrium 照 pi 的寫法，缺少 `protocol` 的錯誤輸出也拒用。
