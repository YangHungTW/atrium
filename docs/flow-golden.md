# atrium 流程的 golden 情境

這份文件說明 atrium「現在」的流程行為，以及用來鎖住它的測試。它是 atrium 改接共用流程核心時的對照基準。

共用核心的形狀是純函式 `step(state, command) → {state, events, effects}`，副作用交給宿主執行。核心先由 pi-atrium 團隊抽出來，atrium 之後改接。改接時，同樣的指令要得到同樣的序列。

- 測試：`test/flow-golden.test.ts`
- 對照檔：`test/fixtures/flow-golden/<情境>.json`
- 執行：`node --test --test-timeout=120000 test/flow-golden.test.ts`，約 7 秒。
- 重寫對照檔：`UPDATE_GOLDEN=1 node --test test/flow-golden.test.ts`。行為是刻意改的，才重寫；重寫後要讀過 diff。

文中的行號以 main 的 50f0a72 為準。

## 1. 各物件的狀態與轉移

### Plan（`src/core/types.ts:564`）

`proposed`、`running`、`gating`、`done`、`blocked`、`rejected`、`cancelled`

| 轉移 | 在哪裡發生 |
|---|---|
| （無）→ proposed | `submitPlan`（hub.ts:2087）建立計畫，`#savePlan`（hub.ts:1945） |
| proposed → running | 使用者核准：`resolvePlan`（hub.ts:1659）。開了 autoApprove，而且只在一個專案、有 gate 時，`submitPlan` 會自己核准（hub.ts:2140-2146） |
| proposed → rejected | 使用者拒絕：`resolvePlan`（hub.ts:1663），計畫從記憶體移除 |
| running → gating | 所有 item 都 done，而且有 gate：`#schedule`（hub.ts:1715）→ `#startGate`（hub.ts:1734） |
| running → done／blocked | 所有 item 都到終點：全部 done 而且沒有 gate 就 done，否則 blocked（hub.ts:1717） |
| gating → done／blocked | gate 跑完：每個結果的 exit 都是 0 就 done，否則 blocked（hub.ts:1744） |
| blocked → running | `retryItem` 重開一個 item（hub.ts:1881、:1895） |
| blocked → gating | `retryItem(…, "gate")`（hub.ts:1870-1873）或使用者的 `rerunGate`（hub.ts:1774） |
| done／blocked → running | `reviseItem`：使用者退回，或 PR 上的問題退回（hub.ts:1933） |
| running／gating／blocked → cancelled | `cancelPlan`（hub.ts:1680），負責人用 `cancelPlanByManager`（hub.ts:2149） |

計畫上還有兩個欄位要跟著看：

- **landed**（types.ts:579）：`landPlan` 成功後設定 `landed.at`（hub.ts:1460）。PR 在 GitHub 上 merged 也算 landed（hub.ts:700）。
- **history**（types.ts:556）：存 `PlanEvent`，見下面。

### PlanItem（types.ts:275）

`planned`、`queued`、`running`、`done`、`failed`、`blocked`、`cancelled`

`TERMINAL` 是 done、failed、blocked、cancelled（hub.ts:119）；`FAILED` 是 failed、blocked、cancelled（hub.ts:120）。

