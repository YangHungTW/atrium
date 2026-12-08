"use strict";
// The pages' second language. The pages are written in English; what they put on the screen
// is looked up here on its way there. A key is the English text, whole. `{0}` in a key stands
// for whatever is there (a name, a title), `{#0}` for a number. What has no entry is shown
// as it is, in English. The hub ends this file with the language in use (`I18N.lang`).
const I18N = (() => {
  const ZH = {
    // ---- common ----
    "Loading…": "載入中…", "Office": "辦公室", "Review": "審閱", "Sign out": "登出", "Send": "送出", "Save": "儲存", "Add": "新增",
    "Drop": "移除", "Close": "關閉", "Stop": "停止", "Let go": "解僱", "Hire": "僱用", "Enter": "進入", "Dismiss": "略過", "Set": "設定", "Change": "變更",
    "Saved.": "已儲存。", "Sent.": "已送出。", "Dropped.": "已移除。", "Hired.": "已僱用。",
    "Theme: {0}": "主題：{0}", "Reload the page": "重新載入頁面", "auto": "自動", "light": "淺色", "dark": "深色",
    "Layout": "排法", "Terminal": "終端機",
    "Open someone's terminal from the office below; it takes this side of the page.": "從下方的辦公室打開某人的終端機，它會佔用頁面的這一側。",
    "yes": "是", "no": "否", "on": "開", "off": "關", "none": "無",
    "just now": "剛剛", "{#0} min ago": "{0} 分鐘前", "{#0} h ago": "{0} 小時前", "{#0} d ago": "{0} 天前",
    "Atrium office": "Atrium 辦公室", "{0}'s terminal": "{0} 的終端機",
    "The hub does not answer: {0}": "hub 沒有回應：{0}",
    "The hub stopped answering ({0}). What is shown may be old.": "hub 停止回應（{0}）。畫面上的可能是舊資料。",

    // ---- statuses ----
    "free": "有空", "working": "工作中", "waiting in its terminal": "在終端機裡等你", "starting": "啟動中", "offline": "離線", "error": "錯誤",
    "done": "完成", "running": "進行中", "failed": "失敗", "blocked": "卡住", "cancelled": "已取消", "planned": "已排定", "proposed": "待核准", "queued": "排隊中",
    "passed": "通過", "gating": "跑關卡中", "landed": "已合併", "ready to land": "可以合併", "working on it": "處理中", "nothing new": "沒有新消息",
    "usage limit": "額度用完", "{0}: usage limit used up, starts over at {1}": "{0} 額度用完，{1} 重置", "{0}: usage limit used up": "{0} 額度用完（不知道何時重置）",
    "skipped: {0}'s usage limit is used up. It runs again after {1}.": "因 {0} 額度用完跳過，{1} 後恢復執行。",
    "Its last run was refused, {0}": "最近一次執行被拒（{0}）", "Moved here from {0}. These connections are open there and not to {1}: {2}.": "從「{0}」搬來。那裡有開、「{1}」沒開的連線：{2}。",
    "If it needs them, open them to {0} on the Connect page.": "需要的話，到「連接」頁把它們勾給「{0}」。",
    "not done": "沒做成", "run by hand": "手動執行", "This run by hand is done": "這次手動執行已完成", ": ": "：",
    "The run by hand was not given to anyone": "手動執行沒有交出去", "Nothing ran: it was not given to anyone.": "沒有交給任何人，所以什麼都沒跑。",
    "{0} has no manager to give the routine to.": "「{0}」沒有主管，排程交不出去。", "Hire a manager for {0}, then run it again.": "先替「{0}」雇一位主管，再手動執行一次。",
    "{0} is offline, so the routine was not given to it.": "{0} 目前離線，排程沒有交給它。", "{0} is in error, so the routine was not given to it.": "{0} 出錯了，排程沒有交給它。",
    "Wait until {0} is back, or let it go so that someone else is hired; then run it again.": "等 {0} 恢復，或讓它離開、改雇別人，再手動執行一次。",
    "Nobody could be hired for {0}.": "沒辦法替「{0}」雇到人。", "See in the settings that a platform may manage and is signed in; then run it again.": "到設定確認有平台可以當主管、而且已經登入，再手動執行一次。",
    "{0} is being staffed already.": "「{0}」正在補人。", "Run it again in a moment.": "稍等一下再手動執行一次。",
    "not done {#0} times today, last at {1}": "今天沒做成 {0} 次，最近一次 {1}", "not done at its last run, {0}": "最近一次沒做成（{0}）", "{0}: tool error": "{0}：工具發生錯誤",
    "The connection {0} is open to {1}, but has no tools open.": "{0} 連線已經開給「{1}」，但一個工具都沒有開。",
    "Open the reading tools for {0} on the Connect page.": "到「連接」頁打開 {0} 要用的讀取工具。",
    "The connection {0} is not open to {1}.": "{0} 連線沒有開給「{1}」。", "No connection is open to {0}.": "沒有任何連線開給「{0}」。",
    "Open it to {0} on the Connect page.": "到「連接」頁把它勾給「{0}」。", "Open the one it needs to {0} on the Connect page.": "到「連接」頁把它需要的連線勾給「{0}」。", "Open the Connect page": "開啟「連接」頁",
    // ---- routines lately: what each routine's last run came to ----
    "Routines lately": "排程近況", "Last run": "最近一次", "Running now": "執行中", "Nothing new": "沒有新消息", "Reported": "有回報",
    "Looked at {0}, nothing for you": "看過 {0}，沒有需要你注意的", "Ended quietly, but read no connection this time": "安靜結束，但這次沒有讀任何連線",
    "Could not read {0}": "讀不到 {0}", "Could not read any connection": "讀不到任何連線", "Connection error": "連線出錯", "Failed": "執行失敗",
    "Not given to anyone": "沒能派出去", "Usage limit used up": "額度用完", "No run yet": "還沒執行過",
    "{#0} quiet today": "今天安靜 {0} 次", "{#0} not done today": "今天沒做成 {0} 次", "next run {0}": "下次 {0}",
    "No run ended quietly today.": "今天沒有安靜結束的執行。", "For you to do: ": "要你處理：",
    "Tick it for {0} on the Connect page; that can be done once signed in on this computer or the local network.": "到「連接」頁把它勾給「{0}」，在本機或區網登入後才能勾。",
    "Tick the one it needs for {0} on the Connect page; that can be done once signed in on this computer or the local network.": "到「連接」頁把它要用的連線勾給「{0}」，在本機或區網登入後才能勾。",
    "On the Connect page, test {0} again on this computer, or sign in to it again.": "到「連接」頁在本機重新測試或重新登入 {0}。",
    "It ended without doing its work or saying why (no report, or out of time).": "它沒做完、也沒說原因就結束了（沒有回報或逾時）。",
    "See the failed report below, or press Run now on the routine to try again.": "看下方失敗的回報卡，或到排程按「立刻執行」重試。",
    "It starts again by itself once the usage resets.": "額度重置後會自動恢復。",
    "{0} signed out": "{0} 已登出", "{#0} routines need you": "{0} 個排程需要你處理",
    "LINE's server signed this computer out. The usual cause: the same account signed in to LINE for desktop on another computer.": "LINE 伺服器把這台電腦登出了，常見原因是同一個帳號在別台電腦登入桌面版 LINE。",
    "The LINE sign-in on this computer ran out and could not be renewed.": "這台電腦上的 LINE 登入已過期，沒辦法自動續用。",
    "LINE has not been signed in on this computer yet.": "這台電腦還沒登入過 LINE。",
    "The service signed this computer out of {0}.": "{0} 把這台電腦登出了。",
    "The sign-in to {0} on this computer ran out and could not be renewed.": "這台電腦上的 {0} 登入已過期，沒辦法自動續用。",
    "{0} has not been signed in on this computer yet.": "這台電腦還沒登入過 {0}。",
    "On the Mac that runs Atrium, open the Connect page and press Sign in again on LINE; then on your main phone close LINE completely and open it again, and type the PIN the page shows.": "請在跑 Atrium 的 Mac 上開連接頁，按 LINE 的「重新登入」；再到主要手機上把 LINE 完全關掉重開，輸入頁面上顯示的 PIN。",
    "On the computer that runs Atrium, open the Connect page and press Sign in again on {0}.": "請在跑 Atrium 的電腦上開連接頁，按 {0} 的「重新登入」。",
    "front desk": "櫃台", "holds the post": "職位負責人", "team lead": "組長", "manager": "主管", "worker": "工作者", "someone": "某人",
    "PR {0}, checks {1}": "PR {0}，檢查 {1}", "PR {0}": "PR {0}", "open": "開啟中", "merged": "已合併", "closed": "已關閉",
    "passing": "通過", "failing": "失敗", "pending": "等待中",

    // ---- rooms ----
    "← All offices": "← 所有辦公室", "← Back": "← 返回", "{0} manages": "{0} 負責", "no manager yet": "還沒有主管", "no manager": "沒有主管",
    "{#0} waiting for you": "{0} 件等你處理", "{#0} working": "{0} 人工作中",
    "Nobody's in.": "沒有人在。", "Nobody's in yet. Hire a manager below.": "還沒有人。在下面僱一位主管。", "Nobody's in yet.": "還沒有人。",
    "approve?": "要核准？", "Cancel": "取消", "OK": "確定", "pass on?": "要轉交？", "needs you!": "需要你！", "needs you": "需要你", "stuck": "卡住", "pull request": "PR",
    "RECEPTION · waiting for you": "接待處 · 等你處理", "RECEPTION": "接待處", "EXIT": "出口",

    // ---- at a desk ----
    "(nothing on its screen)": "（畫面上沒有東西）", "Reading its terminal…": "正在讀取終端機…", "its terminal could not be read: {0}": "讀不到它的終端機：{0}",
    "The terminal is no longer shown here (it ended, was let go, or the connection dropped).": "終端機已不在這裡顯示（已結束、被解僱，或連線中斷）。",
    "Show it again": "重新顯示", "Connecting to the terminal…": "正在連接終端機…",
    "Click in the terminal and type: keys go straight to it, as in Herdr. It is the same terminal, and takes this window's size.": "點一下終端機就能打字：按鍵會直接送過去，和在 Herdr 裡一樣。這是同一個終端機，大小會跟著這個視窗。",
    "Switch terminal": "切換終端機", "Terminal options": "終端機選單", "Terminal text": "純文字檢視", "Open terminal": "打開終端機",
    "Last report": "上次回報", "No report yet.": "還沒有回報。", "Stop this agent?": "要停止這個代理嗎？",
    "Smaller text": "字級小一點", "Larger text": "字級大一點", "Fit width": "貼齊寬度", "80 columns": "80 欄",
    "Back to latest": "回到最新", "Copy all": "全部複製", "Copy last 50 lines": "複製最後 50 行", "Copied.": "已複製。",
    "Clipboard unavailable. Press and hold the text to select it.": "無法使用剪貼簿。請長按文字以選取。",
    "No other terminals yet. The list updates when another agent starts.": "目前沒有其他終端機。其他代理啟動後會出現在這裡。",
    "Again to send": "再按一次送出", "Type straight into the terminal": "直接打進終端機", "Keys go straight to the terminal.": "按鍵會直接送進終端機。",
    "Yes": "是", "No": "否", "Text in the input box is sent after your choice.": "輸入框有文字時，會在選擇之後一併送出",
    "Write here, then send it to the terminal": "在這裡打字，再送進終端機", "Finish the word you are composing first.": "請先把正在組的字選完。",
    "{0} was told to stop.": "已請 {0} 停下。", "{0} is gone.": "{0} 已離開。",
    "Let {0} go? Its terminal ends; committed work stays on its branch.": "要解僱 {0} 嗎？它的終端機會結束；已提交的成果會留在分支上。",
    "Doing now": "正在做", "Last report · {0} · {1}": "上次回報 · {0} · {1}", "Its name in Herdr: hc attach {0}": "在 Herdr 裡的名稱：hc attach {0}",
    "It gave no answer through the office; this is the end of its screen.": "它沒有透過辦公室回覆；這是它畫面的最後一段。",
    "What {0} is doing, and its terminal": "{0} 正在做什麼，以及它的終端機",

    // ---- telling ----
    "Say what you want first.": "先說你想做什麼。", "{0} has it.": "{0} 收到了。",
    "Tell {0} what you want": "告訴 {0} 你想做什麼",
    "Say it as it comes: a new site, a bug with its link, a change. Dictation works here (the microphone on your keyboard). {0} finds the project and gives it to its team.": "想到什麼就說：一個新網站、一個附連結的 bug、一項修改。這裡可以用聽寫（鍵盤上的麥克風）。{0} 會找到對應的專案，交給它的團隊。",
    "The team plans, does and verifies it. You hear when it is ready to land, or when someone needs you.": "團隊會規劃、執行並驗證。可以合併時，或有人需要你時，你會收到通知。",
    "No front desk yet. With one you say what you want and name no project: it finds the project (or starts a new one) and gives the request to that project's team. Hire it on:": "還沒有櫃台。有了櫃台，你只要說想做什麼，不用指定專案：它會找到專案（或開一個新的），把需求交給那個專案的團隊。用哪個平台僱用：",
    "Hired. It starts in a terminal on the Mac.": "已僱用。它會在 Mac 上的終端機裡啟動。",
    "Write what the manager is to do first.": "先寫下要主管做什麼。",
    "Tell {0} what to do": "交代 {0} 要做什麼",
    "What you want done, in your own words. {0} finds the project, plans it, and asks you to approve the plan.": "用你自己的話寫想做的事。{0} 會找到專案、擬定計畫，再請你核准。",
    "The plan comes back below for your approval before anyone changes anything.": "任何人動手之前，計畫會先出現在下面等你核准。",
    "{0} has no manager yet. Hire one on:": "{0} 還沒有主管。用哪個平台僱用：", "The office has no manager yet. Hire one on:": "辦公室還沒有主管。用哪個平台僱用：",
    "no platform is allowed to manage (see the settings)": "沒有任何平台被允許當主管（見設定）",

    // ---- what waits ----
    "Approve": "核准", "Land": "合併", "Question": "提問", "Waiting in its terminal": "在終端機裡等你", "Stuck": "卡住", "Pull request": "PR", "Set up": "待設定", "Pass on": "轉交", "or say why not (it is not passed on)": "或寫下不轉交的原因",
    "Reject": "退回", "Talk": "對話", "Its duties": "職務", "no duties yet": "還沒有職務", "by itself": "獨立", "Moved.": "已移動。", "Add a duty": "新增職務", "Open it for duties": "開一間放職務的", "For everyone here": "給這裡每個人的話", "an office of duties: each is held by its own agent": "放職務的辦公室：每個職務由自己的 agent 負責", "Each duty is held by its own agent, hired when work comes, with its own goal, its own tools and its own notes.": "每個職務由自己的 agent 負責，有工作時才僱用，各有自己的目標、工具和筆記。", "What every duty of this office is told before its own goal: who you are to them, how you want to be written to.": "這間辦公室的每個職務在自己的目標之前都會讀到：你是誰、希望怎麼回報。", "A duty needs a name and its goal.": "職務需要名稱和目標。", "An office without projects: a room for lasting duties that belong together (mail, messages, the market), each held by its own agent": "沒有專案的辦公室：把相關的長期職務放在一起（信箱、訊息、市場），各由自己的 agent 負責", "Reports": "回報", "For you to do": "要你處理", "Dealt with": "已處理", "{#0} for you to do": "{0} 件要你處理", "{#0} new": "{0} 則新的", "Open to read all of it": "點開看完整內容", "Nothing to read yet.": "還沒有回報。", "Show older": "看更早的", "{0}: nothing new {#1} times today, last at {2}": "{0}：今天 {1} 次沒有新消息，最後 {2}", "name": "名稱", "Named.": "已命名。", "nobody here now; someone is hired when work comes": "現在沒有人；有工作時會僱人", "Say what you want done": "想做什麼，直接說", "Menu": "選單", "Allow": "放行", "Refused": "被擋", "refused": "被擋", "Allowed, from the next holder on.": "已放行，從下一位負責人開始生效。", "Allow this from now on? Whoever holds the post can then run it at any time, without asking you.": "之後都放行嗎？之後這個崗位的負責人隨時都能執行它，不會再問你。", "or write the rule to allow instead, for instance Bash(curl -s https://example.com/*)": "或自己寫要放行的規則，例如 Bash(curl -s https://example.com/*)", "Open pr": "開 PR", "Merge": "合併", "Rerun gate": "重跑關卡", "Cancel plan": "取消計畫",
    "or say what must change (sends it back), or gate: <command>": "或寫下要改什麼（會退回），或 gate: <指令>",
    "your answer": "你的回答", "or gate: <command> to run another gate": "或 gate: <指令> 改跑另一個關卡",
    "Waiting on you": "待你處理",
    "Nothing. When a plan needs your approval, a result is ready to land, or someone has a question, it shows here.": "目前沒有。有計畫等你核准、有成果可以合併，或有人提問時，會出現在這裡。",
    "Merge this plan into your checkout now?": "現在把這個計畫合併進你的工作目錄？", "Merge the pull request on GitHub now?": "現在在 GitHub 上合併這個 PR？",
    "Push the branch and open a pull request? This leaves this computer.": "推送分支並開 PR？這會把內容送出這台電腦。",
    "Cancel this plan? Its work stays on its branch, nothing of it lands.": "取消這個計畫？成果會留在分支上，不會合併任何東西。",
    "Approved. The work starts.": "已核准，開始動工。", "Review the result": "審閱成果", "Hide this; it is not answered": "隱藏這張卡；不算回答", "Write the answer first.": "先寫下回答。",

    // ---- work ----
    "Work": "工作", "Nothing yet.": "還沒有。", "Answers to you": "給你的回覆", "From the routines": "排程的回報", "Mark all read": "全部標為已讀", "Nothing said yet.": "還沒有對話。", "Enter sends; Shift+Enter starts a new line.": "Enter 送出；Shift+Enter 換行。", "routine": "排程", "new": "新", "Reports from the workers": "工作者的回報",
    "No answer yet.": "還沒有回覆。", "It ended without a report.": "它結束了，但沒有回報。",

    // ---- people ----
    "People": "人員", "{#0} of {#1} working": "{1} 人中 {0} 人工作中",
    "Nobody is hired. Workers are hired by a manager when a plan needs them.": "還沒僱任何人。計畫需要時，主管會自己僱工作者。",
    "Tap someone for what they are doing and what their terminal shows.": "點一個人，看他正在做什麼、終端機上顯示什麼。",

    // ---- settings ----
    "Settings": "設定", "Back": "返回", "Limits": "上限", "Language": "語言",
    "What the screens are written in, and what the agents write to you in": "介面的語言，也是 agent 寫給你看的語言",
    "Agents working at once, everyone together": "同時工作的 agent 數量（全部合計）",
    "Minutes before a task counts as overdue": "任務超過幾分鐘算逾時",
    "Minutes an agent may wait in its terminal before you are told": "agent 在終端機裡等幾分鐘後通知你",
    "A check must be done by someone other than the author": "檢查必須由作者以外的人來做",
    "A plan in one project with a gate starts without asking you (landing stays yours)": "只涉及一個專案且有關卡的計畫，不問你就開始（合併仍由你決定）",
    "Minutes a project's team may be quiet before it hands over and is let go (0: never)": "專案團隊閒置幾分鐘後交接並解散（0：永不）",
    "Notify on this Mac when something waits on you": "有事等你處理時，在這台 Mac 上通知",
    // ---- how much waits on you, and the reminder of it ----
    "Plans to approve": "待核准計畫", "Questions to answer": "待回答提問", "Stuck, needs you": "卡住需處理", "To merge": "待合併",
    "{#0} things are waiting on you": "已有 {0} 件在等你", "1 thing is waiting on you": "已有 1 件在等你", "One has waited over {#0} hours": "有一件等超過 {0} 小時",
    "See them": "去看看", "Close the reminder": "關閉提醒",
    "Reminders": "提醒", "However much waits on you, no work is held back or put off: you are only reminded.": "等你處理的再多，也不會擋下或延後任何工作，只會提醒你。",
    "The hub's program is older than this page and has no reminders yet. Restart the hub to set them.": "hub 執行的程式比這個頁面舊，還沒有提醒功能。重開 hub 之後才能設定。", "Go to the restart": "前往重開 hub",
    "Remind when this many wait (any of them; empty: never by count)": "等你處理的數量到達這些數字時提醒（任一個；留空：不依數量提醒）", "Counts that remind you": "提醒的數量門檻",
    "Write whole numbers of 1 or more, with commas between.": "請寫 1 以上的整數，用逗號隔開。",
    "Remind when one has waited this many hours (0: never)": "任一件等超過這麼多小時就提醒（0：不提醒）",
    "Remind of the same count at most once in this many hours": "同樣的數量，這麼多小時內只提醒一次",
    "Quiet hours, by the clock of the computer the office runs on": "靜音時段（以跑 Atrium 那台電腦的時間為準）", "Quiet from": "靜音開始", "Quiet until": "靜音結束",
    "Show a banner on this page": "在頁面上顯示提醒橫幅", "Remind with a notification on the Mac": "用 Mac 通知提醒",
    "Notifications on the Mac are off. Turn on \"Notify on this Mac when something waits on you\" above first.": "Mac 通知目前是關的。請先打開上面的「有事等你處理時，在這台 Mac 上通知」。",
    "Your own MCP servers (data/mcp.json) are not given to agents: each is a connection. Choose who may use it and open its tools one by one on the Connect page.": "你自己的 MCP server（data/mcp.json）不會直接交給 agent：每一個都是一條連線。請到連線頁決定誰能用，並逐一打開工具。",
    "Platforms: who may do what": "平台：誰可以做什麼", "Use": "啟用", "Manage": "主管", "Check": "檢查", "At once": "同時上限",
    "signed in": "已登入", "not signed in": "未登入", "not checked": "未檢查",
    "model: provider/model": "模型：provider/model", "model (empty: the CLI's own)": "模型（留空：用 CLI 自己的預設）",
    "Read my Chrome": "讀我的 Chrome",
    "Let newly hired Claude Code agents read your Chrome, signed in as you are? They read tabs and open pages without asking; clicking and typing on a page they must ask for in their terminal.": "讓之後僱用的 Claude Code agent 以你的登入身分讀你的 Chrome？它們讀分頁、開網頁不會先問；在網頁上點擊和打字則必須在終端機裡徵求你同意。",
    "On for whoever is hired from now on.": "已開啟，對之後僱用的人生效。", "Off for whoever is hired from now on.": "已關閉，對之後僱用的人生效。",
    "Offices": "辦公室",
    "An office is a manager with a group of projects. A project belongs to one office; whatever no other office has belongs to Main. A post has a goal and no projects.": "一間辦公室是一位主管加上一組專案。一個專案只屬於一間辦公室；沒有被其他辦公室拿走的都歸 Main。職位有目標，沒有專案。",
    "What everyone is told": "每個人都會被告知的事", "Shared memory": "共用記憶",
    "Who you are, how you want things done, rules that hold everywhere. Every agent of every office is given this with every task; the front desk adds to it when you say \"remember…\".": "你是誰、你希望事情怎麼做、到處都適用的規則。每間辦公室的每個 agent 每次接任務都會拿到；你說「記住…」時，櫃台會加進來。",
    "Skills": "Skill", "Atrium skills": "Atrium Skill", "Open the list": "打開清單", "none yet": "還沒有", "New skill": "新增 skill", "written by {0}": "作者：{0}", "you": "你", "Edit": "編輯", "Cancel": "取消", "Added.": "已新增。",
    "Find a skill: by name, or by anything in it": "找 skill：用名稱，或內容裡的任何字", "{#0} of {#1} shown": "顯示 {1} 個中的 {0} 個", "Nothing matches.": "沒有符合的。",
    "The steps, as you would explain them to someone new: what to look at, in which order, what to leave alone, what the result looks like.": "步驟，像對新人說明那樣寫：要看什麼、順序是什麼、哪些不要碰、結果長什麼樣。",
    "No skills yet. Add one here, or tell an agent \"keep this as a skill\" after it did something the way you want it done.": "還沒有 skill。在這裡新增，或是在 agent 照你想要的方式做完一件事之後，跟它說「把這個存成 skill」。",
    "How you want a kind of work done, written down once. Every agent is told which exist and reads one before that kind of work. Agents write them when you say \"keep this as a skill\".": "某一類工作你希望怎麼做，寫下來一次就好。每個 agent 都知道有哪些，做那類工作前會先讀。你說「把這個存成 skill」時，agent 會寫下來。",
    "  · {0} · by {1}": "  · {0} · 作者 {1}", "Steps": "步驟", "Drop the skill {0}?": "移除 skill {0}？",
    "name, e.g. mail-triage": "名稱，例如 mail-triage", "one line: when to use it": "一句話：什麼時候用",
    "By the clock": "定時",
    "What an office is told again and again, as if you had typed it: at times of day (08:00, 17:30 weekdays) or every so often (every 30m 09:00-18:00). A post or a project's team is staffed for it each time.": "定時交代給辦公室的事，就像你自己打字一樣：可以指定時間（08:00, 17:30 weekdays），或每隔一段時間（every 30m 09:00-18:00）。每次都會為職位或專案團隊配好人手。",
    "Give it to its office now": "現在就交給它的辦公室", "Given to {0}.": "已交給 {0}。", "Run now": "立刻執行",
    "when": "時間", "office": "辦公室", "what is to be done each time": "每次要做什麼",
    "Other computers": "其他電腦",
    "You are signed in from another computer. Who is let in, and the password, are set on the computer the office runs on.": "你是從另一台電腦登入的。誰能進來、密碼是什麼，要在辦公室所在的那台電腦上設定。",
    "At least 10 characters.": "至少 10 個字元。", "Password changed. Everyone signed in elsewhere is signed out.": "密碼已變更。其他地方登入的人都已被登出。", "Password set.": "密碼已設定。",
    "Computers on this network can open the office, with the password": "這個網路上的電腦可以用密碼打開辦公室", "Only this computer can open the office": "只有這台電腦能打開辦公室",
    "Set a password first.": "先設定密碼。",
    "Let other computers on this network open the office, with the password? Whoever signs in can have agents run commands on this computer.": "讓這個網路上的其他電腦用密碼打開辦公室？登入的人可以讓 agent 在這台電腦上執行指令。",
    "Open to the network.": "已對網路開放。", "Closed. Everyone elsewhere is signed out.": "已關閉。其他地方的人都已被登出。",
    "a new password (at least 10 characters)": "新密碼（至少 10 個字元）", "choose a password (at least 10 characters)": "設定一組密碼（至少 10 個字元）",
    "From another computer open ": "從另一台電腦打開 ", " or ": " 或 ", ". The connection is not encrypted: use it on a network you trust.": "。連線沒有加密：請只在你信任的網路上使用。",

    // ---- one office ----
    "{0} · {#1} worker": "{0} · {1} 位工作者", "{0} · {#1} workers": "{0} · {1} 位工作者",
    "Close {0}? Its projects go back to Main.": "關閉 {0}？它的專案會回到 Main。", "Close the post {0}? Its goal, what it may use and what it has learned are deleted, and nobody does this work any more.": "關閉崗位 {0}？它的目標、可用的工具和學到的東西都會刪除，之後這件事就沒有人做了。", "Its routines are deleted with it and will no longer run: {0}.": "它的排程會一起刪除，不會再執行：{0}。", "This cannot be undone.": "這個動作無法復原。", "runs {0}": "排程 {0}", "{0} is closed.": "{0} 已關閉。",
    "every project no other office has": "所有沒被其他辦公室拿走的專案", "a post: one agent, hired when work comes": "職位：一個 agent，有工作時才僱用",
    "its projects, by folder name, separated by commas": "它的專案，寫資料夾名稱，用逗號分隔",
    "Its workers at once (0: no limit of its own)": "它同時工作的人數（0：不另設上限）",
    "Goal": "目標",
    "What this post is to bring about for you: the result, not a list of chores. Whoever holds it is told this first.": "這個職位要為你達成什麼：寫結果，不要寫雜務清單。負責的人最先被告知這一段。",
    "What this office is for, in your words. Its lead plans by it.": "這間辦公室是為了什麼，用你自己的話寫。它的負責人會依此規劃。",
    "May use without asking": "不用問就能用的工具",
    "One per line, as Claude Code names tools: WebSearch, WebFetch, mcp__gmail-personal__gmail_search, Bash(curl -s http://127.0.0.1:3000/*). Everything else is refused, and its answer says what it could not do. Holds for whoever is hired next.": "一行一個，用 Claude Code 的工具名稱：WebSearch、WebFetch、mcp__gmail-personal__gmail_search、Bash(curl -s http://127.0.0.1:3000/*)。其他一律拒絕，它的回覆會說明哪些沒做到。對下一位僱用的人生效。",
    "Its own MCP servers": "它專用的 MCP server",
    "Its MCP servers are connections: open them to this post on the Connect page.": "它的 MCP server 現在是連線：請到連線頁授權給這個崗位。",
    "Memory": "記憶",
    "What {0} has learned about its own work. Whoever leads it adds to this; whoever leads it next is given it.": "{0} 對自己的工作學到的事。負責的人會往這裡加；下一位負責的人會拿到。",
    "This office": "這間辦公室",
    "Flow engine": "流程引擎", "Built-in": "內建",
    "Not open yet: it opens once pi-atrium has finished its engine mode. Until then this office runs on the built-in engine.": "還不能選：等 pi-atrium 完成引擎模式後開放。在那之前，這間辦公室用內建引擎。",
    "Stage {#0}/{#1}: {2}": "第 {0}/{1} 階：{2}", "Next for you: {0}": "下一個等你的：{0}", "yours": "等你",
    "Approve the plan": "核准計畫", "Gate": "關卡", "Land or open a pull request": "合併或開 PR",

    // ---- posts ----
    "Posts": "職位", "A post needs a name and its goal.": "職位需要名稱和目標。",
    "{0} is a post now. Someone is hired for it when work comes.": "{0} 已成為職位。有工作時會為它僱人。",
    "A lasting duty that is no project: reading the mail, watching the news. It has a goal and a memory; one agent is hired for it when work comes and let go after.": "不是專案的長期職責：看信、盯新聞。它有目標和記憶；有工作時僱一個 agent，做完就解僱。",
    "{0} is on it": "{0} 正在負責", "nobody now": "目前沒有人", "Hire its holder now": "現在就僱負責人",
    "name, e.g. Mail": "名稱，例如 信箱", "its goal: what it is to bring about for you": "目標：它要為你達成什麼",

    // ---- a new office ----
    "New office": "新辦公室", "A manager of its own with a group of projects of its own.": "有自己的主管和自己的一組專案。",
    "its name, e.g. Trading": "名稱，例如 Trading", "Open it": "開設", "Give the office a name.": "幫辦公室取個名字。",
    "{0} is open. Give it projects, then a manager.": "{0} 已開設。先給它專案，再僱主管。",
    "A routine needs when and what to do.": "定時工作需要時間和要做的事。", "Set: {0}.": "已設定：{0}。",
    "A skill needs a name and one line saying when to use it.": "skill 需要名稱，和一句說明什麼時候用。", "Added. Open it and write its steps.": "已新增。打開它，寫下步驟。",

    // ---- the review page ----
    "Light or dark: follow the system, or choose": "淺色或深色：跟隨系統，或自己選",
    "What must change here? It is sent back to the worker with this line.": "這裡要改什麼？會連同這一行一起退回給工作者。", "Comment on this line": "對這一行留意見",
    "Binary file: nothing to show.": "二進位檔：沒有可顯示的內容。", "Renamed, content unchanged.": "已改名，內容不變。", "No text changes (a mode change, or an empty file).": "沒有文字變更（權限變更，或空檔案）。",
    "This file's difference is longer than the page carries; the rest is cut. Read it in git.": "這個檔案的差異超過頁面能顯示的長度，後面被截斷。請在 git 裡看。",
    "modified": "已修改", "added": "新增", "deleted": "刪除", "renamed": "改名",
    "not run yet": "還沒執行", "killed after the time limit": "超過時限被終止", "could not run": "無法執行", "exit {#0}": "結束碼 {0}",
    "check": "檢查", "proved: command + check": "已證明：指令 + 檢查", "proved: command": "已證明：指令", "proved: independent check": "已證明：獨立檢查", "worker's word only": "只有工作者自己說的",
    "What must change? Comments you put on lines of this item are sent along.": "要改什麼？你在這個項目各行留的意見會一起送出。",
    "Send back to {0}": "退回給 {0}",
    "Say what must change in {0} first: a note, or a comment on a line.": "先說 {0} 要改什麼：寫一段說明，或在某一行留意見。",
    "Item {0} went back to {1}. Its checks and the gate run again when it is done.": "項目 {0} 已退回給 {1}。完成後，它的檢查和關卡會重跑。",
    "by {0} · after {1}": "負責：{0} · 在 {1} 之後", "by {0}": "負責：{0}",
    "Acceptance criteria": "驗收條件", "Run by the office": "由辦公室執行", "Output (last lines)": "輸出（最後幾行）", "No command was approved for this item.": "這個項目沒有核准任何指令。",
    "Checked by": "檢查者", "What the checker found": "檢查者的發現", "No check item rests on this one.": "沒有檢查項目針對這一項。", "PASS": "通過", "FAIL": "不通過",
    "Verdict and findings": "結論和發現", "The worker's own report": "工作者自己的回報",
    "Not integrated: still on the item's own branch": "尚未整合：還在項目自己的分支上", "Round {#0} (after being sent back)": "第 {0} 輪（退回之後）", "Round {#0}": "第 {0} 輪",
    "This item changed no files (or the plan ran without worktrees, so the office has no record of what it changed).": "這個項目沒有改任何檔案（或計畫沒有用 worktree 執行，所以辦公室沒有它改了什麼的記錄）。",
    "Nothing integrated yet.": "還沒有整合任何東西。", "Send it back": "退回",
    "{#0} comment on lines will be sent along": "會一併送出 {0} 則行內意見", "{#0} comments on lines will be sent along": "會一併送出 {0} 則行內意見", "Click a line number to comment on that line.": "點行號可以對那一行留意見。",
    "This plan has no gate: nothing was run on the whole result. It rests on the items' own proof below.": "這個計畫沒有關卡：沒有對整體結果執行任何檢查，只憑下面各項目自己的證明。",
    "Gate": "關卡", "run by the office on the whole result": "由辦公室對整體結果執行",
    "Review: {0}": "審閱：{0}", "Atrium review": "Atrium 審閱",
    "You have {#0} comment(s) that were not sent back. Merge branch {1} into your checkout now?": "你有 {0} 則意見還沒退回。現在把分支 {1} 合併進你的工作目錄？",
    "Merge branch {0} into your checkout now?": "現在把分支 {0} 合併進你的工作目錄？",
    "Landed: the plan's work is in your checkout.": "已合併：計畫的成果已在你的工作目錄裡。",
    "could not land {0}: it conflicts with what your checkout has now, in {1}. Nothing was changed. The branch has to take in the checkout first: ask the manager to bring it up to date, then land again.": "無法合併 {0}：它和你工作目錄目前的內容有衝突，衝突的檔案是 {1}。什麼都沒有改動。這個分支要先併入工作目錄目前的內容：請主管把它更新到最新，再合併一次。",
    "could not land {0} in {1}: {2}": "無法把 {0} 合併進 {1}：{2}",
    "Open pull request": "開 PR",
    "Push branch {0} to origin and open a pull request? This leaves your computer. The office then follows it through checks and review.": "把分支 {0} 推到 origin 並開 PR？這會把內容送出你的電腦。之後辦公室會跟著它走完檢查和審查。",
    "Pushed and opened as a pull request. The office follows it from here.": "已推送並開成 PR。接下來由辦公室跟進。",
    "Merge pull request": "合併 PR", "Merge {0} on GitHub now?": "現在在 GitHub 上合併 {0}？", "Merged on GitHub. Pull to get it into your checkout.": "已在 GitHub 上合併。pull 之後才會進你的工作目錄。",
    "The office's command failed": "辦公室的指令失敗", "The check said FAIL": "檢查判定不通過", "An item failed": "有項目失敗", "The gate failed": "關卡失敗", "Conflict with other work": "和其他工作衝突", "You sent it back": "你退回了", "The pull request showed a problem": "PR 出現問題",
    "Plans": "計畫", "{#0} file": "{0} 個檔案", "{#0} files": "{0} 個檔案", "By item": "依項目", "Everything that lands": "所有會合併的內容", "Unified": "合併顯示", "Side by side": "左右對照",
    "The plan changed since this page was loaded.": "這一頁載入之後，計畫有變動。", "Show the latest": "顯示最新",
    "The plan is at its gate: what you see is not final, and nothing can be landed or sent back until it stops.": "計畫正在跑關卡：你看到的還不是最後結果，停下來之前不能合併也不能退回。",
    "The plan is still running: what you see is not final, and nothing can be landed or sent back until it stops.": "計畫還在進行：你看到的還不是最後結果，停下來之前不能合併也不能退回。",
    "The plan is stuck: an item or the gate failed. Nothing can be landed. The manager has been told; you can also send an item back below.": "計畫卡住了：有項目或關卡失敗，什麼都不能合併。主管已收到通知；你也可以在下面把項目退回。",
    "This no longer merges cleanly into your checkout (it moved since the plan started). Land will refuse until that is resolved.": "它已經無法乾淨合併進你的工作目錄（計畫開始後工作目錄有變動）。解決之前無法合併。",
    "{#0} finished work item rests on the worker's word only: no command of the office passed on it and no check covers it. Read that one yourself.": "有 {0} 個已完成的項目只憑工作者自己的說法：沒有辦公室的指令通過，也沒有檢查涵蓋。請自己讀過。",
    "{#0} finished work items rest on the worker's word only: no command of the office passed on them and no check covers them. Read those yourself.": "有 {0} 個已完成的項目只憑工作者自己的說法：沒有辦公室的指令通過，也沒有檢查涵蓋。請自己讀過。",
    "Read these first: they are what proves the work, what it runs on, or where a mistake costs most.": "先讀這些：它們是證明成果的東西、成果賴以執行的東西，或出錯代價最高的地方。",
    "checks: {0}": "檢查：{0}", "review: {0}": "審查：{0}", "approved": "已核准", "changes requested": "要求修改", "review required": "需要審查",
    "merges cleanly": "可乾淨合併", "conflicts with its base": "和基底分支衝突", "merge state unknown": "合併狀態不明",
    "sent back {#0} time for it": "為此退回了 {0} 次", "sent back {#0} times for it": "為此退回了 {0} 次",
    "The office looks at it every minute: failing checks, requested changes and conflicts go back to a worker, and the fixed result is pushed again. You are asked to merge when it is green.": "辦公室每分鐘看一次：檢查失敗、被要求修改、有衝突，都會退回給工作者，修好後再推送。全部通過時會請你合併。",
    "Found on the way": "過程中發現的問題",
    "{#0} finding before it got here; later plans of this office are given them as lessons": "走到這裡之前有 {0} 項發現；這間辦公室之後的計畫會拿到這些當教訓",
    "{#0} findings before it got here; later plans of this office are given them as lessons": "走到這裡之前有 {0} 項發現；這間辦公室之後的計畫會拿到這些當教訓",
    "What was landed": "已合併的內容", "What Land would merge": "合併時會併入的內容", "No difference with your checkout.": "和你的工作目錄沒有差異。",
    "It was landed as a fast-forward, so there is no single merge to show. Use the By item view.": "它是以 fast-forward 合併的，所以沒有單一的合併可以顯示。請用「依項目」檢視。",
    "This plan has no branch (it ran without worktrees, or nothing was integrated yet).": "這個計畫沒有分支（沒有用 worktree 執行，或還沒整合任何東西）。",
    "How the plans went": "計畫的成績", "what trusting the office more would rest on": "要不要更信任辦公室，看的就是這個", "All": "全部",
    "{#0} of {#1} landed": "{1} 個中 {0} 個已合併", "{0} right the first time": "{0} 一次就對", "{0} you had to send back": "{0} 需要你退回", "{#0} stuck": "{0} 個卡住",
    "the office itself caught {#0} problem(s)": "辦公室自己抓到 {0} 個問題",
    "{#0} item · {1}": "{0} 個項目 · {1}", "{#0} items · {1}": "{0} 個項目 · {1}",
    "No approved plans yet. A plan shows up here once you approve it; when it is done, this is where you read it before landing.": "還沒有核准過的計畫。計畫核准後會出現在這裡；完成時，合併之前就在這裡讀它。",
    "There is no plan at this address (it may be from an earlier run of the hub).": "這個網址沒有計畫（可能是 hub 上一次執行時的）。", "All plans": "所有計畫",
    "← All plans": "← 所有計畫", "← Office": "← 辦公室", "Contents": "目錄", "{#0} item": "{0} 個項目", "{#0} items": "{0} 個項目",

    // ---- the connections ----
    "Connect": "連接", "Atrium connections": "Atrium 連接", "Connected": "已連接", "Can be connected": "可以連接的", "Nothing is connected yet.": "還沒有連接任何服務。",
    "Your accounts and services, connected to the office. The office starts each one and keeps what signs it in; agents of every vendor use it through the office, and never see the sign-in. You choose which offices may use a connection, and which of its tools are open.": "你的帳號和服務，連接到辦公室。每個連接由辦公室啟動並保管登入資料；各平台的 agent 都透過辦公室使用，看不到登入資料。哪些辦公室能用、開放哪些工具，由你決定。",
    "You are signed in from another computer: connections are shown here, and changed only on the computer the office runs on.": "你是從其他裝置登入的：這裡只能檢視，連接設定要在執行 hub 的電腦上修改。",
    "only on the computer the office runs on": "只能在執行 hub 的電腦上修改",
    "no connections configured": "這個 hub 沒有設定連接功能",
    "no active office": "沒有有效對象",
    "no effect": "無作用",
    // Which of a connection's changes can be made from where: wider only on the office's own network or the Mac.
    "This device is not on the office's own network: here you can untick offices and tools, not tick more. Opening it wider is done on that network at {0}, or on the computer the office runs on ({1}).": "這個裝置不在辦公室的區網裡：這裡只能取消勾選 office 和工具，不能多勾。擴大開放要在區網 {0} 或在辦公室所在的那台電腦（{1}）上做。",
    "This device is not on the office's own network: here you can untick offices and tools, not tick more. Opening it wider is done on the computer the office runs on ({0}).": "這個裝置不在辦公室的區網裡：這裡只能取消勾選 office 和工具，不能多勾。擴大開放要在辦公室所在的那台電腦（{0}）上做。",
    "From this address you can untick offices and tools, not tick more. Opening it wider is done on your home network at {0}, or on the computer the office runs on ({1}).": "從這個網址只能取消勾選 office 和工具，不能多勾。擴大開放要在家裡的區網 {0} 或在辦公室所在的那台電腦（{1}）上做。",
    "From this address you can untick offices and tools, not tick more. Opening it wider is done on the computer the office runs on ({0}).": "從這個網址只能取消勾選 office 和工具，不能多勾。擴大開放要在辦公室所在的那台電腦（{0}）上做。",
    "Reconnecting gives it back to whom it was open to: do it on your home network at {0}, or on the Mac that runs Atrium ({1}).": "重新連接會恢復開放範圍，要在家用區網 {0} 或在跑 Atrium 的 Mac（{1}）上做。",
    "Reconnecting gives it back to whom it was open to: do it on the Mac that runs Atrium ({0}).": "重新連接會恢復開放範圍，要在跑 Atrium 的 Mac（{0}）上做。",
    "Testing it, and deleting it with what signs it in, are done on the Mac that runs Atrium ({0}): on that Mac open {1}": "測試和刪除連線（連同登入資料）只能在跑 Atrium 的 Mac（{0}）上做：在那台 Mac 開 {1}",
    "On your home network open {0}, or on the Mac that runs Atrium ({1}) open {2}.": "請在家用區網開 {0}，或在跑 Atrium 的 Mac（{1}）上開 {2}。",
    "On the Mac that runs Atrium ({0}) open {1}.": "請在跑 Atrium 的 Mac（{0}）上開 {1}。",
    "Here, on the office's own network: turn a connection off and on, disconnect and reconnect it, and choose who may use it and which of its tools are open.": "在這裡（辦公室的區網）：可以停用和啟用、中斷和重新連接，也可以選開放對象和開放的工具。",
    "Here, away from the office's own network: turn a connection off and on, disconnect it, and untick who may use it and which of its tools are open.": "在這裡（不在辦公室的區網）：可以停用和啟用、中斷，也可以取消勾選開放對象和開放的工具。",
    "On your home network ({0}): also reconnect, and open it to more offices and tools.": "在家用區網（{0}）：還可以重新連接，以及開放給更多 office 和工具。",
    "On the office's own network: also reconnect, and open it to more offices and tools.": "在辦公室的區網：還可以重新連接，以及開放給更多 office 和工具。",
    "Only on the Mac that runs Atrium ({0}): connect a service, test it, sign in again, and delete a connection with what signs it in.": "只有在跑 Atrium 的 Mac（{0}）上：新增連線、測試、重新登入、刪除連線和登入資料。",
    // Disconnecting, turning off and reconnecting, and who would lose a connection.
    "disconnected": "已中斷", "Reconnect": "重新連接", "Reconnected.": "已重新連接。", "Delete with its sign-in": "刪除連線和登入資料", "Deleted.": "已刪除。",
    "Delete {0} and what signs it in? It cannot be reconnected afterwards.": "要刪除 {0} 和它的登入資料嗎？刪除後無法重新連接。",
    "Disconnected: no office may use it. Reconnect gives it back to whom it was open to.": "已中斷：目前沒有 office 能用。按重新連接會恢復成中斷前的開放範圍。",
    "Disconnect {0}?": "要中斷 {0} 嗎？", "Turn off {0}?": "要停用 {0} 嗎？", "Yes, disconnect": "確定中斷", "Yes, turn off": "確定停用",
    "Reading who uses it…": "正在讀取誰在用它…", "Could not read who uses it: {0}": "讀不到誰在用它：{0}",
    "These offices and posts lose it:": "這些 office／崗位會失去它：", "These offices and posts cannot read it while it is off:": "這些 office／崗位在暫停期間讀不到它：",
    "These routines cannot read it on their next run:": "這些排程下次執行會讀不到：", "These routines cannot read it while it is off:": "這些排程在暫停期間讀不到：",
    "{0} ({1}): last used {2}": "{0}（{1}）：最近一次使用 {2}", "{0} ({1}): not used yet": "{0}（{1}）：還沒用過",
    "No office or routine uses it now.": "目前沒有 office 或排程在用。",
    "What signs it in is kept, so it can be reconnected. To delete it completely, do it on the Mac that runs Atrium.": "中斷後登入資料會保留，可以重新連接；要完全刪除請在 Mac 上操作。",
    "Turned off, it keeps who may use it: turn it on to give it back.": "停用後開放對象會保留，按啟用就恢復。",
    // What the hub says when a change is refused from here, or cannot be made.
    "Opening a connection to more offices or tools is done on the office's own network or on the computer it runs on": "擴大開放要在區網或 Mac 上做。",
    "Reconnecting opens a connection again: that is done on the office's own network or on the computer it runs on": "重新連接會恢復開放範圍，要在區網或 Mac 上做。",
    "{0} is disconnected: reconnect it first": "{0} 已中斷：請先重新連接。", "{0} is not disconnected": "{0} 沒有中斷。",
    "{0} is an office of posts and cannot be selected directly. Select each post under it instead.": "「{0}」是職務辦公室，無法直接勾選；請勾選底下的個別職位。",
    "{0} is an office of posts, so selecting it does not grant access to its posts. Select the individual posts instead (you can uncheck it here).": "「{0}」是職務辦公室，勾選它不會開放給底下的職位；請改勾底下的個別職位（可直接取消這個勾選）。",
    "Saving…": "儲存中…",
    "does not start": "無法啟動", "{#0} of {#1} tools open": "{1} 個工具中開放 {0} 個", "every office": "所有辦公室", "{#0} offices": "{0} 間辦公室", "no office yet": "還沒指定辦公室",
    "Who may use it": "誰可以用", "Every office, every agent": "所有辦公室的所有 agent", "post": "職位",
    "Every agent of every project can use the open tools below. Keep to one office what holds your own mail or messages.": "每個專案的每個 agent 都能用下面開放的工具。放著你的信件或訊息的連接，請只開給一間辦公室。",
    "Open tools": "開放的工具",
    "Only what reads is opened when a service is connected. A tool that changes something (sends, deletes, marks) is opened here, by you.": "連接時只會開放讀取類的工具。會改動東西的工具（寄送、刪除、標記）要由你在這裡打開。",
    "Nothing is opened by itself on a server the office does not know: open each tool here, by you. What it says of its own tools is not taken on trust.": "辦公室不認得的 server，工具一個都不會自動打開：請你在這裡逐一打開。它對自己工具的說法（例如自稱唯讀）不會被採信。",
    "Moved here: open its tools one by one": "已移轉，請逐一打開工具",
    "Open {0} on {1}? It can change things in that account, and whoever may use this connection may then use it without asking you.": "要在 {1} 上開放 {0} 嗎？它能改動那個帳號裡的東西，之後可以用這個連接的人不用問你就能用它。",
    "changes things": "會改動", "It has not said what it offers yet. Test it.": "它還沒回報提供哪些工具。請按測試。",
    "Test": "測試", "Tested.": "已測試。", "Working…": "處理中…", "Turn off": "停用", "Turn on": "啟用", "checked {0}": "檢查於 {0}",
    "Disconnect": "中斷", "Disconnected.": "已中斷。",
    "Name (optional)": "名稱（選填）",
    "signed out": "已登出", "Signing in again is done on the Mac that runs Atrium: on that Mac open {0}": "重新登入要在跑 Atrium 的那台 Mac 上操作：在那台 Mac 開 {0}",
    "Sign in to another account": "登入另一個帳號", "Sign in again": "重新登入", "Open the sign-in page →": "打開登入頁面 →", "Waiting for you…": "等你操作…", "Signed in.": "已登入。",
    "When it no longer gets in: its sign-in ran out, or was taken by another computer": "連不上時使用：登入過期，或被另一台電腦搶走",
    "Account name, e.g. family": "帳號名稱，例如 family", "Phone (first time only)": "手機號碼（僅第一次）",
    // What the office itself says of a sign-in that ended (Yomi's own words are shown as they are).
    "the sign-in was cancelled": "登入已取消", "the office stopped": "辦公室停止了", "LINE did not sign in": "LINE 沒有登入成功",
    "LINE did not finish signing in within {#0} minutes": "LINE 沒有在 {0} 分鐘內完成登入", "it did not finish within {#0} minutes": "沒有在 {0} 分鐘內完成",
    "the phone number is written with its country code: +8869…": "手機號碼要加國碼：+8869…",
    "only +886 numbers are signed in from here; another country's once in a terminal, with --region": "這裡只能登入 +886 的號碼；其他國家的號碼請在終端機用 --region 登入一次",
    "Sign in on Google's page with the account this connection is for, and allow what it asks.": "在 Google 的頁面上用這個連接要用的帳號登入，並允許它要求的權限。",
    "Starting the LINE sign-in: a PIN shows here, to type on your main phone within 3 minutes.": "開始登入 LINE：這裡會出現一組 PIN，請在 3 分鐘內到主要手機上輸入。",
    "Signing in…": "登入中…", "A sign-in is under way: finish it on your phone as below, or press Cancel to stop it.": "登入進行中：照下面的步驟在手機上完成，或按「取消」停止。",
    "Waiting for the office to answer…": "等辦公室回應中…",
    "Sent: waiting for the office to start the sign-in…": "已送出：等辦公室開始登入…",
    "Signing in is done only on the Mac that runs Atrium": "登入只能在跑 Atrium 的 Mac 本機進行",
    "Signing in again is done only on the Mac that runs Atrium. Nothing was started. On that Mac open {0}": "重新登入只能在跑 Atrium 的 Mac 本機進行，這次什麼都沒有開始。請在那台 Mac 上開 {0}",
    "Nothing was sent: this page is not open on the Mac that runs Atrium. Open {0} on that Mac, then press Sign in again there.": "沒有送出：這個頁面不是在跑 Atrium 的 Mac 上開的。請在那台 Mac 上開 {0}，再按那裡的「重新登入」。",
    "On your main phone (the one LINE is registered on), close LINE completely from the background and open it again: a screen to type a verification code shows. Type the 6-digit PIN below, tick this computer (name: {0}), press User confirmation, then Allow or use biometrics. The phone may not show a notification.": "在主要手機（註冊 LINE 的那支）上，把 LINE 從背景完全關掉再重新打開，會出現「輸入認證碼」畫面。輸入下面的 6 位數 PIN，勾選這台電腦（名稱：{0}），按「用戶確認」，再按允許或做生物辨識。手機不一定會跳通知。",
    "Before you start, check on your phone:": "開始前，請先在手機上確認：",
    "In LINE: Home → Settings → Account → Allow login on other devices is on.": "LINE 的「主頁 → 設定 → 我的帳號 → 允許自其他裝置登入」已打開。",
    "Use your main phone: the one this LINE account is registered on.": "要用主要裝置：註冊這個 LINE 帳號的那支手機。",
    "The number this computer signs in with ends in {0}: it must match your LINE's number. If not, type yours below.": "這台電腦登入用的手機號碼末 3 碼是 {0}，要和你 LINE 綁定的號碼相符；不符的話，在下面填入你的號碼。",
    "No phone number is kept on this computer yet: type yours below (+886…).": "這台電腦還沒存過手機號碼：請在下面填入你的號碼（+886…）。",
    "The number kept on this computer could not be read: to be sure, type yours below (+886…).": "讀不到這台電腦存的號碼：保險起見，請在下面填入你的號碼（+886…）。",
    "Another phone number (optional, +886…)": "改用另一個號碼（選填，+886…）",
    "This PIN is no longer valid": "這組 PIN 已失效", "Make a new PIN": "重新產生 PIN",
    "LINE gives 3 minutes to type a PIN. A new PIN first ends this sign-in on this computer.": "LINE 只給 3 分鐘輸入 PIN。重新產生會先結束這台電腦上目前的登入，再拿一組新的。",
    "Ending the old PIN and asking LINE for a new one…": "正在結束舊的 PIN，向 LINE 要一組新的…",
    "LINE did not answer (410)": "LINE 沒有回應（410）",
    "LINE has made a PIN, but LINE is known to sometimes not push the screen to type it to your phone (Yomi known issue #8). If you opened LINE on your phone again and the screen has not shown within 1 minute, this is that problem: trying again usually does not help, so press Cancel first.": "LINE 已產生 PIN，但目前已知 LINE 有時不會把輸入畫面推到手機（yomi 已知問題 #8）。重開手機 LINE 後 1 分鐘內還是沒看到輸入畫面，就是這個問題，重試通常沒用，請先按取消。",
    "Yomi issue #8": "yomi 已知問題 #8（GitHub）", "Try again starts the sign-in afresh.": "按「重試」會重新開始登入。",
    "On your phone, press User confirmation, then Allow or use biometrics": "請在手機上按「用戶確認」，再按允許或做生物辨識",
    "Type this PIN in LINE on your main phone": "請在主要手機的 LINE 上輸入這組 PIN",
    "time left: {0}": "剩餘時間 {0}", "Time is up: waiting for LINE to answer": "時間到了，等 LINE 回覆中",
    "LINE did not get the PIN or the Allow on your phone in time, so it did not sign in.": "手機上沒有在時限內輸入 PIN 或按允許，所以這次沒有登入。",
    "It was not finished in time, so it did not sign in.": "沒有在時限內完成，所以這次沒有登入。",
    "You cancelled the sign-in. Nothing was signed in, and nothing in your account changed.": "你取消了這次登入。沒有登入，帳號裡也沒有任何改變。",
    "The office stopped while signing in, so it did not finish.": "登入到一半辦公室停止了，所以沒有完成。",
    "LINE did not sign in.": "LINE 沒有登入成功。", "It did not sign in.": "沒有登入成功。", "What it said": "它顯示的訊息",
    "Starting the LINE sign-in…": "正在開始 LINE 登入…",
    "Cancel stops the sign-in on this computer. Nothing in your account changes.": "「取消」會停止這台電腦上的登入，你的帳號不會有任何改變。",
    "Try again gives a new PIN: then close LINE on your phone completely and open it again to type it.": "按「重試」會給一組新的 PIN：接著把手機上的 LINE 完全關掉再打開，就能輸入。",
    "signing in…": "登入中…", "sign-in did not finish": "登入沒有完成",
    "Already connected: how its sign-in goes, and Sign in again, are on its card under Connected.": "已經連接了：登入進度和「重新登入」在上面「已連接」裡它的卡片。",
    "The office did not answer within 20 seconds. Try again.": "辦公室 20 秒內沒有回應，請再試一次。",
    "Could not reach the office: {0}": "連不到辦公室：{0}", "Cannot see how the sign-in goes: {0}. Trying again…": "看不到登入進度：{0}。正在重試…",
    "nobody signed in within 5 minutes": "5 分鐘內沒有人登入", "{#0} connected": "已連接 {0} 個", "none found on this computer": "這台電腦上沒找到", "Account": "帳號",
    "One connection per Google account. Sign in to another account here: Google's page opens in your browser, on this computer.": "一個 Google 帳號一個連接。要加別的帳號就在這裡登入：Google 的頁面會在這台電腦的瀏覽器裡打開。",
    "Your LINE account, through Yomi. LINE lets one computer be signed in at a time: signing in here signs out LINE on any other computer.": "你的 LINE 帳號，透過 Yomi。LINE 同時間只能有一台電腦登入：在這裡登入會把其他電腦上的 LINE 登出。", "Connected. Choose who may use it.": "已連接。請選擇誰可以用。", "connected": "已連接",
    "Connecting…": "連接中…", "Connect another": "再連一個",
    "Set up on this computer, in the hub's MCP file.": "已在這台電腦上設定好（在 hub 的 MCP 檔裡）。",
    "From a plugin": "從 plugin 加入", "A plugin in a folder": "資料夾裡的 plugin", "Preview": "預覽", "Reading…": "讀取中…", "Plugin folder": "plugin 資料夾",
    "Plugin folder on this Mac, e.g. ~/plugins/attio": "這台 Mac 上的 plugin 資料夾，例如 ~/plugins/attio",
    "Programs a plugin brings to run on this computer are never run: only its remote (https) MCP servers can be added.": "plugin 自帶的本機程式一律不執行：只有它的遠端（https）MCP 可以加入。",
    "Shows what a plugin in a folder would add, what of it is left out and why, and what it would use. Nothing is added yet.": "看一個資料夾裡的 plugin 會加入什麼、哪些部分會略過和原因、會用到哪些權限。這裡還不會加入任何東西。",
    "A plugin is read from a folder on the Mac that runs Atrium, so this is done on that Mac ({0}): open {1} there.": "plugin 是從跑 Atrium 的那台 Mac 上的資料夾讀的，所以要在那台 Mac（{0}）上操作：在那台 Mac 開 {1}。",
    "Remote MCP servers it would add ({#0})": "會加入的遠端 MCP（{0} 個）", "Left out, and why ({#0})": "會略過的部分和原因（{0} 項）", "What it would use": "會用到的權限",
    "None: this plugin adds no remote MCP server.": "沒有：這個 plugin 不會加入任何遠端 MCP。", "Nothing is left out.": "沒有要略過的部分。",
    "Fields the office does not follow:": "辦公室不採用的欄位：", "You fill in:": "要你填的值：", "secret": "機密", "connects to": "連到",
    "Headers sent to it:": "會送出的標頭：", "Access it asks for (OAuth scopes):": "要求的權限（OAuth scopes）：",
    "Signs in with OAuth in your browser": "用 OAuth 在瀏覽器登入", "Needs a key or token you type in": "需要你填入金鑰或 token", "No sign-in": "不用登入",
    "Nothing: no server would be added.": "沒有：不會加入任何服務。",
    "Which tools a server offers is known only once it is connected; every tool starts closed until you open it.": "服務有哪些工具，要連上之後才知道；每個工具一開始都是關閉的，要你自己打開。",
    "This is a preview only: nothing has been added.": "這只是預覽，還沒有加入任何東西。",
    "cannot be used on this computer": "這台電腦不能用", "Why:": "原因：", "What to do:": "怎麼做：",
    "This Mac does not have Yomi (LINE's connector) installed yet.": "這台 Mac 還沒安裝 Yomi（LINE 的連接程式）。",
    "In Terminal on this Mac, run the command below, then reload this page.": "在這台 Mac 打開「終端機」，執行下面這行指令；裝好後重新整理這個頁面。",
    "This is a remote (URL) MCP server.": "這是遠端網址型的 MCP。",
    "Atrium cannot connect remote MCP servers yet. It can be connected here once that support is finished.": "Atrium 還不能連遠端 MCP；等遠端 MCP 支援完成，就能在這裡連接。",
    "Its entry in the hub's MCP file has no command to start it.": "它在 hub 的 MCP 檔裡沒有寫要啟動的指令（command）。",
    "Give it a command in data/mcp.json, or take it out.": "在 data/mcp.json 幫它補上 command，或把它拿掉。",
    "What this service runs with is not installed on this computer.": "這個服務需要的程式沒有裝在這台電腦上。",
    "Install it on this computer, then reload this page.": "在這台電腦裝好它，再重新整理這個頁面。",
    "Notion's own MCP server. In Notion: Settings, Connections, Develop or manage integrations, New integration; copy its secret, then share the pages it is to see with the integration.": "Notion 官方的 MCP server。在 Notion：設定 › 連接 › 開發或管理整合 › 新增整合；複製它的密鑰，再把要讓它看的頁面分享給這個整合。",
    "Integration secret (ntn_…)": "整合密鑰（ntn_…）",
    "A service that is not listed is added to the hub's MCP file on this computer (data/mcp.json); it then shows here to connect, with every tool closed until you open it.": "清單上沒有的服務，要在這台電腦上加進 hub 的 MCP 檔（data/mcp.json）；加了之後會出現在這裡，工具全部關著，等你逐一打開。",

    // ---- to what is not read, to the end, and long answers folded ----
    "Not read from here": "以下是未讀", "{#0} not read: to the first of them": "{0} 則未讀：跳到最早的一則",
    "To the end": "回到最新", "To the end: {#0} new": "回到最新：有 {0} 則新回覆",
    "Show all of it": "展開", "Show less": "收合",
    // ---- whose conversation it is, and the way back out of an office ----
    "Front desk": "櫃台", "All offices": "所有辦公室",
    // ---- a long conversation ----
    "Load earlier": "載入更早的",
    // ---- a hub that is older than the page, and what a phone calls its pictures ----
    "The hub's program has been updated. It takes effect once the hub is started again.": "hub 的程式已更新，重新啟動後才會生效。",
    "The hub has to be started again before files can be sent along.": "hub 需要重新啟動才能附檔。",
    "The hub is not the version this page is for. Start the hub again.": "hub 的版本和這個頁面不符，請重新啟動 hub。",
    "This kind of file cannot be sent along: {0}. These can: {1}": "不支援這種檔案類型：{0}。可以附的格式：{1}",
    "file type \"{0}\" is not allowed (supported: {1})": "不允許 {0} 類型的檔案（可以附的格式：{1}）",
    "file has no extension and its content is not a recognized image (supported: {0})": "檔名沒有副檔名，內容也不是認得的圖片（可以附的格式：{0}）",
    "upload timed out": "上傳逾時", "request body exceeds {0}": "內容超過 {0}",
    // ---- files sent along with a message ----
    "Reply to {0}": "回覆 {0}", "Reply to your own message": "回覆你自己的訊息", "Goes to {0}": "會送給 {0}", "Point {#0}: ": "第 {0} 題：", "Cancel the reply": "取消回覆",
    "Answer it in the conversation, with the question above the box": "在對話裡回答，輸入框上方會帶著這一題",
    "It is answered with its buttons, not in words. To say something about the work, reply to its answer in the conversation.": "這張用上面的按鈕回應，不能用文字回覆。要針對這份工作說話，請在對話裡回覆它的回答。",
    "It waits in its terminal: open the terminal and answer there. A reply in the conversation does not reach it.": "它在終端機裡等你：打開終端機在那裡回答。在對話裡回覆它收不到。",
    "It is answered with its buttons, not in words.": "這張用上面的按鈕回應，不能用文字回覆。",
    "The hub does not answer, so no reply can be sent now: wait until it is back, or reload the page.": "hub 沒有回應，現在送不出回覆：等它恢復，或重新載入頁面。",
    "Reply": "回覆", "Reply to point {#0}: ": "回覆第 {0} 題：", "Reply to point {#0}": "回覆第 {0} 題", "Reply to this message": "回覆這則", "Select text": "選取文字", "Copy": "複製",
    "Copying was not allowed here: choose Select text and copy it with the phone's own menu.": "這裡不允許直接複製：請選「選取文字」，再用手機的選單複製。",
    "Nobody here takes messages yet: hire a front desk or a manager first.": "這裡還沒有人可以收訊息：先雇用前台或經理。",
    "Still at work: it can be replied to once it is done. To add something, just send a new message.": "還在處理，做完才能回覆這則。要補充就直接傳新訊息。",
    "Point {#0}": "第 {0} 題", "To the message": "到原訊息", "To the message, in {0}": "到原訊息（在 {0}）", "In {0}: press to go there": "在 {0}：點一下切過去",
    "The message it answers is not here any more.": "原訊息已不在了。", "The message it answers was cancelled; it cannot be gone to.": "原訊息已取消，沒辦法跳過去。",
    "The message it answers is not in this conversation.": "原訊息不在這段對話裡。", "That question was answered already; it is no longer waiting on you.": "那一題已經回答過，不在待你處理裡了。",
    "The message is further up: {#0} more were drawn. Press the quote again to go on.": "原訊息還在更上面：已多載入 {0} 則，再點一次引用繼續找。",
    "Attach files": "附加檔案", "Try again": "重試", "Remove": "移除", "Download": "下載", "Show the picture": "看大圖",
    "Drop the files here to send them along": "把檔案放到這裡就會附上", "Wait until the files are up.": "檔案還在上傳，請稍候。",
    "Try the file that was not sent up again, or remove it.": "有檔案上傳失敗，請重試或移除。",
    "At most {#0} files go with one message.": "一則訊息最多附 {0} 個檔案。", "This kind of file cannot be sent along: {0}": "不支援這種檔案類型：{0}",
    "Too large, {0} at most: {1}": "檔案太大（上限 {0}）：{1}", "This file is empty: {0}": "這個檔案是空的：{0}", "Not sent up: {0} ({1})": "上傳失敗：{0}（{1}）",
    "Attachment expired": "附件已過期", "This file is no longer kept.": "這個附件已過期，無法取回。",
    // What the hub says when it does not take a file.
    "the connection was lost": "連線中斷", "the hub refused ({0})": "hub 拒絕了（{0}）", "file is empty": "檔案是空的", "file type \"{0}\" is not allowed": "不允許 {0} 類型的檔案",
    "file exceeds the {0} limit": "檔案超過 {0} 的上限", "file content does not match .{0}": "檔案內容和副檔名 .{0} 不符", "uploads storage limit ({0}) is full": "上傳空間（{0}）已滿",
    "at most {#0} attachments per message": "每則訊息最多 {0} 個附件", "say what you want or attach a file": "請輸入內容或附上檔案",
    "missing X-Filename header": "缺少檔名", "attachment not found": "找不到這個附件",

    // ---- hub restart ----
    "Hub": "Hub", "Restart hub": "重開 hub", "Restarting…": "正在重開…", "Go to settings to restart": "到設定重開",
    "Restart the hub so program updates take effect. Agents keep running in their terminals.": "重開 hub 讓更新的程式生效。Agent 會在終端機裡繼續執行。",
    "The hub cannot be restarted from a public address or proxy. On your home network open {0} instead, or do it on the computer the office runs on ({1}).": "從對外網址或代理伺服器無法重開 hub。請在家用網路改開 {0}，或在跑 Atrium 的電腦（{1}）上按。",
    "The hub cannot be restarted from a public address or proxy. Do it on the computer the office runs on ({0}).": "從對外網址或代理伺服器無法重開 hub。請在跑 Atrium 的電腦（{0}）上按。",
    "This device is not on the office's own network, so the hub cannot be restarted from it. On that network open {0}, or do it on the computer the office runs on ({1}).": "這個裝置不在辦公室的區網裡，無法重開 hub。請連上區網改開 {0}，或在跑 Atrium 的電腦（{1}）上按。",
    "This device is not on the office's own network, so the hub cannot be restarted from it. Do it on the computer the office runs on ({0}).": "這個裝置不在辦公室的區網裡，無法重開 hub。請在跑 Atrium 的電腦（{0}）上按。",
    "This hub was not started by launchd, so nothing would start it again. Restart it manually in a terminal on the computer the office runs on.": "這個 hub 不是由 launchd 啟動的，退出後不會自動拉起。請在跑 Atrium 的電腦終端機手動重開。",
    "The hub is already restarting. Wait a moment for it to come back.": "hub 已經在重新啟動中，請稍候恢復。",
    "Sign in first to restart the hub.": "請先登入再重開 hub。",
    "This hub does not support restarting from the page yet. Restart it from a terminal on the computer the office runs on.": "這個版本的 hub 還不支援從頁面重開。請在跑 Atrium 的電腦終端機手動重開。",
    "The hub cannot be restarted from here.": "無法從這裡重開 hub。",
    "Restart the hub now?": "現在要重開 hub 嗎？",
    "Running ({#0}) — turns will be picked up again after the restart:": "進行中 {0} 件（回合會接回）：",
    "will not resume": "不會接回",
    "No tasks are running right now.": "目前沒有進行中的工作。",
    "Queued ({#0}) — will stay queued and run after the restart:": "排隊中 {0} 件（重開後照排）：",
    "No tasks are queued.": "目前沒有排隊中的工作。",
    "… and {#0} more": "……另外還有 {0} 件",
    "Warning: meeting in progress — it will NOT survive a restart": "警告：有會議正在進行——重開後會議接不回",
    "Meetings are kept in memory only. Restarting now will discard proposals and the meeting will not come back.": "會議只存在記憶體裡，現在重開會遺失提案且無法恢復。",
    "Running gate(s) will be interrupted and run again from the start:": "進行中的關卡（gate）會中斷，重開後從頭重跑：",
    "Running verify command(s) will be interrupted and run again after the restart:": "進行中的驗證（verify）會中斷，重開後重跑：",
    "Connection sign-in in progress will be interrupted: {0}": "進行中的連線登入會中斷：{0}",
    "{#0} open terminal view will disconnect briefly (agent terminals keep running; this page will reconnect).": "有 {0} 個開著的終端機畫面會暫時斷線（agent 終端機不受影響，這個頁面會自動重連）。",
    "{#0} open terminal views will disconnect briefly (agent terminals keep running; this page will reconnect).": "有 {0} 個開著的終端機畫面會暫時斷線（agent 終端機不受影響，這個頁面會自動重連）。",
    "Downtime is about 5–15 seconds. Agents keep running, queued work and sign-in stay, and open terminal views will reconnect after recovery.": "停機約 5–15 秒。Agent 會繼續執行、排隊工作與登入狀態保留，已開的終端機畫面恢復後會自動重連。",
    "Work that a restart would interrupt is running:": "以下工作會被重開中斷或遺失：",
    "Force restart the hub anyway?": "確定要強制重開 hub 嗎？",
    "Restarting the hub… This page will come back automatically.": "正在重開 hub… 完成後會自動恢復。",
    "Hub restarted.": "hub 已重開。",
    "The hub did not come back within 60 seconds.": "超過 60 秒仍未恢復，hub 沒有回應。",
    "Retry": "重試",
    "gate: {0}": "關卡：{0}", "verify: {0}": "驗證：{0}", "meeting: {0}": "會議：{0}", "merging a meeting's proposals: {0}": "正在整理會議提案：{0}",
    "the hub is restarted only on this computer or from its own network, signed in": "只能在執行 hub 的電腦上，或從同一區網登入後重開 hub",
    "this hub was not started by launchd, so nothing would start it again: restart it in a terminal": "這個 hub 不是由 launchd 啟動的，請在終端機手動重開",
    "the hub is restarting already": "hub 已經在重開中",
    "work is under way that a restart would stop": "有會被重開中斷的工作正在進行",

    // ---- signing in ----
    "This office runs on another computer. Its password, please.": "這間辦公室在另一台電腦上執行。請輸入它的密碼。", "Password": "密碼", "Sign in": "登入",
    "That did not work.": "沒有成功。", "The office does not answer.": "辦公室沒有回應。", "wrong password": "密碼錯誤",
  };

  const exact = new Map(), patterns = [];
  for (const [en, zh] of Object.entries(ZH)) {
    if (!/\{#?\d\}/.test(en)) { exact.set(en, zh); continue; }
    const order = [];
    const source = en.split(/(\{#?\d\})/).map((part) => {
      const m = /^\{(#?)(\d)\}$/.exec(part);
      if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      order.push(m[2]);
      return m[1] ? "(\\d+)" : "([\\s\\S]+?)";
    }).join("");
    patterns.push({ re: new RegExp("^" + source + "$"), zh, order, weight: en.replace(/\{#?\d\}/g, "").length });
  }
  // The most specific first: "{0} of {1} working" before "{0} working".
  patterns.sort((a, b) => b.weight - a.weight);
  const seen = new Map();

  const api = {
    lang: "en",
    /** `text` in the language in use; itself when there is nothing for it. */
    tr(text) {
      if (api.lang !== "zh-TW" || typeof text !== "string" || !text) return text;
      const hit = exact.get(text);
      if (hit !== undefined) return hit;
      if (seen.has(text)) return seen.get(text);
      let out = text;
      for (const p of patterns) {
        const m = p.re.exec(text);
        if (!m) continue;
        const got = {};
        p.order.forEach((n, i) => { got[n] = exact.get(m[i + 1]) ?? m[i + 1]; });
        out = p.zh.replace(/\{(\d)\}/g, (_, n) => got[n] ?? "");
        break;
      }
      if (seen.size > 3000) seen.clear();
      seen.set(text, out);
      return out;
    },
  };
  /**
   * Ask the user to confirm, in the page itself and in its language: resolves true on OK,
   * false on Cancel, Esc or a click beside it.
   */
  api.ask = (text) => new Promise((done) => {
    const el = (tag, style, kids) => { const n = document.createElement(tag); n.style.cssText = style; for (const k of kids || []) n.append(k); return n; };
    const no = el("button", "font:inherit;padding:7px 16px;border-radius:8px;border:1px solid var(--line,#ccd);background:transparent;color:inherit;cursor:pointer", [api.tr("Cancel")]);
    const yes = el("button", "font:inherit;font-weight:600;padding:7px 16px;border-radius:8px;border:1px solid var(--accent,#2f6feb);background:var(--accent,#2f6feb);color:#fff;cursor:pointer", [api.tr("OK")]);
    const body = typeof text === "string" ? api.tr(text) : text;
    const box = el("dialog", "box-sizing:border-box;width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow-y:auto;padding:20px;border:1px solid var(--line,#ccd);border-radius:12px;background:var(--panel,#fff);color:var(--text,#1c2128);font:inherit;box-shadow:0 12px 40px rgba(0,0,0,.28)", [
      el("div", "white-space:pre-wrap;line-height:1.55;overflow-wrap:anywhere", [body]),
      el("div", "display:flex;gap:8px;justify-content:flex-end;margin-top:18px", [no, yes]),
    ]);
    const end = (ok) => { box.close(); box.remove(); done(ok); };
    no.onclick = () => end(false);
    yes.onclick = () => end(true);
    box.addEventListener("cancel", (e) => { e.preventDefault(); end(false); });
    box.addEventListener("click", (e) => { if (e.target === box) end(false); });
    document.body.append(box);
    box.showModal();
    yes.focus();
  });
  return api;
})();
if (typeof module !== "undefined") module.exports = I18N;