| 轉移 | 在哪裡發生 |
|---|---|
| planned → queued | `#schedule` 派工：依賴都 done 才派（hub.ts:1703），一次只派一個再重算（hub.ts:1709-1711）。`assign` 設成 queued（hub.ts:1550） |
| planned → blocked | 有依賴是 FAILED（hub.ts:1702） |
| planned → failed | 找不到那位員工（hub.ts:1705） |
| queued → running | `#pump` 開始一輪（hub.ts:2713）。item 的狀態跟著 task 走（`#updateTask`，hub.ts:3114） |
| running → done | 一輪結束後 `#closeTurn`（hub.ts:2972）：先 `#integrate`，再 `#verdict`。check 沒寫 PASS 就算 failed（hub.ts:1817-1822） |
| running → planned（check） | check 第一次寫 FAIL：`BuiltinEngine.checkFailed` 把它所驗的最後一個 done 的 work item 退回（done → planned），check 自己回到 planned 等它，`checkReworks` 加 1。第二次 FAIL 才變成 failed。沒寫 verdict 不退回 |
| running → failed | 整合失敗、這一輪失敗、check 寫 FAIL，或 verify 第二次失敗（hub.ts:2995、:3008） |
| running → planned | 退回同一人一次：verify 失敗（hub.ts:2991），或合併衝突（hub.ts:3003）。接著馬上重新排程 |
| failed／blocked → planned | `retryItem`（hub.ts:1892）；只被它擋住的依賴項也回到 planned（hub.ts:1894） |
| done → planned | gate 失敗後 `retryItem`（hub.ts:1880）；`reviseItem` 退回這個 item，以及依賴它的 check（hub.ts:1919-1928） |
| 未到終點、不在 running → cancelled | `cancelPlan`（hub.ts:1675-1676）。running 的 item 會把這一輪跑完 |
| running → planned（hub 重開時） | 重開前在跑的 item 回到 planned（hub.ts:1141-1144），golden 情境沒有涵蓋 |

### verifyRun（types.ts:315）

`running`、`passed`、`failed`，沒跑過是 `undefined`。

- **（無）→ running**：一輪結束、item 有 verify 時，`#endTurn` 攔下來交給 `#verify`（hub.ts:2943、:2956）。
- **running → passed／failed**：依 exit code 決定（hub.ts:2964）。
- **failed 的後續**：第一次失敗退回同一人，`verifyReworks` 加 1（hub.ts:2989-2993，上限 `MAX_VERIFY_REWORKS`=1，hub.ts:128）。第二次失敗，item 變成 failed。
- **清回 undefined**：`retryItem` 和 `reviseItem` 會清掉（hub.ts:1880、:1892、:1919）。

### GateRun（types.ts:321-322）

`running`、`passed`、`failed`、`cancelled`，沒跑過是 `undefined`。

- **（無）／failed → running**：由 `#startGate` 開始（hub.ts:1733）。`#runGate`（hub.ts:1756）用 `scratchWorktree` 在乾淨 checkout 的計畫分支上，每個專案資料夾跑一次，失敗就停。
- **running → passed／failed**：所有結果都 exit 0 才算 passed（hub.ts:1741-1742）。
- **running → cancelled**：`cancelPlan`（hub.ts:1679）。
- **passed → undefined**：`reviseItem` 清掉，因為舊的 PASS 說明不了新的成果（hub.ts:1932）。

### PullRequest（types.ts:392-410）

- **state**：`open`、`merged`、`closed`。
- **checks**：`none`、`pending`、`passing`、`failing`。
- **review**：`none`、`approved`、`changes_requested`。
- **fixes**：退回了幾次。
- **stuck**：辦公室放棄自己處理的原因。

| 轉移 | 在哪裡發生 |
|---|---|
| （無）→ open／pending／none | `openPr`（hub.ts:650） |
| state、checks、review 更新 | `followPrs` 每次去看 GitHub（hub.ts:693-695），每個 PR 最多一分鐘看一次（hub.ts:132） |
| merged | 記成 landed（hub.ts:700） |
| checks failing、要求修改或有衝突 | `#fixPr` 退回最後一個 done 的 work item：`fixes` 加 1，`reviseItem(…, "pr")`（hub.ts:730-731）；超過 3 次就設 `stuck`（hub.ts:133、:728） |
| 修好再推上去 → pending | 計畫再次 done 時，`#pushPr` 推上去，checks 變回 pending（hub.ts:676） |

### PlanEvent（types.ts:411-417）

`what` 有這幾種：`verify_failed`、`check_failed`、`item_failed`、`gate_failed`、`conflict`、`sent_back`、`pr_failed`。

由 `#remember`（hub.ts:530-536）寫入。有一條去重複的規則：
- 同一個 item 在 2 秒內再寫一次同樣的 what，就不寫。
- 同一個 item 在 2 秒內，緊接在 `verify_failed` 之後寫 `item_failed`，也不寫。

這條規則和時間有關，所以 golden 測試把時鐘固定住，每一步才往前推 10 秒（見第 4 節）。

## 2. 情境

每個情境都在暫存 git repo 上跑真的 Hub，用 worktree 模式。agent 是假的 adapter：只會開始、收提示、結束這一輪。辦公室裡有三個人：負責人 Nadia、員工 Mika（Claude Code）、員工 Jun（Codex）。

**a. 順利走完**（`a-happy.json`）
- 開啟 autoApprove，送出一個單一專案、有 gate 的計畫，所以不用等使用者就開始。
- 有三個 item：w1；w2 依賴 w1；c1 是 check，依賴 w2，交給沒寫過程式的 Jun。
- w1 和 w2 各自的 verify 都通過，並整合進計畫分支；c1 回報 PASS。
- 接著 gate 在乾淨 checkout 上通過，計畫 done，最後由使用者 land。

**b. verify 失敗退回一次後通過**（`b-verify-retry.json`）
- Mika 第一次沒寫出檔案就回報完成，verify exit 1，item 退回 planned，`verifyReworks` 變成 1，history 記一筆 `verify_failed`。
- item 自動回到 Mika 手上；第二次 verify 通過，計畫 done。
- 負責人一直沒被叫醒。

**c. verify 連續失敗**（`c-verify-fails.json`）
- 和 b 一樣，但第二次也失敗。w1 變成 failed，依賴它的 w2 變成 blocked，計畫 blocked。
- history 有兩筆 `verify_failed`：兩次 report_done 之間時鐘走了 10 秒，超過 2 秒。
- `item_failed` 因為上面那條規則被省略。

**d. 整合時合併衝突，退回一次**（`d-conflict.json`）
- w1（Mika）和 w2（Jun）同時跑，都改了 README.md。w1 先整合進去。
- w2 整合時衝突：item 退回 planned，`reworks` 變成 1，`conflicts` 是 README.md，history 記一筆 `conflict`。
- w2 回到 Jun 手上，worktree 裡留著衝突標記。Jun 解完後整合成功，計畫 done。

**e. check FAIL 退回一次，再 FAIL 後負責人 retry_item 通過**（`e-check-retry.json`）
- Jun 的 c1 第一次回報 FAIL：w1 自動退回 Mika（done 直接到 queued），c1 回到 planned，`checkReworks` 變成 1，history 記一筆 `check_failed`。負責人沒被叫醒。
- Mika 改完，c1 再跑，第二次回報 FAIL：c1 變成 failed，計畫 blocked，history 再記一筆 `check_failed`。
- 負責人 `retry_item(c1)`，計畫回到 running，`checkReworks` 清回 0。c1 直接從 failed 變成 queued：中間的 planned 在同一次存檔前就被派出去了。
- 這次 PASS，計畫 done。

**f. gate 失敗，retry gate 後通過**（`f-gate-retry.json`）
- item 都 done 了，但 gate 的 exit 是 1：計畫 gating → blocked，history 記一筆 `gate_failed`。
- 情況改變後，負責人 `retry_item(gate)`：計畫 blocked → gating → done，gate 從 failed → running → passed。

**g. 使用者退回某個 item**（`g-revise.json`）
- 計畫 done 之後，使用者退回 w1。
- 計畫回到 running；gate 結果清掉（passed → null）；w1 的 verify 結果清掉；依賴 w1 的 check c1 從 done 回到 planned；history 記一筆 `sent_back`。
- 之後 w1、c1、gate 依序重跑，計畫再次 done。

**h. 負責人 cancel_plan**（`h-cancel.json`）
- w1 在跑，w2 排在 Mika 後面（queued），w3 依賴 w1（planned）。負責人 cancel_plan。
- w2 和 w3 變成 cancelled，計畫 cancelled。
- 正在跑的 w1 會把這一輪做完，變成 done（`#schedule` 不再派任何東西）。

**i. land 時和 checkout 衝突**（`i-land-conflict.json`）
- 計畫 done 之後，使用者的 checkout 也改了 README.md 的同一行。
- `landPlan` 被拒，原因列出 README.md。
- HEAD、工作目錄、MERGE_HEAD 都和之前一樣（`checkoutUnchanged: true`），計畫仍然是 done、還沒 land。

**j. PR 路徑**（`j-pull-request.json`）

用 followthrough 測試的作法：gh 是替身，origin 是本機的 bare repo。
- 計畫 done 之後，使用者 `openPr`，狀態是 open、pending、none。
- `followPrs` 看到 checks failing：`fixes` 變成 1，w1 被 `reviseItem(…, "pr")` 退回，history 記一筆 `pr_failed`。
- Mika 修好之後計畫再次 done，`#pushPr` 推上 origin，checks 回到 pending。
- 下一次 `followPrs` 看到 passing 和 approved；使用者 `mergePr` 之後變成 merged，記成 landed。

## 3. hub.ts 對照清單

### 3.1 換成核心的 step（純規則）

| 規則 | hub.ts |
|---|---|
| 送出計畫的驗證：item 欄位、驗收條件必填、check 不能有 verify、id 不可重複、`gate` 是保留 id、依賴必須存在、不能有循環、check 不能由作者做 | `submitPlan` 2087-2147（不含建立 Plan 和 autoApprove 以外的回覆文字）、`hasCycle` 3134 |
| 自動核准的條件：單一專案而且有 gate | `submitPlan` 2140-2146 |
| 核准和拒絕的狀態轉移 | `resolvePlan` 1653-1670（拒絕時派工給負責人的那一段除外） |
| 排程：依賴、失敗擴散、同時執行上限、何時進 gate、計畫的結果 | `#schedule` 1691-1723；`TERMINAL`、`FAILED` 119-120 |
| gate 結果怎麼判讀，計畫變成 done 或 blocked | `#startGate` 1729-1749 的判讀部分（1741-1744） |
| check 的判定（PASS 或 FAIL） | `#verdict` 1817-1822、`VERDICT` 126；`reportDone` 2633-2634 的 verdict 前綴 |
| verify 和合併衝突退回同一人一次、第二次就失敗 | `#closeTurn` 2984-3009 的判斷部分；`MAX_VERIFY_REWORKS` 128、`MAX_REWORKS` 122、`#integrate` 1410-1412 |
| item 的狀態跟著 task 走，到終點就重新排程 | `#updateTask` 3108-3119 |
| retry_item：誰能用、哪些狀態能重開、`gate` 是保留 id、被擋住的依賴項解除 | `retryItem` 1864-1900、`GATE_ID` 124 |
| revise：哪些狀態能退回、依賴的 check 重跑、gate 結果清掉 | `reviseItem` 1905-1935 |
| cancel：哪些 item 被取消、running 的跑完 | `cancelPlan` 1672-1688、`cancelPlanByManager` 2149-2157 |
| PR 的判讀：GitHub 的回覆變成狀態、何時退回、最多 3 次 | `followPrs` 680-707 的判讀部分、`#fixPr` 710-733 的判斷部分、`MAX_PR_FIXES` 133 |
| 紀錄和去重複規則 | `#remember` 530-536 |

### 3.2 留在宿主，改成執行 effect

核心回傳「要做這件事」，宿主（atrium）去做，結果再用 command 回報給核心。

| effect | hub.ts |
|---|---|
| 派工給員工（核心只說要派哪個 item 給誰） | `#schedule` 1709 呼叫的 `assign` 1534-1553、`#pump` 2688-2720、`#composePrompt` 2724 |
| 開工前準備 worktree 和分支（計畫分支、item 分支，第二次時合入計畫分支） | `#prepare` 1346-1377、`#openDesk` 1321、`#keepLeftovers` 1340 |
| 執行 verify 指令，結束後 reset 和 clean | `#verify` 2949-2970、`gate.ts` 的 `runCommand` |
| 執行 gate（乾淨 checkout、每個專案資料夾一次） | `#runGate` 1756-1771、`#startGate` 的 AbortController 1730-1732 |
| 提交並把 item 合進計畫分支 | `#integrate` 1383-1413 的 git 部分（commitAll、mergeInto） |
| push 和開 PR | `openPr` 638-653、`#pushPr` 672-677 |
| 查 PR、merge PR | `followPrs` 的 `#gh` 呼叫 685、`#fixPr` 的 reviews 和 comments 查詢 714-715、`mergePr` 735-742、`#gh` 618 |
| 存檔和送事件 | `#savePlan` 1945-1949（store.savePlan 加上 `plan` 事件） |
| 寫專案的 ledger | `#writeLedger` 587-616 |

### 3.3 留在 atrium，不進核心

| 部分 | 位置 |
|---|---|
| 會議 | `conveneMeeting` 2051、`propose` 2075、`#closeMeetingIfDone` 2159 |
| office MCP 和工具分派 | `src/hub/office-mcp.ts`；`server.ts` 413-417 |
| 待你處理 | `src/hub/needs.ts` 26-127；`server.ts` 701-708 |
| LLM 負責人 | `#reportPlan` 1825-1861（把卡住或完成的情況寫給負責人）、`#reportToManager` 2676、`#itemBody` 1782-1814（給員工的提示文字）、`#lessonsFor` 572、`#handoverFor` 560 |
| land 和 merge 的守門 | `landPlan` 1447-1466、`#land` 1420-1435、`landDesk` 1469、`cannotPr` 628-635、`mergePr` 必須由使用者按下 |
| 統計 | `record` 543 |

`#itemBody` 和 `#reportPlan` 現在把規則（誰該做什麼）和英文提示寫在一起。改接時，規則的結果可以由核心給出（例如「計畫卡住，原因是 gate」），文字留在 atrium。

## 4. 核心要能表達、pi-atrium 目前沒有的 atrium 概念

- **多人平行，再整合**：一個計畫是 item 組成的 DAG，交給不同的人同時做；每個 item 做完就合進計畫分支（`#integrate`）。合併衝突本身就是一種結果，要能退回。對應情境 a、d。
- **check 不能由作者做**：check 的人不能寫過它所驗的 work item（包括遞移的依賴），而且平台要允許做 check（hub.ts:2124-2137）。這是送出時的規則，對應情境 a、e、g。
- **gate 在乾淨 checkout 跑**：gate 在計畫分支的乾淨 checkout 上跑，不在任何人的工作目錄裡（hub.ts:1756-1771）。核心要能表達「gate 跑在哪個 commit 上」。對應情境 a、f、g。
- **退回同一人一次**：verify 失敗、合併衝突各自退回原來的人一次，第二次才失敗；check 的 FAIL 把它所驗的工作退回一次；PR 的問題最多退回 3 次。對應情境 b、c、d、e、j。
- **revise 時依賴的部分要重跑**：使用者退回一個 item 時，依賴它的 check 和 gate 都要重跑（hub.ts:1920-1932）。對應情境 g、j。
- **卡住時交給 LLM 負責人**：計畫 blocked 時，hub 不自己決定下一步，而是把情況交給負責人，由負責人決定 retry_item（某個 item 或 gate）或 cancel_plan。核心需要「等負責人決定」這個狀態，以及 retry 和 cancel 這兩個 command。對應情境 c、e、f、h。

## 5. fixture 格式

每個檔案是一個 JSON 物件：

```json
{
  "scenario": "b-verify-retry",
  "sequence": [
    {"do":"submit_plan","by":"Nadia","items":["w1"],"gate":false},
    {"on":"plan","from":null,"to":"proposed"},
    {"on":"item","item":"w1","from":null,"to":"planned"}
  ]
}
```

`sequence` 每一行有兩種：

- **`do`：測試下的指令**，也就是核心的 command。
  - `submit_plan`：附上 `items`（id 列表）和 `gate`（有沒有 gate）。
  - `approve_plan`。
  - `report_done`：附上 `by`、`item`，有寫檔就附 `writes`，check 附 `verdict`。
  - `retry_item`：`item` 可能是 `gate`。
  - `revise`、`cancel_plan`、`land`、`open_pr`。
  - `follow_pr`：附上 GitHub 這次回覆的 `checks`、`review`。
  - `merge_pr`。
- **`on`：hub 記下的變化**，也就是核心的 state 變化和 events。
  - `plan`、`gate`：計畫和 GateRun 的狀態。gate 到 passed 或 failed 時附上 `exits`（每個專案資料夾的 exit code）。
  - `item`、`verify`：PlanItem 的狀態和 verifyRun 的狀態，附 `item`。verify 到 passed 或 failed 時附上 `exit`；check item 到 done 或 failed 時附上 `verdict`（PASS 或 FAIL）。
  - `verifyReworks`、`reworks`：退回同一人的次數。`checkReworks`（只有 check item）：這個 check 的 FAIL 退回工作的次數。`conflicts`：衝突的檔案列表，或 `null`。
  - `pr.state`、`pr.checks`、`pr.review`、`pr.fixes`、`pr.stuck`、`landed`。
  - `history`：一筆新的 PlanEvent，只留 `what` 和 `item`。
  - `land`（只有情境 i）：`result` 是 `refused`，附上 `files` 和 `checkoutUnchanged`。

### 讀法

- `from` 是之前的值。第一次出現時是 `null`，所以每個情境開頭都有一段初始值（例如 `reworks` 從 null 到 0），代表計畫剛建立時的狀態。
- 每遇到一次 `plan` 或 `task` 事件、每一個 `do` 之前，以及情境結束時，都會比對一次狀態。同一次比對裡的多個變化，**照固定的欄位順序**排列：plan、gate、pr、landed，然後依 item 在計畫裡的順序（狀態、verify、次數、衝突），最後是 history。所以同一段裡的順序不一定是因果順序。例如 `{"on":"plan","to":"done"}` 可能排在讓它成立的 `{"on":"item","to":"done"}` 前面。比對時以「兩個 `do` 之間的變化」為單位最穩。
- 在 hub 裡，有些狀態在下一次存檔前就被蓋掉了，所以不會出現。例如情境 e 裡，c1 從 failed 直接到 queued。

### 不記錄的東西

以下這些不記，所以兩次執行、不同電腦的結果都一樣：
- 時間；
- 計畫和 task 的 id（計畫只有一個，叫 plan；item 用計畫給的 id；人用名字）；
- 路徑、分支名稱、commit；
- 指令和回報的原文。

測試最後一項會檢查所有 fixture 裡沒有 10 位以上的數字、UUID、40 字元的 commit、`/Users/`、`/tmp/` 之類的路徑，也沒有 `atrium/plan-` 分支名。

### 時鐘

測試期間，`Date` 固定在 2026-01-01T00:00:00Z，每個 `do` 往前推 10 秒；兩個 `do` 之間時間不動。所以 `#remember` 的 2 秒規則只會作用在同一個指令引起的連鎖反應上（例如情境 c 的 `item_failed`），每次結果都一樣。核心如果保留這條規則，用同樣的時鐘就能得到同樣的 history。

### 給 pi-atrium 寫自己的 golden 測試

1. 依序把每個 `do` 轉成核心的 command。
2. 收集核心吐出的 state 變化，照上面同樣的欄位、順序和正規化方式排好。
3. 以「兩個 `do` 之間的變化集合」和 fixture 比對。
4. 原本由宿主執行的結果（verify 和 gate 的 exit code、合併有沒有衝突、GitHub 的回覆、land 有沒有被拒），用 fixture 裡記下的值餵回核心當作 effect 的結果。
