# Atrium

An outer loop for AI coding agents from different vendors. Atrium does not write code: a
manager agent plans, worker agents in their own git worktrees do the work, and the hub in
between schedules the plan, **proves the work itself**, follows it until it can be landed,
and comes to you only for what is yours to decide.

Every agent runs as its vendor's own interactive CLI in a terminal of
[herdr-core](https://github.com/herdrdev/herdr-core) (`hc`), the runtime under the
[Herdr app](https://herdr.dev). You watch and answer the agents in the app; Atrium adds a
panel there with what needs you and the office's settings. There is no other UI.

| Platform | Started as | State |
|---|---|---|
| Claude Code | `claude` with the office tools in `--mcp-config` | run for real |
| Codex | `codex --no-daemon` with the office tools in `-c mcp_servers.office…` | run for real |
| Pi | `pi -e <extension>` that registers the office tools | written and unit-tested, **not yet run with a real Pi** (no provider was signed in) |
| Antigravity (`agy`) | `agy --settings …`, run for real as a worker; needs one step of yours first | it reads MCP servers only from its global configuration: run `node herdr-app/install.mjs --agy` once (see below) |

## Requirements

- Node.js 25+ (native TypeScript execution and `node:sqlite`; no npm dependencies)
- The Herdr app with herdr-core (`hc` in `~/.local/bin`)
- The vendor CLIs you want to use, installed and signed in

## Run

```sh
node herdr-app/install.mjs            # once: the Atrium panel and the layout "atrium-office"
herdr-app do layout.switch --name atrium-office
npm start                             # the hub, http://127.0.0.1:4800
npm test
```

The installer copies the mod to `~/.config/herdr-app/mods/atrium` and writes the layout
`atrium-office`: a layout you already have with the panel under its list of spaces. It starts
from the `office` layout of [Office for Herdr](https://github.com/DustyPolk/herdr-office) when
that is installed (optional: it adds the picture of the office), and from Herdr's own `main`
otherwise. `--hub` and `--base` change the hub address and the layout it starts from; a layout
without a list of spaces gets the panel to the right of the office picture or of the work area,
`--width` wide. Run it again after updating Atrium.

`npm start` and `npm test` first check that Node is new enough: an older one cannot run the
`.ts` files (`ERR_UNKNOWN_FILE_EXTENSION`).

### Tests

`npm test` runs every `test/**/*.test.ts`, the files side by side (`npm test -- <files or options>`
runs those instead). It starts them through `scripts/test.mjs`, which first drops from `PATH` the
folders that are not there: npm puts nine in front of it, and on macOS every program started by
name (git, thousands of times) is held back by each one tried in vain, which made the whole run
take twice as long under npm as under `node --test` itself. Most tests read the code or drive the
hub in the test's own process. The ones named `test/e2e-*.test.ts` use the page in a real browser
(the office's own Playwright, which the hub installs into `data/tools/playwright` the first time
it starts) against a hub of their own: fake agents, throwaway data, and a port the system gives,
so no two files meet and none touches the office on 4800. What they share is in `test/e2e.ts`.
There is one file for each part of the page:

| File | What it uses |
| --- | --- |
| `e2e-app` | the whole page: one walk through every tab, and its columns at each width |
| `e2e-desk` | the front desk's box: Enter, an input method, a phone; what waits on you, added for the desk and shown nowhere; an answer to a question, refused from another office, and its card |
| `e2e-person` | a person's view: the live terminal, on the old page and on `/app2` (there with `person` in `MOVED`; the box and the keys are found by the name each page gives them, what is measured is the same) |
| `e2e-term` | a person's panel on `/app2` only (it opens `/app2` whatever `ATRIUM_E2E_PAGE` names): the head, the conversation and their terminal changed between, the terminal only read, the terminal live (what is typed as the office gets it, one line to the office, 重新連線), xterm not loading, the keys, a phone with its keyboard open, dark and light, 停止, 正在做 and 到終端機回答 in the conversation and 開終端機 on a card, `MOVED.push("person")` and `MOVED.push("stop")` taken out; and what goes wrong: someone with no terminal, the office out of reach, the browser signed out, two tabs at one person's live terminal, the person let go while their panel is open |
| `web-term` | not a browser's: the same panel drawn in node (`test/vendor/react-dom-server.js`) and its stores given a window of the test's own. The keys and their bytes (the old page's nine read from `app.html`), Ctrl and Alt locked, base64 as the office takes it, what the head says for each state, the screen made to be read and as it is with the awkward words to the letter, when the screen is asked for and when not, xterm put on the page once, 停止 and its sentences, 正在做, and from `shell.css` that the head's buttons are 44px on a phone |
| `e2e-needs` | 待辦: selecting a card's text while the page is read again, with a routine's report beside the cards (on either page: it names `needs` and `reports`, and both are in `MOVED`), a refused command's card |
| `web-gates` | not a browser's: what lets something through, drawn in node and pressed through `need-store.js` with a window of the test's own. Every look of a refused command, a plan to land, a branch and a pull request with its buttons; what is asked once more and that nothing is sent before; what the office says when it does not take a press, every sentence read from its source, each said in Chinese; where 開 GitHub may lead; D1's cards again without `gates` |
| `e2e-todo` | 待辦 on `/app2` only (skipped, saying so, when `ATRIUM_E2E_PAGE` names another page or `needs` is not in `MOVED`): its two parts and their numbers, every card a real hub makes with what can be pressed on it, a card decided on the old page saying so; answering on a card (a question, a plan, a hand-over, a stuck plan), putting one aside, 知道了 and 看過了, words half written and a selection while the list is read again, a card dealt with elsewhere, a phone; a card's own address (`#needs/<its id>`), one that names no card, and the row in a person's panel that leads to their cards; a plan's gate (換關卡 sends `gate:` and the command once and the plan runs with it, 不用關卡 at the second press, a command half written over a reload, 12 items all there unfolded with 共 12 個項目, a megabyte said to be too long) |
| `e2e-gates` | what lets something through, on `/app2` only (skipped, saying so, on another page or while `needs` or `gates` is not in `MOVED`), against a real git repository: a finished plan's card (合併 lands in the project folder's main at the second press, 改開 PR says in Chinese why it was not opened when there is no GitHub, 重跑關卡 and 解衝突 are sent once, 略過), a branch's of its own (landed, deleted, one that did not pass sent back or landed anyway, verified again, one being verified, a clash resolved or judged, a clash that came after the page read it, 知道了 and 略過), a pull request's with gh stood in for (在 GitHub 合併 at the second press and once, refused in Chinese when nobody is signed in, the links, one that is stuck); for each, the same card in two tabs done once, a phone, a name that would be markup, D1's card again without `gates`; and a rule half written, a question that waits for its second press, a selection and the scroll kept while the list is read again. Its head says which looks a real hub cannot be brought to and how they are had |
| `e2e-plan` | a plan that clashes with what landed before it |
| `needs-git` | not a browser's: 待辦 read off a real git repository. What git said is kept while the folder's HEAD and its branches stand where they did, so listing again starts no git but the one that says where they are (counted, not timed); and in every look a card has, the kept answer is what git would say now |
| `needs-words` | not a browser's: the words the office writes on a card, in Chinese, are the glossary's (專案資料夾, 負責人, 同事, 辦公室, 提交, 推送, 照樣合併), a card does not teach what to type, a project is named by its folder and never by its whole path, and an answer in the older words is still taken |
| `e2e-connections` | Google's card, a connection restarted |
| `e2e-settings` | a duty's sandbox |
| `e2e-app2` | the page written again in React (`/app2`): its frame, changing `/app` over and back, what stands when it fails, and 工作中 beside the old page's while the hub changes |
| `e2e-talk` | `/app2` only: a person's whole conversation from a made-up record, kept up to date with nothing drawn again; no record, a broken part, a slow load, a browser not signed in |
| `e2e-say` | saying something to a person from their panel, on both pages: sent once, an input method, a phone; and on `/app2` what became of what was said, what is half written, why it was not sent, the box broken, a colleague offline |
| `web-front` | not a browser's: the front desk's conversation on `/app2`, drawn in node and pressed through its stores with a window of the test's own. How the conversation is read (row for row as the old page reads it), an answer's Markdown (element for element as the old page's, and nothing written becomes an element), every kind of row, 現況, a question's card and a terminal's choices, the box and what became of what was asked, files, where the conversation rests, 較早的要求有新回答, and the page with and without `chat` in `MOVED`; replying to one answer, matters and their names, marks and tabs (`things.js`), what waits on the user and what the box says with nothing chosen, an answer written before what was said next, and taking back what waits its turn |
| `e2e-front` | the front desk's conversation and its box, on `/app2` only (skipped, saying so, when `ATRIUM_E2E_PAGE` names another page or `chat` is not in `MOVED`), at 1440×900 and 390×844: a thing said and still there on a page loaded again, the samples as written; what is half written while the office is read again; files chosen, pasted and dropped, and those sent with what was said; a document an answer shared; where the conversation rests and 最新; 較早的要求有新回答; 送出中, 排隊中, 處理中, 沒送出; marked words; 更早的對話; one office alone; a question answered here or in 待辦; a terminal's choices; no front desk; several offices and no one chosen; what waits its turn taken back and written again (收回, 改, too late, a hub that does not know how, and without `queue`); a picture that is up shown small on a page loaded again; 較早的要求有新回答 coming while the conversation rests at what was said last |
| `e2e-reply` | replying to one answer and matters in the front desk's conversation, on `/app2` only (skipped, saying so, when `ATRIUM_E2E_PAGE` names another page or `chat` or `reply` is not in `MOVED`), at 1440×900 and 390×844: 回覆 under an answer, the line over the box, what the office is sent, × , a page loaded again, a lead's answer the desk passed on, and the page without the line that adds `reply`; two matters taken up in turn, their marks and tabs, one shown alone, the six grounds read in both themes; nothing chosen (新的一件事, the one thing that waits, asked which of two or more); an answer written before what was said next (390×844 only); and in the light theme, one matter and one office alone at once, a page loaded again, and a reply to a message the office has no more |
| `withdraw` | not a browser's: taking back what waits its turn, against a hub with fake agents. What is taken back is cancelled and its words given back; what is being read, has ended, is not the user's or is not there is refused with why and nothing changes; the route answers a signed-in browser alone |
| `web-reports` | not a browser's: 回報 on `/app2`, in node. How a report is read (`report-model.js`: the list with its earlier pages, who said it, how long ago, what went wrong in a run in three sentences); what is marked, through `report-store.js` with a window of the test's own (read, all read, answered and not answered after all, earlier reports, a press sent once, why one was not taken); how the list and an opened report are drawn, the awkward words as text |
| `e2e-reports` | 回報 and 有新結果, on `/app2` only (skipped, saying so, when `ATRIUM_E2E_PAGE` names another page or `reports` is not in `MOVED`), at 1440×900 and 390×844: a routine's report in the list and still there on a page loaded again; 全部已讀, 更早的回報, ✓ 標示已回覆; a report opened (read, its text, what went wrong, 待回覆 and back, 找他, a document's card, Esc); what is marked and where the reader is while the office is read again, in both themes; 有新結果 on the floor and without `fresh`; no report at all; the office out of reach; a browser not signed in; two pages of one browser; the number on a phone's tab |
| `e2e-cards` | `/app2` only: the messages between people in a conversation as cards: found by from whom to whom, kept as the nodes they were, a card that breaks alone, a phone |

```sh
node --test test/e2e-needs.test.ts                        # one part
node --test test/e2e-*.test.ts                            # every part, nothing else
node --test --test-name-pattern="refused" test/e2e-needs.test.ts   # one test of a part
ATRIUM_E2E_PAGE=/next node --test test/e2e-*.test.ts      # the same tests on a page served at another path
ATRIUM_E2E_PAGE=/app2 node --test test/e2e-*.test.ts      # on the page written again: what it has runs, the rest is skipped by name
node --test test/web-shell.test.ts test/web-board.test.ts test/web-talk.test.ts test/web-say.test.ts # the new page's parts drawn in node, no browser
```

- **The new page (`/app2`)** has three kinds of test. Its parts are drawn in node and compared as
  HTML (`test/web-shell.test.ts` the frame, `test/web-board.test.ts` 工作中, `test/web-talk.test.ts`
  a person's conversation, `test/web-say.test.ts` the box that speaks to them, `test/web-needs.test.ts`
  待辦: how a card is read, held to the hub's own `decides()`, how the list and a card are drawn, and what a press on a card does: `need-store.js`, with a window of the test's own; `test/web-states.test.ts` the state a person is in: a sign and a word, and without `states` the drawing as it was). `test/e2e-app2.test.ts`,
  `test/e2e-talk.test.ts` and `test/e2e-say.test.ts` use it in a browser; 前台 has `test/web-front.test.ts` in node and `test/e2e-front.test.ts` in a browser. And a test of what both pages have is written
  `for (const PAGE of PAGES) test(...)` (`PAGES` of `test/e2e.ts`): `npm test` runs it on `/app`
  and on `/app2`, each in its turn (today the columns at each width, in `e2e-app`, and saying
  something to a person, in `e2e-say`). A test of a part
  the new page does not have yet begins with `if (!moved(t, "reports")) return;`: on `/app` that is
  nothing, and with `ATRIUM_E2E_PAGE=/app2` the test is **skipped** and says
  「這一塊還沒搬到新畫面」 with the part's name, so nothing passes there without having looked.
  A part is moved by adding its tab to `MOVED` (`src/hub/web/place.js`): its tests then run there.
  待辦 is moved (its two parts, 要你決定 and 讓你知道, the numbers that count the first, and answering
  on a card), and so are the buttons that allow what was refused and that land ("gates"). A test
  names every part it uses (`moved(t, "needs", "reports")`, see `PARTS`): the first test of
  `e2e-needs` reads a report beside the cards, so it names both; 回報 is moved too, and it runs on `/app2`.

- `ATRIUM_E2E_PAGE` is the path of the page the tests open on their hub (default `/app`). They
  find things by what a person is told (a part's name, a button's words, the text), not by how
  the page is written, so a page at another path that keeps those names is given the same tests
  unchanged. A path the hub does not serve fails every test that opens it, and says so.
- Without Playwright on the computer the browser tests are **skipped**, and each says so and how
  to make it run. `ATRIUM_E2E=require`, or `CI` set (to anything but `0` or `false`), makes that a
  **failure** instead: a run that was to prove the page works cannot pass without having opened it.
- **A gate** (see [Acceptance criteria and the gate](#acceptance-criteria-and-the-gate)) that is
  to prove a change to the page carries it: `ATRIUM_E2E=require npm test`, or for the browser
  tests alone `ATRIUM_E2E=require node --test test/e2e-*.test.ts`. A gate runs in a worktree of
  tracked files only; the tests find the Playwright of the checkout it belongs to through git.
- `ATRIUM_PLAYWRIGHT` names a `playwright-core` folder to use instead; when it is set, it is the
  only place looked in.
- A browser test that holds back a request of the page to change the hub's answer
  (`page.route(...)`) gets that answer with `answerOf(route)` of `test/e2e.ts`, never with
  `route.fetch()` itself: asked once, it is sometimes lost when every test file runs at once
  (`read ECONNRESET`), the request held back is then never answered and the page reads the hub
  no more. `answerOf` asks up to three times and says each failure in the output.
- To wait for the page to show a change, a test waits for what is on the page (an element, its
  words). `readsAgain` of `test/e2e.ts` is for where nothing on the page says it: the answer it
  waits for may be one the page had asked for before.
- The tests wait for what is to happen (a thing on the page, an answer of the hub), not for a
  length of time. On a busy computer (a load of 7 or more) the ones that measure time can still
  run past their limit: look at `uptime` first.

### The page, twice for a while

The office's page is being written again in React, a part at a time, beside the page as it is:

- `/app1` is always the page as it was (`src/hub/app.html` and `src/hub/ui/`, which are left as
  they are until the new page has taken over), and `/app2` always the new one
  (`src/hub/app2.html`, its modules in `src/hub/web/`, served at `/web/` whatever they are named).
- `/app` is the one the settings say: the old page, until `appPage` is `"new"`. It is read at each
  request, so changing over and back needs no restart: `POST /api/settings` with
  `{ "appPage": "new" }` or `{ "appPage": "old" }` (a decision like any other setting: it needs
  the user's session), and `GET /api/settings` says it as `settings.appPage` (absent for the old
  page). Bookmarks, the home-screen icon and pushes all name `/app` and follow it.
- React 19 and htm are files in `src/hub/vendor/react/` (its README says where they came from and
  how they are made): no npm dependency, no build. Components are written with htm's tagged
  templates and import React through `src/hub/web/lib.js`. `/app2` gives every file its version in
  an import map, as `/app` does; React's files, asked for by version, are kept by the browser for good.
- A part at a time: `src/hub/web/` has one component a file, drawn from what it is given
  (`shell.js` is the frame; `office.js` reads the hub as the old page does; `place.js` says which
  tabs are written again, `MOVED`). A tab that is not says so and leads to the same place in
  `/app1`; a part that breaks says so alone (`boundary.js`); and if the page's program does not
  is slow, `app2.html` itself shows a link to `/app1` after 5 seconds, with no script (it says
  failed only when the program did not load, or after 30 seconds). The row above the page says
  which page `/app` is, changes it over (asked in the page) and back. A browser that is not signed
  in is told so, and the page asks the hub nothing more until 再試一次 or it is come back to.
  `test/web-shell.test.ts` draws the frame in node; `test/e2e-app2.test.ts` uses it in a browser.
- 工作中 is written again, read only (`board.js`, `room.js`, `person.js`): it draws the board that
  `/ui/board-model.js` makes of the hub's state, the one the old page and Herdr's panel draw, with
  the old page's own `ui/signals.js`, `ui/people.js` and `ui/needs.js` for tones, badges and
  clocks.
- A person pressed opens their whole conversation (`talk.js`, `talk-item.js`,
  `talk-store.js`; "talk" in `MOVED`), with the box that speaks to them under it (`say.js`,
  `say-store.js`, `keyboard.js`; "say" in `MOVED`): see below. Their terminal, and the button
  that stops them, are in the same panel ("person" and "stop" in `MOVED`): see
  "A person's terminal is written again" further down this list.
- 待辦 is written again ("needs" in `MOVED`; `needs.js`, `need-card.js`, with `need-model.js` for
  how a card is read and `need-store.js` for what a press does): two parts, 要你決定 (nothing goes on
  until the user acts; only these are counted beside the page's name and on the tab) and 讓你知道.
  A card is answered where it is, through `POST /api/needs/answer` and `/api/needs/dismiss` only:
  a question, a plan (核准, 退回 with a reason), a stuck plan (取消計畫 takes two presses), a
  hand-over between offices, a document, 略過 and 知道了. What is half written, and a selection,
  outlive the list being read again. Every card has an address of its own (`/app2#needs/<its id,
  encoded>`), and a person's panel lists what of theirs waits, each a link to its card.
- Allowing and landing are moved: what lets something through is decided on its card ("gates" in
  `MOVED`; `need-gates.js`), kind by kind (`HERE` in `need-model.js`): a refused command (放行, rules of the user's own, 略過) and a
  finished plan (合併 into the project folder and 改開 PR, each asked once more before it is sent;
  重跑關卡 and 解衝突, sent at once; 看證明和改動 opens `/review/<the plan's id>` in a tab of its
  own), and a branch of its own outside a plan, by what the office offers (合併, 照樣合併 for one
  that did not pass or is still being verified, and 刪除分支, each asked once more; 退回, 重新驗收,
  請團隊判斷 and 解衝突, sent at once; what the office ran on it is in sight without unfolding),
  and a plan out as a pull request (在 GitHub 合併, asked once more; 開 GitHub, a link in a tab of
  its own to the first address in the card's words that begins with `https://github.com/`, and
  not drawn when there is none; 看證明和改動; one that does not get there by itself has only the
  two links, why in sight, and nothing to answer).
  The second press of a double press is never taken for the answer to a question. What the office
  does not take is said on the card in Chinese (the table beside `whyNotTaken` in
  `need-store.js`), and the list is read again.
  Going back: take `"gates"` out of `MOVED` and every one of these cards says, to the letter as
  before, that it is decided on the old page, with the way there (`/app1#needs`); or take one
  kind out of `HERE` and only that kind does. Neither needs a restart, and nothing of the hub
  changes: the old page's buttons were never taken away.
  What still leads off this page from a card: 看證明和改動 and, on a plan too long for its card,
  看完整的計畫 (both the hub's review page, `/review/<id>`; the second in a tab of its own);
  開 GitHub; 去設定這間辦公室 for an office to set up and 去設定 for a limit that holds work
  (`/app1#set`); 到舊畫面開終端機 (`/app1#board`) for someone waiting whom the card names without
  an id, and for anyone waiting while "person" is not in `MOVED`; and 到舊畫面處理
  (`/app1#needs`) on a card that lets something through while "gates" is not in `MOVED` or its
  kind is not in `HERE`. The card's own # is an address in this page.
- A plan to approve is approved with another gate on its card too: 換關卡 opens a box for the
  command (sent as `gate: <command>`; kept half written like any other box, apart from a reason),
  不用關卡 is asked once more (`gate: none`). Beside 核准 the card says how many items the plan
  has, counted in the card's words; unfolded, every item and the gate are there. A plan the
  office cut short says so and leads to the plan's own page.
- A person's state is said in five ("states" in `MOVED`; `state.js`): 工作中 ◠, 等你 ?, 出問題 !,
  待命 –, 離線 ×, each a sign of its own shape and a word, with a line in Chinese of what they are
  at (their card's title while they wait; the office's English titles and the board's own words
  put in the user's).
- 前台 is written again ("chat" in `MOVED`, added on a line of its own, `MOVED.push("chat")`;
  `front.js` the part, `front-item.js` a row, `front-model.js` how the conversation is read,
  `md.js` an answer's Markdown, `front-box.js` and `front-store.js` the box and what is asked
  through it, `front-files.js` files): the conversation with the front desk and the leads, in the
  middle of a wide page and on the 前台 tab of a phone, read from `GET /api/state` by the old
  page's own `ui/talk.js`, with the box under it that asks (`POST /api/instruct` with `text`, and
  `office` and `attachmentIds` when there are any). Beside those two it uses what the paragraphs
  below name (`/api/uploads`, `/api/docs/open`, and `POST /api/needs/answer` through
  `need-store.js`); nothing of the hub was changed.
  Over the conversation 現況 says where each office stands; a line pressed shows that office's
  conversation alone, and 看全部 shows all again. A question someone asks is a row with its
  answers as buttons and a box for the user's own words, and is the same record as its card in
  待辦 (`need-store.js`): answered in either, it leaves both. A choice a terminal waits on has the
  buttons alone. 處理中… under what was said is a button to that person's own conversation.
  Files are chosen, pasted or dropped on the box, go up at once (`POST /api/uploads`; one taken
  off again is `DELETE /api/uploads/<id>`, and a picture sent is read from `GET /api/uploads/<id>`)
  and are named by their ids when it is sent; what the office would not take (too big, a kind it does not
  take, too many) is said over the box and nothing is sent for it. Under what was said a picture
  is shown small and opens large, any other file is saved; a document an answer shared is a card
  that opens in a tab of its own (`GET /api/docs/open`).
  What was just said stands at the end of the conversation (送出中…) until the conversation has
  the request the office made of it, by the office's id for it and not by its words; one that
  waits its turn is marked 排隊中 with who is busy; one not sent says why in Chinese, with 重送
  and 放回輸入框, and is never sent again by itself.
  Where the conversation rests: a reader who went up is left there; else what the user said last
  no more than a view from the end, at the end, and further, at those words with 8px over them.
  ↓ 最新 stands at the lower right while more is under what is in sight. An answer that comes to
  a request that is not the last one, out of sight, is said in a row over the conversation
  (較早的要求有新回答), which goes once it has been in sight.
  The tab keeps (sessionStorage): what is half written, the files put up for it and the answer
  it replies to (`atrium.front.draft`), the answers not seen (`atrium.front.news`), how many
  requests are shown after 更早的對話 (`atrium.front.shown`) and which requests were taken back
  here (`atrium.front.withdrawn`). A picture put up before the page was loaded again is shown
  small from the office's copy (`GET /api/uploads/<id>`). Which office alone is shown, whether 現況 is
  folded and which rows are unfolded last while the page is open, and are as at first on a page
  loaded again.
  Replying to one answer ("reply" in `MOVED`, added on a line of its own, `MOVED.push("reply")`):
  every answer has 回覆 under it (回覆 and the lead's name where the front desk passed a lead's
  answer on). Pressed, a line over the box says 正在回：, the answer's first line and to whom,
  with × to end it; 交給 shows who gets it and cannot be chosen; what is sent carries `replyTo`
  and names no office. The line is there again on a page loaded again. A reply to a message the
  office has no more is not sent, and the row says 那一則已經不在了，沒有送出。按 × 改成新的一件事再送。
  Matters (一件事, `things.js`; they need "reply") are worked out by the page from
  `GET /api/state`, and the office knows nothing of them: what the user said replying to nothing
  begins one, and what was said in reply to a row is of that row's matter, with all that follows
  from it. A matter is named by the title of a plan that follows from it (the plan's `forTask`),
  else by the first line of the words it began with, 20 characters at most. Where a matter is
  taken up again after another, a mark over that row says its number and name. While two or more
  are under way, a row of tabs at the top of the conversation (全部, 等你 N while any waits on the
  user, one for each matter under way, 更多 past eight) shows one alone; what is written then
  replies to that matter's newest answer (to the words it began with while it has none) until ×
  is pressed. While one matter is shown alone the row of tabs stays at the upper edge of the
  conversation as it is scrolled (under 較早的要求有新回答 when that is there; not while a phone's
  keyboard is open); with 全部 it scrolls away with the conversation. With one office shown
  alone as well, and no row of that matter in it, the conversation says
  <office> 沒有「<matter>」的對話 and the tabs stay, so either choice can be undone.
  Which matter is shown alone is not
  kept on a page loaded again. With one office shown alone, the matters are numbered among that
  office's rows. The old page has no matters: it shows each request with what followed from it,
  so the two pages group the same conversation differently.
  With nothing chosen to reply to (this needs "reply" too): when nothing waits on the user, the
  box says 新的一件事 on its upper edge. When exactly one thing waits and can be replied to (a
  question; or a card of a plan, or a report marked 待回覆, whose matter is in the conversation),
  it is replied to before a word is typed (the line ends （只有這一件在等你）), and × makes what is
  written a new matter. That holds while what waited then still waits and nothing new does:
  once it is answered and another thing waits alone, that one is replied to. With something
  written, 新的一件事 is kept with the draft (`sessionStorage`) and is there after a load; it is
  forgotten when the words are sent or something is chosen to reply to. When two or more can be replied to, the box says 還沒選對象 and how many
  wait, with 新的一件事 beside it, and 交辦 sends nothing and asks 這句話是回哪一件？: five answers at
  most and then 更多, the last of them 都不是，是新的一件事; Esc or a press outside it sends nothing
  and the words stay. Nothing is asked when 交給 names an office. Said to be a new matter while
  something that could be replied to waits, the words are sent with `fresh: true`.
  Taking back what waits its turn ("queue" in `MOVED`, `MOVED.push("queue")`): what the user said
  and is 排隊中 has 收回 and 改 under it. 收回 asks once (收回 and 先不要, the latter with the
  focus); 改 takes it back without asking and puts its words back in the box, after what is
  written there, with what they replied to when "reply" is on; files are not put back, and the
  row says how many are to be attached again. Both ask the office with
  `POST /api/instruct/withdraw`. Taken back, the row stays where it was said and says
  已收回，沒有送出 in the tab that took it back; in any other tab, and on the old page, it says
  已取消，沒有做, as any cancelled request does. One that someone began to read says so, and that
  it cannot be taken back.
  Two of these are the hub's own code and need it started again: `POST /api/instruct/withdraw`
  and `fresh`. With a hub not started again since, 收回 and 改 say
  Atrium 更新後還沒有重開，現在還不能收回。, keep their buttons, and the request waits as it did
  (such a hub takes the request for words with nothing said and answers 400; the page says the
  same of a 404);
  `fresh` is ignored, so words said to be a new matter are given to the front desk with the
  list of what waits on you, as before, and the page says nothing of it.
  Known limits: with "reply" in `MOVED`, an answer is marked 寫於你 HH:MM 那句話之前 when its
  task was made before the user said something more of the same matter and it came after that.
  A task has no time at which it was begun to be read, so the time it was made stands for it:
  an answer to what waited its turn for long, and was read only after those later words, is
  marked although whoever wrote it may have seen them.
  What still leads off this page from 前台: 開舊畫面交辦 when the box itself broke
  (`/app1#chat`), 去登入 (`/login`), and a document's card (`/doc/…`, the hub's own page). 計畫, 文件 and 設定 are not moved:
  each says so and leads to its place in `/app1`.
- 回報 is written again ("reports" in `MOVED`, added on a line of its own, `MOVED.push("reports")`;
  `reports.js` the list, `report.js` one report opened, `report-model.js` how a report is read,
  `report-store.js` what is marked): the routines' reports, in the right column of a wide page
  under 待辦 and on the 回報 tab of a phone. Nothing of the hub was changed.
  The list is the newest 30 (`GET /api/reports?limit=30`, read by `office.js` with the rest of the
  office); 更早的回報 asks for the 30 before the last one of the list (the same address with
  `&before=<its time>`). Once earlier ones were read in, a report that newer ones push out of
  the newest 30 stays in the list (it joins the earlier ones); before that the list is the
  newest 30 alone. Who said a report and whether they are still on the floor is read from
  `GET /api/state`. Those that ask something of the user stand first, under 待回覆, each with
  ✓ 標示已回覆: `POST /api/read` with `did:<id>` and the report's own marks, so a report marked
  answered is read too. 全部已讀, and opening a report that is not read, are `POST /api/read` with
  the reports' marks; 改回待回覆, in an opened report, is `POST /api/read/undo` with `did:<id>`.
  What is read is the office's and one record for both pages: read on the old page, a report is
  read on the new one, and the other way. The office tells no page that something was read, so
  another page that is open learns it at its next reading of the office: every 30 seconds while
  its line is live, and at once when the page is come back to.
  A report pressed opens where a person's panel does (the middle of a wide page, over the page on
  a narrower one; one of the two at a time): who said it, their role (前台, 例行工作, 值班, 負責人),
  when, and 找他 while that person is on the floor, which opens their panel; then its tags, what
  went wrong in a run (what it came to, why, what to do, in the words of `ui/duties.js` and
  `ui/i18n.js`), what it asks (待回覆 or 已回覆, with the button that changes it), its text, drawn
  by `md.js` as an answer of the front desk is, and the documents shared with it as cards
  (`GET /api/docs/open`). 關閉, Esc, and on a narrower page a press beside it close it, and the
  keys go back to its line of the list.
  A press the office did not take says why in Chinese beside the button pressed (out of reach,
  not signed in, no answer in 20 seconds, not taken by the office) and is not sent again by itself.
  A phone's tab says how many reports wait for an answer; when none does, how many are not read.
  The tab keeps nothing of 回報: which report is open and the earlier reports asked for are in the
  page alone, and a page loaded again starts with the newest 30 and none open.
  有新結果 ("fresh" in `MOVED`, on a line of its own, `MOVED.push("fresh")`; `state.js`) is a
  sixth state on 工作中: someone free who has a report not read, among those the page has read, is
  ● 有新結果 with 有 N 則新回報 under it, and is 待命 again once the reports are read (opened, or
  全部已讀). Opening their panel reads nothing. It needs "reports" in `MOVED` too.
  Not here yet: answering one report in particular (回覆這一則); 有新結果 for an answer in 前台
  that was not seen (only the reports of 回報 count); an address of a report's own (a page loaded
  again opens none, and the browser's back does not close or open one).
  An office where everyone is free is folded under 待命中的辦公室, except while someone in it has
  a report not read: it then stands on the floor after the offices at work, so who is 有新結果 is
  seen without unfolding, and it is folded again once the reports are read.
  Known limits: in a report's text a link is one only when written `[words](http…)`, as in an answer;
  the list keeps its place itself when it is drawn again (the first line in sight is put back
  where it was; the tests do it with the browser's scroll anchoring on and with it off), but
  this was not tried in a real Safari. While the reader is down the list, the reports that
  newer ones push out of the newest 30 stay in it, so it grows until the page is loaded again;
  with the head of the list in sight nothing is put back, and what comes new is seen.
  `test/web-reports.test.ts` draws and presses it in node; `test/e2e-reports.test.ts` uses it in a browser.
- **Going back.** Each part is one name in `MOVED` (`src/hub/web/place.js`), and the page is read
  from disk at every request, so taking a name out needs no restart: without `"states"` a person
  is drawn as before, to the letter; without `"needs"` 待辦 says it is not moved yet and leads to
  `/app1#needs` (the numbers stay); without `"gates"` the cards that allow and land are decided
  on the old page again; without `"chat"` (take out the line `MOVED.push("chat");`) 前台 says it
  is not moved yet and leads to `/app1#chat`, on a wide page and on a phone alike; without
  `"reports"` (take out the line `MOVED.push("reports");`) 回報 says it is not moved yet and leads
  to `/app1#reports`, and there are five states again; without `"fresh"` (take out the line
  `MOVED.push("fresh");`) there are five states and 回報 stays; without `"reply"` (take out the
  line `MOVED.push("reply");`) no answer has 回覆, the box has no line over it, there are no
  matters (no mark, no row of tabs, no 新的一件事, nothing asked when sending, no
  寫於你 HH:MM 那句話之前), and what is said replies to nothing even if the tab kept a reply half
  written; without `"queue"` (take out the line `MOVED.push("queue");`) what waits its turn has
  neither 收回 nor 改, and a request that was taken back says 已取消，沒有做. The hub's side of
  these (`POST /api/instruct/withdraw`, `fresh`) goes back only by reverting its commits and
  starting the hub again; take `"queue"` out first, or 收回 and 改 say Atrium was not started
  again. The whole page goes back with 回舊畫面 (`appPage` `"old"`).
- A person's terminal is written again ("person" in `MOVED`, added on a line of its own,
  `MOVED.push("person")`, and "stop" on another, `MOVED.push("stop")`; `person-head.js` the head
  of a person's panel, `term.js` their terminal live, `term-keys.js` the keys under it,
  `term-read.js` and `screen-store.js` their terminal only read, `term-model.js` what is worked
  out for them, `stop.js` 停止). Nothing of the hub was changed.
  A person's panel has a head (their face, their name, role and state, what they
  run on and their office, what they are given or 目前沒有工作, their branch; 說話, 關閉, and
  between them 停止 while they are at work) and under it a row named 檢視 that says the view and
  changes it: 對話 and 終端機; at their terminal 即時 and 唯讀 as well (where the browser has
  `EventSource`), and at the one only read 整理過 and 原樣. At the conversation the row says
  nothing of the view (對話, pressed, says it). On a phone what it says is a line of its own,
  whole, over the buttons; with the keyboard open at a live terminal it is one line with them
  and may be cut short. Pressed on the floor, another
  person's panel opens at the conversation on a phone and at the live terminal on a wider page
  (at the one only read, where the browser has no `EventSource` or xterm did not load);
  opened from a card of 待辦, a report or 前台 it opens at the conversation. The conversation
  stays on the page under the terminal, out of sight, so where it was scrolled to and what was
  half typed are there when it is come back to.
  Live: the page opens `GET /api/term/<id>?cols=&rows=` as an `EventSource`, sends what is typed
  with `POST /api/term/in` (`{ stream, data }`, the bytes in base64, gathered for 8 ms so that a
  paste is one message) and its size with `POST /api/term/size`, as the old page does. xterm
  (`/vendor/xterm/xterm.css`, `xterm.js`, `addon-fit.js`) is put on the page the first time a
  live terminal is opened: `app2.html` does not name it. When it does not load, the panel says
  終端機的程式沒有載到 and shows their terminal only read; 即時 tries again. There is one line
  to the office at a time: it is closed when the view changes, when another person is opened and
  when the panel is closed. When the line ends (the office closed the terminal, has none to open,
  refused the browser or cannot be reached) the row says 終端機關了 and nothing connects again by
  itself; 重新連線 does. A line that ended before it was ever live also says why under the row
  (這個人沒有終端機可以看, not signed in with 去登入, 連不到辦公室, 這個人已經不在辦公室了): the
  office does not say why on that line, so the page asks `GET /api/screen/<id>` once, never
  again by itself. A line the office closed after it was live says 終端機關了 alone. Esc closes
  the panel as 關閉 does and puts the keys back on that person on the floor, except where the
  key means something else: in the live terminal (it is sent there), in a box with something
  typed, while words are composed, with another key held, and while a box, a picture, the front
  desk's question or a card of 待辦 that asks again is open (the old page closes on Esc on a
  narrow screen only, and wherever the keys are). Under the terminal is a row of keys named 終端機按鍵: the old page's
  nine, then Shift+Tab, Ctrl and Alt. Ctrl and Alt send nothing themselves: pressed, they are
  locked (`aria-pressed`, with a ● beside the name) for what is typed or pressed next, and let go
  by it or by a second press.
  Only read: `GET /api/screen/<id>` when it is opened and then every 2.5 seconds while the page
  is in sight. 整理過 is the screen as pieces to read, made by the old page's own
  `ui/screen.js`; 原樣 is the screen's own lines without the control sequences for colours and
  the cursor (`term-read.js` `plain`), which no page draws. Someone with no terminal: 這個人沒有終端機可以看.
  A reading that fails says why (讀不到終端機：連不到辦公室, for one) over the screen read
  before, which stays. Answered 401, it says the browser is not signed in, with 去登入, and
  asks nothing more until 再試一次.
  In the conversation, the last thing is what they are at now (`talk.js`): for someone who is
  neither free nor offline the same `GET /api/screen/<id>` is read while the conversation is the
  view, and the last three lines of what they did since they were last spoken to (the old page's
  `doingNow`, colour codes taken out) stand under 正在做, or under 等你 with 到終端機回答, which
  goes to their terminal. A card of someone who waits in their terminal has 開終端機, which opens
  their panel at their terminal, and the box that speaks to someone offline has
  看 <name> 的終端機.
  停止 is `POST /api/interrupt` with `{ employeeId }`, sent when pressed, with no question first.
  While it is on its way the button cannot be pressed; then the head says 請 <name> 停下來了 (gone
  after 6 seconds, or when their state changes), or why not, in Chinese (the office not reached,
  no answer in 20 seconds, not signed in, or what the office said). It is never sent again by
  itself.
  What the page keeps of all this is in its memory alone (`app.js`): who is open, which view,
  and 整理過 or 原樣. None of it is in the address or in the browser's storage, so a page loaded
  again has no panel open. Not done: changing someone's model (換模型) is still the old page's,
  and a person's panel has no address of its own.
  Going back needs no restart. Without "stop" (take out the line `MOVED.push("stop");`) no head
  has 停止. Without "person" (take out the line `MOVED.push("person");`) a person's panel is
  their name, 關閉 and their conversation, as it was; the card says 到舊畫面開終端機
  (`/app1#board`), someone offline's box says 急的話到舊畫面看 <name> 的終端機, the conversation
  has no 正在做, and "stop" does nothing by itself. `test/web-board.test.ts` and
  `test/web-needs.test.ts` hold the whole of `MOVED`, and `test/web-board.test.ts` the sentence
  that says what is moved: they change with either line.
  `test/web-term.test.ts` draws all of this in node; `test/e2e-term.test.ts` uses it in a browser.
- The browser tests run on either page: `ATRIUM_E2E_PAGE=/app2` (see [Tests](#tests)).

### The old page, changed where the conversation was lost

The old page (`/app1`) is left as it is but for ten things, each a commit of its own, about what
the user said being pushed away or out of sight and how much of a conversation is kept:

- **o1, in the order things were said** (`ui/talk.js`, `fold()`): the front desk's conversation
  stands in the order the user spoke; what a request leads to (answers, what was passed on, who is
  at work) stays under that sentence. Before, a request with a newer answer moved to the end and
  pushed what was just said up. **What it costs:** a new answer to an earlier request no longer
  comes to the end of the conversation: it stands under its own sentence, maybe out of sight.
  回報 and 待辦 do not list it (回報 lists what routines brought; 待辦 has it only when the answer
  itself asks something of the user). What tells of it is o7's row in the conversation.
- **o2, 更早的對話 remembered** (`app.html`): how many requests were turned up is kept for the tab
  (`sessionStorage`, `atrium.chat.shown`), so a reload or closing a panel does not go back to 30;
  what the front desk passed to a team is not counted among them.
- **o3, cancelled, still there** (`ui/talk.js`, `app.html`): a request the user said themselves
  that was cancelled (the front desk was let go while on it) stays where it was said, marked
  已取消，沒有做.
- **o6, the last thing said stays in sight** (`app.html`, `ui/talk.js`): when a long answer and
  work given out arrive, the conversation rests with the user's last sentence at its top edge, not
  at its end, and ↓ 最新 (lower right, shown only away from the end) goes to the end; someone with
  several things under one request is one line (處理中…　另有 N 件排隊); more room above what the
  user says. **What it costs:** after a long answer the page is not at its end, so the newest
  lines are a press of ↓ 最新 away; once pressed it stays at the end.
- **o7, 較早的要求有新回答** (`app.html`): when an answer comes to a request that is not the last
  one and is not in sight, a row over the conversation's top left says so (較早的要求有 N 則新回答
  for more than one; it takes no height. Nothing moves when it comes, but where it would stand
  over what the user said last: those words then come down just far enough to be whole under it.
  What is under the row does not count as having been in sight);
  pressed, it goes to the first of them, and it is gone once each has been in sight. New is what
  came since the page was loaded (see o10 for a reload). The last request's own answer is o6's,
  not this row's.
  A question asked of the user is no request's: it stands at the end of the conversation and has
  its card in 待辦, and this row never counts it.
  With it: a sentence the user sends from a box of the conversation is brought in sight once it is
  drawn, wherever the page was (up at an earlier answer, say), resting as in o6; what others send
  moves nothing.
- **o8, an answer is not folded away** (`ui/talk.js`, `fold()`): under one request, an answer that
  says something (more than one line, or a line of over 60 characters) stays drawn whatever comes
  after it, in the order it came. Before, only the newest answer was drawn and all before it went
  into 更早的 N 則進度: a long list was hidden by one short word that came after it. Still folded:
  whom it was passed to, the report the front desk put in its own words, and a line of progress
  (「已轉給…」); N counts only those. **What it costs:** a request with many answers is long.
- **o9, only one office's conversation, said so** (`app.html`): a line of 現況 is a button right
  over the conversation; pressed, only that office's conversation is drawn and all else is gone
  from the page. That is kept, but a row over the conversation now says 只看 <office> 的對話，其他的
  沒有顯示 with 看全部 (44px high), and 現況 stands 12px off the conversation so a finger on its top
  does not press a line. A reload shows all of it, as before.
- **o10, the row is still there after a reload** (`app.html`): what came to an earlier request and
  has not been in sight is kept for the tab (`sessionStorage`, `atrium.chat.news`, the newest 500),
  so after a reload (a phone does one on its own) 較早的要求有新回答 is still there until seen. A new
  tab has none; a value that cannot be read counts as none.
- **o4, a person's conversation, 100 turns** (`person.ts`, `server.ts`, `app.html`): `GET
  /api/person/<id>` gives the last 100 turns (40 before), `?turns=` up to 1,000; the panel has 更早
  at its top, a hundred more each press. Needs a restart of the hub.
- **o5, 5,000 things said kept** (`hub.ts`, `SAID_KEEP`): what people said in words is kept for
  the whole office up to 5,000 (300 before), in the hub and in its database. A database from
  before opens as it is. Needs a restart of the hub.

Taking them back, with `git revert`:

- What the page shows only (o1, o2, o3, o6, o7, o8, o9, o10): in the order o10, o9, o8, o7, o6, o3, o2, o1 (they change the same
  lines of `ui/talk.js` and `app.html`); a reload of the page is enough, no restart.
- o4: revert, then restart the hub once.
- o5: seldom needed, keeping 5,000 harms nothing. **Back up the database first** (the hub's
  `atrium.sqlite`): with 300 again, the first thing said after the restart deletes all but the
  newest 300, and what is deleted cannot be brought back.
- All of them: o10, o9, o8, o7, o5, o4, o6, o3, o2, o1, then one restart.

### A person's whole conversation

`/app2` shows what a colleague on Claude Code was told and did, without their terminal:

- **Where it is read from.** Claude Code's own record of the conversation:
  `~/.claude/projects/<the directory it was started in, every character that is no letter or digit
  made ->/<Employee.session>.jsonl` (or under `CLAUDE_CONFIG_DIR`; when the folder is not there,
  the file is looked for by its name in every folder of `projects`). The hub chooses the id when
  it hires someone on Claude Code (`--session-id`), so it knows the file from the start.
  `src/hub/talk.ts` reads it as a stream, then only what was added since; it keeps the last 500
  items a person and gives 200 at once. Only a plain file of that exact name under `projects` is
  read: no path is taken from a request, and a link is not followed.
- **What is given.** What the user typed, what the office sent in (told from the user's own words
  by how the hub writes its messages, with its kind), what they said, each tool as one line, where
  the conversation was compacted, an error of the model's. Never: thinking, the copies of what was
  sent to the model, the history of files, pictures, whose account it is. What looks like a key is
  taken out (well-known shapes and values named key, token, secret, password: as well as it can,
  no promise).
- **The two addresses**, for whoever may read `/api/person/<id>` (signed in):
  - `GET /api/person/<id>/talk?after=<cursor>` answers `{ source, why?, cursor, reset, more,
    skipped, items }`. `source` is `"claude"`, or `"none"` with `why`: `platform` (not on Claude
    Code), `no-session`, `no-file`, `unreadable`; the page then shows what the hub itself kept
    (`/api/person/<id>`). With `after`, only what is new or changed since; `reset` says to start
    over. `skipped` counts lines that were not understood. With `more`, `before` says where the
    first item given is in the record.
  - `GET /api/person/<id>/talk?before=<that place>` answers `{ older: true, items, more, before? }`:
    the 200 items before that one, read from the record itself (only the stretch before the place,
    not the whole file), back to the conversation's first thing, also what came before it was made
    shorter. 409 when the place is not of the conversation as it is now. On /app2, 看更早的對話.
  - `GET /api/person/<id>/talk/part?item=<id>&what=text|note|result` answers `{ text, cut? }`
    (at most 100,000 characters): a long text in full, the office's notes around a message, a
    tool's result. These are not sent, nor kept in memory, until asked for.
- **A page at a time, on /app2.** The hub gives the last 200 items; the page keeps what it was
  given and adds what comes after. When more than a page arrives at once (the hub then gives the
  last 200 of it and says `more`), what the page already has stays above, and where something was
  left out between the two a line says so (這中間有一段對話沒有顯示。) with a button, 補上這一段:
  pressed, it reads the 200 items before the first one that came (the same `?before=`, from the
  `before` the hub gave with them) and puts them where the line is; the line goes once that page
  reaches what the page had, and stays above what was put in, saying how many are in, while there
  is more (已經補上 200 則，還沒補完。). Nothing on the page moves or is drawn again. Loaded again, the page
  has the last 200 and 看更早的對話 puts the 200 before them on top, as often as asked, back to
  the first thing said (已經是最早的對話了。). What is on top stays where it was read. A hub
  not started again since this was added gives no `before`: the page then has the lines and no
  button, and the one in the middle says to load the page again (重新整理這一頁就看得到。).
- **The office's notes after a message.** What the hub adds after the words it passes on (a
  worker's rules, the connections, the language) is folded away with the notes before them (看
  辦公室說明). Only the message's last paragraphs are taken for them, each once, in the hub's order
  and begun as the hub begins them (`src/hub/hub.ts` `#composePrompt` and `#briefing`,
  `src/hub/connect.ts` `briefing`; `test/talk.test.ts` reads the beginnings from those files and
  fails when one is changed there alone). A line of the sender's own that begins `Language: `,
  `Connections (` or `Deleting files: ` is their words.
- **Going back**, a commit at a time, the newest first (each is one commit, named here by what its
  message begins with; `git log --grep` finds it):
  (After them comes the commit that joins this to the pages of the to-do list and people's states,
  「併入 main（D1…」: it is left as it is, never reverted, since reverting it would take those
  pages out. Written before it, two of the commits below no longer revert cleanly: 「…缺口那一行加
  「補上這一段」…」 and 「個人對話可以看更早的…」 each stop at the last line of
  `src/hub/web/talk.js`, where the join put both sides' words into one line. There, keep the line
  as it is now and take out only the one word the commit added to `on` (`fill, ` for the first,
  `older, ` for the second), then `git revert --continue`. This note is a commit of its own,
  「README：個人對話這幾個提交併入 main…」, the newest: it is reverted first. It and the six below
  reverted in order leave the files as they are without this work.)
  - 「/app2 個人對話：缺口那一行加「補上這一段」…」(the page only, no restart): reverted, the line
    in the middle has no button again and what was left out is seen only on loading the page again.
  - 「個人對話：12/9 到 12/12 那種寫法的連線說明…」(`f2aecbe`; `talk.ts`, and two sentences of the
    page): reverted, the connections' notes of a record written from 2026-12-09 to 12-12 show in
    the message, and the two sentences say 辦公室 for Atrium again. The hub is started again. It is
    reverted before the next one (`21ada45`), which it is written on: that one reverted alone
    does not apply.
  - 「個人對話：使用者自己寫的…」(`21ada45`; the notes after a message; `talk.ts` only): reverted,
    such a line of the user's is folded away again from there on. The hub is started again.
  - 「個人對話可以看更早的…」(`?before=` and 看更早的對話): reverted, the page has only the line
    that says the earlier conversation is not shown. The hub is started again; a page still open
    from before says the office has not been started again when its button is pressed, and loaded
    again has no button.
  - 「/app2 個人對話：一次進來超過一頁時…」(the page only, no restart): reverted, a page that is
    given more than 200 new items at once shows only those again. It can stay when the two above
    are reverted; reverted itself, it goes last.
  None of them changes the old page or what the record holds: nothing said is lost either way.
- **A made-up record for a test.** Never a real one in the repository. In node:
  `new Talks({ home })` (or the hub's `claudeHome`) with a file
  `<home>/.claude/projects/<any folder>/<session>.jsonl`; `test/fixtures/talk/` has two, and
  `test/talk.test.ts` shows each kind of line. In a browser test, `office()` of `test/e2e.ts` gives
  its hub a home folder of its own, and `o.record(employeeId)` the record of someone hired on
  Claude Code: `rec.add(rec.line("user", "…"), rec.line("assistant", [{ type: "text", text: "…" }]))`
  puts lines at its end, as a conversation going on does (`test/e2e-talk.test.ts`).

### Saying something to a person

Under the conversation on `/app2` is the box the old page has in a person's panel, with the same
names (對 <name> 說…, 說): what is typed there goes to that person's terminal.

- **How it is sent.** `POST /api/say` with `{ employeeId, text }`, the address the old page
  uses; nothing of the hub was changed for it, and nothing in the other's terminal is cleared
  before. Enter sends and Shift+Enter is a new line; on a phone Enter is a new line and 說 sends;
  an Enter that picks a word in an input method (注音) never sends (the old page's own rule,
  `ui/dom.js`). The box's content is the browser's, not React's: the page reading the conversation
  again every 2 s does not touch what is half written, which is also kept a person
  (`sessionStorage`) over a reload until the hub has taken it. 20,000 characters at most.
- **What became of it.** What was said stands at the end of the conversation until it is in it:
  送出中…, then hub 收下了，還沒進對話 (the hub answers once it has the words, within 5 s; said to
  someone at work they wait for the end of the turn, and the row says so), and then the row is gone,
  because the words are in the conversation as read (a "you" item that came after the sending,
  with the same text; where there is no record, in what the hub itself kept). 沒送出 says why in
  Chinese (not signed in, changing models, no hub) with 重送 and 放回輸入框; nothing is ever sent
  again by itself. A minute on and still not seen: it says so, and offers 看 <name> 的終端機, which
  goes to their terminal in the same panel (without "person" in `MOVED`: a link to the old page).
- **When nothing can be said** (they are offline or gone, the browser is signed out, the hub
  cannot be reached), the box cannot be used and why and what to do stand right above it.
- **Going back.** Take `"say"` out of `MOVED` (`src/hub/web/place.js`): the panel is as it was
  before, with one line that says to answer on the old page. A file of `/web/` is read from disk
  on every request, so no restart. The box is in a boundary of its own (`boundary.js`): broken, it
  alone says so, with a link to answer on the old page, and the conversation above goes on.
- **Not done here.** The hub's own word on what it took: whether it still waits its turn (排隊中)
  or could not be sent after all (沒送到) is known to the hub alone today and is not shown; and
  the button that stops someone. Both come with later parts.
- **Tests.** `test/web-say.test.ts` (the store with a window of its own; the box drawn in node)
  and `test/e2e-say.test.ts` (both pages in a browser; `ATRIUM_E2E_PAGE=/app1` or `/app2` for one).

### Messages between people, as cards

In a person's conversation on `/app2`, what passed between people is a card whose first line says
from whom to whom, what it is and when: `Mio → Sora 提問 09:05`. A reader of the screen hears the
same as its name (Mio 給 Sora 的提問). Everything else is drawn as before: what you typed, what
they said, any other tool, where the conversation was made shorter, an error of the model's.

- **What came in** is what the office sent (a task, a question, a colleague's message, an answer,
  a meeting, a reply): its words on the card, the office's notes around it a button until pressed,
  as before. From the one who wrote it, it has a line at its left; what the office passes on or
  says itself (a report, a meeting's results, another office's answer, 接著做) has a dashed frame.
  The look only repeats what the first line says in words.
- **What went out** is one of the office's own tools that hands words to someone (`send_message`,
  `assign_task`, `ask_manager`, `ask_user`, `answer_question`, `answer_user`, `report_done`,
  `propose`, `convene_meeting`, `submit_plan`, `hand_over`, `ask_office`, `reply_office`,
  `give_to_team`, `give_to_post`; only as the MCP server `office` names them, never another
  server's tool of the same name). It is one card and no line of a tool, with the tool's answer a
  button under it, and the whole of what was sent on it (the first 4,000 characters, the rest by
  a button).
- **Taken or not.** A card that went out says 送出中…, then 辦公室已收下 when the office's
  answer ends with the message's number, or 辦公室沒有收下 (set apart, with where the reason is:
  the tool's answer) when it answered without one. It never says that the other person read it.
  In a conversation from before the numbers it says 工具已回覆, as it did: there the office
  answered a message it refused the same way, and nothing is guessed.
- **An answer to a question** is a card with the answer alone: the hub's line before it says how
  long the question it quotes is (`[Atrium message 0a1b2c3d from the manager; question of 57
  characters]`), and the answer begins right after that many, whatever the question holds. A
  conversation from before that length is cut where the quote first seems to end, as it was.
- **Who gave a task** is on its card: a colleague by name, 你 for the user, 負責人, 例行工作. A
  task from before the numbers says 辦公室, as it did.
- **A message with no heading**, as the front desk, a lead and a post's holder get from a
  colleague, is a card from its sender with its words (before: 辦公室訊息, its words under the
  notes' button).
- **To the same message where it arrived.** A card that went out to someone who has a
  conversation, and that the office took, has a button named with whose it is (到 Mio 的對話看這一則).
  Pressed, and only then, the hub is asked where the number is
  (`GET /api/person/talk/find?ref=`); that person's panel opens with the message brought into
  sight and set apart (從訊息卡跳過來看的是這一則). What is half typed to the first person stays
  theirs. When it cannot be gone to, the card says why and what to do: not found (too old, or not
  there yet), not signed in, a hub that has not been restarted since the update, no answer.
  A card for the user or the office has no button, nor has what came in (it is where it arrived).
- **The line the hub writes.** Every message the hub hands to an agent begins, before its
  heading, with one line: `[Atrium message 4cf2be8e from Mio]` (8 characters of 0-9 and a-f, then
  a colleague's name, or `the user`, `the manager`, `a routine`, `the office`). The record of a
  conversation is all the page reads, and it did not say who sent a message or which message it
  was: this line does, so a task names who gave it, and the same message is found in two
  conversations by its number. The answer of a tool that hands words to someone ends with the
  same number, `(message 4cf2be8e)`: that is how a card knows it was taken. The agent sees the
  line; the page never shows it. A name's brackets are written round, so no name can end the line.
  A colleague's name is kept on one line (whatever breaks a line becomes a space), with round
  brackets and 80 characters at most, wherever it is given: on the page, by a lead's hire_worker,
  and when read back from what an older hub kept. Nobody can be called `the user`, `the manager`,
  `a routine` or `the office`. Only the line where the hub puts it counts (after the office's
  notes, right before the message): one in a name, a memory or a message's own words says nothing.
  The same holds for an office's and a post's name (one line, 40 characters, none of those four).
  In the notes before a message (a memory, a post's goal) a line that begins as a message of the
  office's does (`# Instruction from the user`, `# Task: …`, `Message from your colleague …`) is
  written one space further in, so that it is not taken for where the message begins; nothing else
  in the notes moves, and the message is as it was sent. A colleague's name that holds a round
  bracket or a colon (`Mio (EU)`, `Mio: web`) is read whole, from the hub's line.
  A question asked with ask_manager goes to the office's lead, or to the user when it has none:
  the card says which by what the hub answered the tool (`The user has been asked; …` or
  `<name> (the manager) has been asked; …`, written and read from the same words in
  `src/hub/talk.ts`). For the user it is `你` and has no button; for the lead it has the lead's
  name and the button; when the hub did not say, it is `負責人` with no button. A message found in
  the very conversation its card is in is not gone to, and the card says so. An answer's card
  leaves out the hub's line before the answer (`Answer from the … to your question "…":`); only
  an answer to a question has that line (another office's answer, under `# Answer from …`, is
  whole). The user's own answer is a card from `你` when the hub says where its words begin;
  from a hub before that it is the plain row it was.
- **Not done yet.** A message and its answers are not drawn as one thread; an answer does not
  lead back to its question; the same words are still drawn once in each conversation; and from
  a card that came in there is no way back to it in its sender's conversation.
- **Going back**, each by itself and none needing the others:
  - Take `"links"` out of `MOVED` (`src/hub/web/place.js`): no button on any card, the rest as it
    is. Take `"cards"` out: every item is drawn as it was before the cards, to the letter.
    Neither needs a restart.
  - The line is one commit of its own (`hub 送訊息時在標題前加一行編號和寄件人`), and the number in
    the tools' answers with the question the button asks is the next: revert both together, and
    restart the hub. The page then draws what an older hub gives, as above.
  Each card is in a boundary of its own: broken, that card alone says so, and the conversation
  and the box under it go on.
- **Needs one restart.** The page's files are live once merged, the hub's code only after
  `scripts/restart-hub.sh`. Until then the cards are as before the numbers (工具已回覆, 辦公室, no
  button). After it, only messages sent from then on have a number: older ones stay as they were.
- **Tests.** `test/talk.test.ts` and `test/hub.test.ts` (the line, the numbers, where a number
  is), `test/web-card.test.ts` (which item is a message and from whom to whom; each card as
  drawn; the button and what comes of pressing it; the page without `"links"` and without
  `"cards"`; a megabyte with no space in it within a second) and `test/e2e-cards.test.ts`
  (`/app2` in a browser, wide and on a phone: a conversation from before the numbers, and two
  people with one message under one number; `ATRIUM_E2E_SHOTS=<folder>` also takes its
  screenshots, dark and light).

Environment variables: `ATRIUM_PORT` (default 4800), `ATRIUM_DATA` (default `./data`),
`ATRIUM_PROJECTS` (the folder your projects live in; default: the first that exists of
`~/Projects`, `~/projects`, `~/code`, `~/src`, `~/dev`, `~/Developer`, `~/workspace`, else your
home folder; see [Finding the project](#finding-the-project)), `ATRIUM_MAX_WORKERS` (how
many workers the office may hold before the manager stops hiring by itself; default 8),
`ATRIUM_WORKTREES=0` to let everyone work in the project directory itself (see
[Worktrees and landing](#worktrees-and-landing)), `ATRIUM_GATE_TIMEOUT` (seconds, default 600)
for a gate or verify command, `ATRIUM_COMMAND_CONCURRENCY` (how many of the commands the hub runs
itself, verify, gate and branch check, run at once, default 1: the others wait their turn, and their
time limit starts when they do), `ATRIUM_ACCOUNTS=0` to stop the hub asking the CLIs whether
they are signed in (`ATRIUM_ACCOUNT_TIMEOUT`, seconds, default 20: how long one may take to answer),
`ATRIUM_HC_SESSION` for an hc session apart from your own core (a hub whose data or projects are
in a temp folder, a test's, opens no agent without one: it would stay in your Herdr app after it),
`ATRIUM_PROXIES` (addresses,
separated by commas) for where a tunnel or reverse proxy reaches the hub from: what comes from
them is never taken for a device on your own network, which, signed in and opening the hub by
this computer's own address, may choose who uses a connection. `ATRIUM_LOGIN_OPEN` says how
this computer's browser is signed in when the hub starts (see
[Signing in on this computer](#signing-in-on-this-computer)): `open` (the default) opens it,
`none` never does, `file:<absolute path>` writes the URL to that file instead (readable by you
alone; for a test hub).

The hub writes its log to its output (under launchd, the file the plist names, e.g. `data/hub.log`).
Every line starts with the local time, `2026-12-15 09:05:07 …`; a connection's lines start with
`[connection <name>]`. A message that comes again within 10 minutes is not written again: it is
counted, and the count is written as the message followed by `(repeated 412 times, the last at
09:14:59)` when something else is written, every 10 minutes while it keeps coming, once it stops,
and when the hub stops. Node's warning that SQLite is experimental is left out of what connections say; the hub's own comes once at start, before the log is set up.

The hub binds to localhost only. On this computer too, what decides (approving, landing,
merging, the settings, a terminal) and reading the office need your browser signed in; an agent uses
its office tools with a key of its own. One hub runs per data folder: a second one is refused and
names the first.

## How it works

```
Herdr app ── Atrium panel ──HTTP──▶  hub (src/hub)  ──hc──▶  one terminal per agent
                                         ▲                         │
                                         └──HTTP── office MCP bridge ◀──┘  (tools every agent gets)
```

- **Terminals.** An agent is started with `hc run --keep` and the app's `herdr.space` /
  `herdr.tab` labels: one space per project (the manager's is `HQ`), one tab per agent. The
  agents outlive the hub, which picks them up again and follows a running turn to its end.
  herdr-core refuses to type into a question on an agent's screen, so a task waits until you
  have answered it there, and the panel tells you that someone is waiting.
- **Hub.** Owns the employees, each one's task queue, the plans and the questions, in SQLite.
  In git projects it also owns every worker's worktree and is the only one that commits and
  merges (`src/hub/git.ts`).
- **Office MCP bridge** (`src/hub/office-mcp.ts`). Workers get `list_colleagues`,
  `send_message`, `report_done`, `ask_manager` and `propose`; the manager gets
  `list_colleagues`, `list_projects`, `hire_worker`, `assign_task`, `convene_meeting`,
  `submit_plan`, `retry_item`, `cancel_plan`, `answer_question` and `ask_user`.
- **Panel** (`herdr-app/mods/atrium`). Lists what needs you (a plan to approve, a finished
  plan to land, a worker's question, an agent stuck at a question in its terminal): open a row
  to read it, answer with a button or in your own words (`gate: <command>`, a reason for
  sending a plan back, a reply). "settings" switches to the [settings](#settings). It reads
  `GET /api/needs` and `/api/settings` (refused without a sign-in: it then says so) and posts to `/api/needs/answer`, `/api/needs/dismiss`
  and `/api/settings`; it reaches nothing else.

## The manager

Hire one employee with role `manager`: with no manager in the office, the panel offers one
button per platform that the [settings](#settings) allow as manager. It needs no folder: it is
started in your projects folder, read-only (Codex `read-only` sandbox, Claude Code `plan`, Pi
with no tool that writes), so it can read your projects but not change them. It gets a tab in
the space `HQ`; type what you want there, in its own terminal:

1. Your instruction becomes a task for the manager, who reads the code if needed and calls
   `assign_task` once per piece of work. Each call queues a task for a worker.
2. The manager ends its turn. When a worker finishes (`report_done` or end of turn), the hub
   queues a "Report from …" task for the manager, who decides whether follow-up is needed.
3. A worker's `ask_manager` goes to the manager (as a "Question from …" task, answered with
   `answer_question`); the manager's own `ask_user` goes to you. Permission requests always
   go to you. Only the manager of the office a question was asked in can answer it: another
   office's manager is refused in a line that says so (and nothing of the question), and the
   question waits on as it was.

Without a manager, you assign tasks to workers directly and `ask_manager` questions come
to you.

### Finding the project

You do not pick a project for the manager, and you do not type paths. Say "add a `--shout`
flag to the greeting CLI" and the manager works out which folder that is:

- `list_projects` gives it the projects under `ATRIUM_PROJECTS`: every folder holding a
  `.git` up to two levels down (so `clients/acme/site` is found, a project's submodules are
  not), plus top-level folders without a repository, each with its last activity and the
  workers already there. Hidden folders, `node_modules` and the like, and symlinks are
  skipped. The manager may also read the folders themselves when a name does not settle it,
  and asks you (`ask_user`) only when several projects fit or none does.
- If nobody works in that project yet, it calls `hire_worker(platform, project, name,
  reason)` and the hub hires that worker at once: you are not asked. The agent starts in
  that folder under your own account, the manager gets the worker's name back from the call
  and assigns the work in the same turn, and the log shows "hired by <manager>: <reason>".
  What you still decide is everything after the hire: the worker's permission requests
  come to you as before, and in a git checkout its work stays in its own worktree until you
  land it (in a folder that is not a git checkout there is no worktree: it edits the files
  in place).
- What keeps the manager's hiring in bounds is the hub, not the manager's judgement:
  it hires only in folders inside `ATRIUM_PROJECTS` (not the folder itself, and not a
  path elsewhere on the disk: for those it has to ask you); it cannot hire on a
  platform that is signed out or out of quota (see [Accounts and limits](#accounts-and-limits));
  it cannot grow the office past `ATRIUM_MAX_WORKERS` workers (default 8, counting the ones you hired; your own
  hires through the form are not limited); and it is refused a hire where a worker of that
  platform already sits in that folder with nothing queued or running. A name is given
  out once (people are addressed by it), so a hire under a name someone already has is
  refused, for the manager and in the form alike. Fire workers you no longer need: nothing
  fires them automatically, and each one is a running agent process.
- The hire form takes the same names: type `atrium` (it completes from the list) or a
  path. A name that matches nothing, or more than one project, is refused with the
  candidates rather than guessed.

A Claude Code manager (or front desk) is started without `ExitPlanMode` and `AskUserQuestion`:
both stop its turn at a question in its terminal, and a plan approved there would take it out
of read-only mode. Its plans and questions reach you through the office.

The manager's read-only mode is the vendor's, not a sandbox of ours: it can read whatever
your account can read under the folder it starts in, and what it reads goes to that vendor
as model input, like any file an agent opens. Point `ATRIUM_PROJECTS` at a narrower
folder if your projects folder holds things you would not show an agent.

Checked with real agents on 2026-11-12 (a Codex manager over a folder of three projects): an
instruction that named no folder and asked for two small changes ("the notes site project"
and "the blog drafts project") led to `list_projects`, two hires and two assignments in the
manager's first turn, 18 seconds after the instruction, with nothing for the user to
answer; both reports were back 50 seconds after the instruction. The git project's checkout
stayed untouched (the change sat on the worker's branch); the other folder is not a git
checkout, so its new file was written in place.

### What waits on you, told to the front desk

What you say in the main box names nothing it answers. "好" or "合併了" may be about the plan
that waits for you, a question, or nothing that waits at all, and the front desk could only
guess. So when the hub writes your words for the front desk, it adds after them what waits on you
now, under a heading that says whose words these are:

```
# Waiting on the user now (added by the office; not the user's words)
1. plan 5e1f0a2c · Shop · plan "結帳頁改版" waits for the user to approve it · waiting 2 h
2. question c4a81f06 · Shop · Kai asks: "優惠碼要不要區分大小寫？" · waiting 15 min
```

- **One thing waits**: the desk is told to read your words as about it, unless they plainly are
  not. **More than one**: to tell which when that is plain, and to ask you (`ask_user`, with
  "something new" among the answers) when it is not. **Nothing waits**: nothing is added, and the
  message is to the letter what it was.
- **What is listed** is what is yours to decide (`src/hub/waiting.ts`, read off 待辦): a plan to
  approve or land, a stuck plan, a pull request, a question, someone waiting in a terminal, a
  hand-off, a refused command, a branch to land, an office with no projects, a document to look
  at. Not what only tells you something (work held back by your limits, a card with nothing to
  press while its team is at it). At most 6, what has waited longest first (the order 待辦 is
  worth answering in), the rest as a number;
  a sentence of at most 80 characters each, 1,200 in all. A name or a title is cleaned before it
  is written (one line, no square or angle brackets, no `#` first), so that it cannot look like
  another message.
- **Only for the front desk, and only for words with no mark**: a reply to a message (the 回覆
  button) names what it answers and has no list; neither has what you say to an office's manager
  or to a person.
- **Nowhere on the page**: the list is read when the message is written and kept nowhere, so
  neither the task nor `/api/state` has it. The hub's line before the message says how many
  characters it added (`[Atrium message 0a1b2c3d (558 characters added by the office) from the
  user]`), and the page leaves exactly those out of your words: they are under the card's 看辦公室
  說明, with the other notes. The same heading typed by yourself is your own words and stays.
- **To switch it off**: there is no setting. Revert the one commit that adds it ("使用者從主輸入框
  對前台說話時，hub 在他的話後面附上「現在在等使用者的事」") and restart the hub; `src/hub/waiting.ts`
  may stay, nothing else uses it. Messages sent before the revert then show the list after your
  words in the front desk's conversation (the older page reads that line no more); nothing else
  changes.

### What a card and a notification say, and in which order

Four things about 待辦 and the notifications that follow from it (`src/hub/needs.ts`,
`src/hub/waiting.ts`, `src/hub/push.ts`):

- **A check that ran out of time says so.** When the office's own check of a branch is stopped at
  its time limit, the card's title begins 超過時間： ("Out of time: ") and its text says the command
  was stopped at the limit, with the last it printed. It is not shown as a check that failed: nothing
  was found wrong, the run did not end. A branch of a person's whose commits are all in a plan's
  branch already gets no card of its own: it lands with the plan.
- **A stuck plan says who it waits for.** 計畫卡住，等負責人處理：… ("Stuck, with its manager: …")
  only tells: its manager has the failure and is at it, nothing can be landed, and there is nothing
  for you to press. It becomes a card that is yours to decide only when the manager is done with it
  and it is still stuck (計畫卡住，等你決定：…), or when it is its gate that failed. An item whose dependencies are all done is no longer left `blocked`.
- **A notification is sent only for what is yours to decide** (the same `decides()` the list for
  the front desk uses): a card that only tells is on the page and sends nothing, and is sent the
  moment it turns into one you have to answer. Its link is `/app#needs`, the list and not the one
  card: the older page takes everything after `#` as a tab's name, so a card's id there opens
  nothing.
- **What waits is listed oldest first**: in what the front desk is told (see above), what has
  waited longest is number 1, and the six that are named are the six oldest.

A plan you merged yourself outside the office (its branch's last commit is in the project
folder's HEAD) is taken for landed at the next listing and has no card. A squash merge is not:
its card says the changes seem to be there already and can be put aside. A pull request merged on
GitHub that the folder has not pulled has a card that says so, for two weeks.

### Triage and meetings

The manager triages every instruction. Small, clear work is assigned directly. Large or
unclear work goes through a meeting:

1. `convene_meeting(topic, brief)` gives every available worker (up to 4) a "Meeting" task:
   read the code, call `propose(text)` once, change nothing.
2. When every attendee has proposed or ended their turn, the manager gets one "Meeting
   results" message with all proposals.
3. The manager merges them and calls `submit_plan(title, items, gate)`. The plan shows up in the
   panel with one line per task, each task's acceptance criteria, its verify command and the gate;
   nothing is assigned until you approve it. A rejection
   (with an optional reason) goes back to the manager as a message.

Verified end to end on 2026-11-11 with a Codex manager, an agy worker and a Codex worker: the
manager chose to convene, both workers proposed, the merged plan split file ownership between
them, and after approval they built a small CLI with 18 passing tests, coordinating through
`send_message`.

### The plan loop

Once you approve a plan, the hub runs it; the manager is not in the loop. The scheduling
rules (persisted status is the authority, dependencies gate dispatch, a failure blocks its
dependents, the coordinator hears once):

- Every item has an `id`, a worker, and `depends_on` (other item ids). An item is assigned as
  soon as all its dependencies are `done`; independent items run in parallel, at most 4 of
  one plan in flight at a time.
- An item may say what it `uses` outside its own directory that two cannot have at once
  (`uses: ["port:5173"]`, `["db:dev"]`, `["ios-simulator"]`). Every worker has its own copy of
  the files, but they share the computer: such an item starts only while no other item, of
  any plan, that names one of the same things is queued or running, and it is told what it
  has. The names are the manager's and are compared as written (lower case); you see them on
  the plan before you approve it. The plan's gate takes no part in this.
- Only `done` satisfies a dependency. A `failed` (or cancelled) item marks everything
  downstream `blocked`; items that do not depend on it keep going.
- An item with `check: true` is a checkpoint: its body says what to verify and the worker is
  told to report PASS or FAIL with findings, not to extend the work. Plans are expected to end
  with one. What it verifies, and what makes a plan `done`, is described under
  [Acceptance criteria and the gate](#acceptance-criteria-and-the-gate).
- When every item is terminal the manager gets ONE message listing each item's result. A
  finished plan is summarised to you; a stuck plan is the manager's call: `retry_item(plan_id,
  item_id, note)` re-runs a failed item with a fresh instruction (its blocked dependents
  resume), `cancel_plan(plan_id)` stops it, or `ask_user`. You can also cancel from the Plans
  section.
- A worker that ends its turn without `report_done` gets its last message recorded as the
  summary ("no report; last words …"), so the plan report is never empty.
- Plans and item status are persisted. After a hub restart an item that was running is
  re-assigned with a fresh instruction and the plan continues.

Verified end to end on 2026-11-12 with the same team (Codex manager, agy and Codex workers):
after a meeting the manager submitted two parallel items plus a check depending on both; once
approved, the hub ran all three with no worker-to-worker messages and woke the manager exactly
once, with the check's PASS and the 24 passing tests in the report.

### Worktrees and landing

Two agents editing one directory overwrite each other and run tests against half-finished
work, so a worker hired in a git project does not work in your checkout. It gets its own
linked worktree under `<data>/worktrees/` and the hub does all the git:

- **Plan items.** A plan gets a branch `atrium/plan-<id>` (created from your current HEAD
  when its first item starts). Each item starts on its own branch cut from the plan branch, so
  it already contains every item finished before it. When the worker's turn ends the hub
  commits what it left and merges the item into the plan branch (with `git merge-tree`, so no
  checkout is touched). The item counts as `done` only after that merge; `report_done` alone
  just records the summary. A check item therefore runs on the integrated result, not on one
  worker's copy.
- **Conflicts.** If the merge conflicts with work integrated meanwhile, nothing is merged and
  the item goes back to the same worker once: the integrated work is merged into their
  worktree, the conflict markers are left in the files, and the instruction names those files.
  A second conflict, or markers still present at the end of that turn, fails the item (its
  dependents block and the manager hears as usual). A failed item keeps its work on its item
  branch and a retry continues from there.
- **Other tasks** (direct assignments, messages) are committed on the worker's own branch
  `atrium/desk-<name>-<id>`, which restarts from your HEAD whenever it holds nothing unlanded.
- **Landing is yours.** Nothing reaches your checkout by itself. A finished plan is listed
  in the panel with a **land** button (`POST /api/land` with `planId`, or with `employeeId` for
  a worker's own branch). Land runs a normal `git merge` of that branch into whatever you have
  checked out; if git refuses (conflicts with your own changes, a dirty file in the way) the
  merge is aborted and you see the error. A stuck or cancelled plan cannot be landed;
  its branch stays in the repository for you to inspect or merge by hand.

Things to know:

- The hub's commits on `atrium/*` branches are made with `--no-verify` and without GPG
  signing (nobody is there to answer a hook or a passphrase prompt), under your git identity
  (or `Atrium <atrium@localhost>` when none is configured). The Land merge itself is an
  ordinary merge in your repository: your hooks and signing settings apply.
- A fresh worktree has only tracked files. `node_modules`, `.env` and build output are not
  there; a worker that needs them has to install or build first.
- Workers are told not to commit, switch branches or push. Whatever they leave uncommitted is
  committed for them, so nothing is lost when a turn fails or a worker is fired (firing removes
  the worktree; branches that still hold work stay).
- The manager stays in the project directory, read-only. It reads unlanded work with
  `git diff HEAD...<branch>`.
- A project that is not a git repository (or has no commit yet) works as before: everyone
  shares the directory and `report_done` closes the task immediately. The demo mode never
  uses worktrees.
- Git calls are synchronous, so the hub pauses for a moment (well under a second per finished
  turn on a small repository) while it commits and merges.

Verified end to end on 2026-11-12 with a Codex manager, an agy worker and a Codex worker: two
parallel items each added a CLI flag to the same three files. The first to finish was merged;
the second conflicted, went back to its worker with the markers in place, was resolved and
merged about three minutes later; the check then ran on the merged result (30 tests) and
passed. The project's checkout did not move until Land was pressed.

### Acceptance criteria and the gate

A worker saying "done" and a checker saying "PASS" are both reports. In the first real run of
the plan loop a check item reported PASS although the two commands it was asked to run had
exited 1. Three things now stand between a report and a finished plan:

- **Acceptance criteria.** Every work item in `submit_plan` must carry `accept`: a list of
  observable conditions ("`greet --limit 2` prints two names and exits 0"). A plan without
  them is rejected back to the manager. You see them on the plan before you approve it, the
  worker gets them with the task, and a check item gets the criteria of everything it depends
  on (also transitively) to go through one by one.
- **Verdicts are explicit.** A check item is `done` only if its report starts with PASS (or
  `report_done` is called with `verdict: "pass"`). The first FAIL sends the work back by itself
  (see [What keeps the loop honest](#what-keeps-the-loop-honest)); a second FAIL, or no clear
  verdict, fails the item, which blocks the plan and wakes the manager like any other failure.
  The check is told that a command that errors where a criterion expects success is a FAIL.
- **The gate.** A plan can carry one shell command, typically the project's real test or build
  command. When every item is done the hub runs it itself and the plan becomes `done` only if
  it exits 0. No agent is involved in that decision.

How the gate runs:

- The manager proposes the command in `submit_plan`; it is shown in the approval form, where
  you can edit it, add one, or clear it. **The hub runs it through your shell with your
  permissions and without a permission prompt; approving the plan is approving that command.**
  Read it like you would read a command an agent asks to run. A plan with no gate still
  works; it is marked "no gate: rests on the workers' own reports" and the manager is told to
  say so.
- In a git project it runs in a throwaway checkout of the plan branch (under
  `<data>/worktrees/gate-*`, removed afterwards), so it tests the integrated result and never
  your checkout. That checkout has only tracked files: no `node_modules`, no `.env`, no build
  output, so the command has to include its own setup (`npm ci && npm test`). Without
  worktrees it runs in the project directory itself.
- `CI=1` is set, stdin is closed, and the command is killed with everything it started after
  `ATRIUM_GATE_TIMEOUT` seconds (default 600). The last 8000 characters of output are kept.
- While it runs the plan is `gating`. A failure (non-zero exit, time limit, could not start)
  leaves the plan `blocked`, and a blocked plan cannot be landed. The manager gets the command, the exit code
  and the end of the output, and can `retry_item(plan_id, item_id, note)` on the item that
  caused it (a `done` item can be reopened only in this situation; its worker continues from
  the integrated result and gets the gate output), `retry_item(plan_id, "gate")` when the
  failure was transient, cancel, or ask you. `POST /api/gate` with `planId` (and
  optionally a corrected `gate`) runs it again.
- The gate has to have passed on what landing makes. If your checkout got commits after the
  gate passed, the branch alone is no longer that: Land is refused and the row offers
  `rerun gate` instead. The office then merges the checkout into the plan branch (with
  `git merge-tree`; your checkout is not touched) and runs the gate on the two together. When
  it passes, landing is a fast-forward to the commit the gate ran on; when it fails, the plan
  is `blocked` like after any failed gate. A plan without a gate lands as before.
- A hub restart while the gate is running starts the gate over.

What this does not do yet: reopening a done item after a failed gate does not re-run the
check items that depend on it (the gate itself runs again). Per-item commands and the rule
that a check is not done by an author are described under
[What keeps the loop honest](#what-keeps-the-loop-honest).

Verified end to end on 2026-11-12 with a Codex manager, an agy worker and a Codex worker. The
manager proposed two parallel items and a check, each with concrete criteria, and the gate
`npm test`; at approval the gate was edited to also require CHANGELOG entries that the plan
did not cover. Both items and the check finished (36 tests, PASS), the hub ran the gate on the
plan branch and it exited 2, and the plan was `blocked`. Eight seconds later the manager had
read the output ("the gate failed because `CHANGELOG.md` is missing") and reopened one item
with `retry_item`; its worker added the file on top of the integrated result, the gate ran
again and passed, and only then could the plan be landed.

## What keeps the loop honest

An agent saying "done" proves nothing, and an agent that stops saying anything must not hold
the office up for ever. What the hub does about it, in its own code rather than in a prompt:

- **Verify commands.** A work item may carry `verify`: one shell command that proves it (a
  test file, a build). You see it in the plan card as a line starting with `$` and approve it
  with the plan. When the worker's turn ends the hub runs it in the worker's directory, with
  your permissions and no prompt: only exit code 0 lets the item be integrated. A failure
  goes back to the same worker once, with the command's output; a second failure fails the
  item and the manager hears. In a worktree, what the worker made is committed first and what
  the command left behind (build output, logs) is thrown away, so it is never integrated.
- **The gate** proves the whole result the same way, once every item is done (above).
- **Independent checks.** A check item may not be given to a worker who wrote any of the work
  it checks: the plan is refused and the manager is told who can take it, or to hire a second
  worker (on another platform when it can: it sees other mistakes).
- **A FAIL goes back once.** The first time a check says FAIL, the last work item it rests on
  goes back to its worker with the check's findings, on top of the integrated result, and the
  check runs again when that is done; the manager is not woken. A second FAIL fails the check
  and the manager hears. A check that ends without a verdict sends nothing back: that is the
  checker's failing. After the manager's `retry_item` the check may send work back once more.
- **The round.** Every 30 seconds the hub goes round the office. A task that has run longer
  than the task limit (60 minutes; time spent waiting for you in the terminal not counted) is
  told to stop and fails with that reason; if the agent has not stopped a minute later the
  hub closes the turn itself. Work queued for someone whose terminal is gone fails after a
  minute. Either way the plan gets stuck and the manager hears, instead of hanging.
- **Waiting on you.** An agent that sits at a question in its terminal (a permission, a
  choice) for longer than three minutes is listed in the panel. The hub does not answer it.
- **Limits.** At most six workers are on a turn at once, and at most three per platform;
  work over the limit waits in the queue. The manager is never held back.
  Work held back by them is told to you: at once when its platform is switched off (it would
  never start), and after 30 minutes when it waits behind a limit (a `HELD` card in the panel).
- **Restarts.** Plans, tasks, open questions and what you put aside are in SQLite. A gate
  that was running starts over; a turn that was running is followed to its end.

What still rests on an agent's word: a check item's PASS (a review cannot be reduced to an
exit code), and a work item without a verify command.

## Antigravity

Antigravity reads MCP servers from one place only, its global configuration
(`~/.gemini/config/mcp_config.json`), so the office tools cannot be handed to one agy at start
like to the others. Instead they are registered there once:

```sh
node herdr-app/install.mjs --agy     # undo: agy mcp remove office
```

That is your configuration, so Atrium does not write it by itself; until you have, agy is
shown as not available, with this command. The hub looks each time, so nothing needs a restart.

- Every agy on the computer then starts the server "office". It learns who it is from the
  environment of the agy that started it, which the hub sets on each office agent's command
  line. Started by an agy of your own, it offers no tools.
- Everything else holds for that run only and is never saved (`--settings`): the office tools
  need no question, and the folder the hub chose is trusted.
- A worker runs in agy's auto mode. The manager is refused every file write and every
  command instead of being put in plan mode, because agy's plan mode asks for approval before
  the office tools as well.

## Offices

One hub can hold several offices. An office is a manager and the projects it runs: you hand
each manager its own kind of work, and each plans, hires and assigns only inside its own
office. A project belongs to one office; the main office has every project that no other
office was given, so with nothing set up there is one office and everything works as before.

- **Make one** in the panel's settings: type a name, then give it projects (names under the
  projects folder, separated by commas). Hire its manager from the panel; it gets its own
  space in the Herdr app (`HQ <name>`), and that tab is where you talk to it.
- **Each manager's reach is its office.** Its team, `list_projects`, hiring, assigning and
  plans cover only its own projects and people. A worker's question and a plan's result go to
  that office's manager. Two managers never work in the same repository.
- **You still have one list.** What waits for you, and the review pages, are the hub's: with
  more than one office every row says whose it is, and the list can be narrowed to one.
- **Nothing is taken twice.** How much runs at once and the vendor accounts are counted for
  everyone together. An office can be given a share of its own ("its workers at once"), so
  that one office's plan cannot take every seat.
- A project cannot be moved while people of the other office work in it, and an office is
  closed only when nobody works there and no plan of it is under way.

Over HTTP: `POST /api/offices` (`{name, projects, maxConcurrent}`, with `id` to change one),
`POST /api/offices/remove`, and `office` on `/api/hire` (for a manager) and `/api/instruct`.

## Review before landing

A finished plan asks to be landed. Before answering, press **review** on that row in the panel
(or open the plan under 計畫 in `http://127.0.0.1:4800/app`; `/review/<id>` leads there): the
office shows one view per plan, read off the plan and git.

- **Proof first.** For every item: its acceptance criteria, the command the office ran on it
  and how that ended (with the output), who checked it and what they found, and the worker's
  own report. An item that rests on the worker's word only is marked, and counted at the top.
- **Then what changed, item by item.** Each item shows only what it added to the plan branch;
  an item that was sent back shows each round apart. "Everything that lands" shows the whole
  difference Land would merge, and says so when it no longer merges cleanly into your checkout.
- **What to read first.** Files that prove the work (tests, CI), that it runs on (dependencies,
  build), or where a mistake costs most (migrations, secrets, auth, payment, agent rules) come
  first and are listed at the top. A removed test is called out. It is a guess from the path,
  there to order the reading.
- **A comment is an instruction.** Click a line number to comment on that line; "Send back"
  returns the item to its worker with your note and the commented lines. The worker changes
  the integrated result, the item's command runs again, every check that rests on it runs
  again, and so does the gate. Comments are kept in the browser until they are sent.
- **Land** is on the page too, and stays yours.

Unified or side by side; light or dark follows the system, or choose it in the settings (外觀與語言); it fits a phone. The
hub listens on this computer only: to read the page from another device, put a private tunnel
in front of it and name the tunnel's host in `ATRIUM_HOSTS` (comma-separated). The hub
refuses requests that name any other host or come from another site's page.

## The office in a browser

The hub's own address (`http://127.0.0.1:4800/app`; `/` leads there) is the office as a web page, for a tablet, a
phone or another computer: what the Herdr app's panel does, without the Herdr app.

- Tell a manager what to do (per office when there are several), or hire one.
- Everything that waits on you, in full, with its answers as buttons and a field for any
  other answer: approve a plan or send it back, land or open a pull request, answer a
  question, type into a waiting terminal, rerun a gate or cancel a stuck plan.
- The plans under way with their items, what you asked and what the manager said back, and
  who is working on what, with "Stop" and "Let go".
- The settings: limits, which platform may manage, work and check and on which model,
  offices and their projects, and the daily routines.

It reads the hub every three seconds; what you are typing stays. The plans are one tap away
(計畫). Tap someone and their terminal is there too, live: the page is put on
it as `hc attach` puts a terminal on it, so what is typed goes to the agent key by key and it
takes the page's size. It is drawn with xterm.js (`src/hub/vendor/xterm`, MIT), and needs
`python3` on the hub's computer for the pseudo-terminal (`src/hub/pty.py`).

What you said and that still waits its turn can be taken back: `POST /api/instruct/withdraw` with
`{ task }`, for a signed-in browser only, as `/api/instruct` is. It answers `{ ok: true, text,
replyTo?, attachments }` (your own words, what they replied to, and how many files went with
them); the request is kept as cancelled, nobody is told it, and what waits behind it goes on.
What cannot be taken back answers 409 with `why` and changes nothing: `started` (someone is
reading it), `ended`, `not-yours` (a colleague's, a routine's, or your wish in the front desk's
words) or `none`. The old page has no button for it and shows such a request as cancelled
(`test/withdraw.test.ts`). On `/app2` it is 收回 and 改 under what waits its turn, when `queue`
is in `MOVED` (see [The page, twice for a while](#the-page-twice-for-a-while)).

Words said from the main box can be marked as a new request, answering nothing that waits on
you: `POST /api/instruct` with `fresh: true` (only `true` counts; with `replyTo` it is 400 and
nothing is sent). The front desk is then given, in place of the list of what waits on you, the
office's heading and one line saying so, counted among the characters the office added, so a
person's conversation on `/app2` shows your words alone and the line under 看辦公室說明. Nothing
is kept with the request: `GET /api/state` is as it was, and a hub started again before the desk
was told gives the list as for unmarked words. To an office's manager, who is given no list, it
changes nothing (`test/desk.test.ts`, `test/e2e-desk.test.ts`). `/app2` sends it when the user
says what is written is a new matter while something they could reply to waits (新的一件事, or
都不是，是新的一件事 when asked which), with `reply` in `MOVED`; the old page never sends it.

### Signing in on this computer

What decides (an approval, an answer, landing, merging, the settings, the password, a
terminal, an attachment, a restart) is yours, also on the Mac the hub runs on, and so is what
the office knows (its state, memory, reports): a program there (an agent's shell with `curl`)
is refused with `401` and `why: "here"`. Open without signing in are the pages themselves,
which hold nothing of it. No program is an exception: the Herdr panel has no sign-in, so it
says to open the office in the browser.

An agent has no browser; its office tools are taken with the key it was started with instead, in
`office.key` (`0600`) beside its launch files (`src/hub/keys.ts`). An id is not enough, since
it is no secret. An agent started before there were keys has none: let it go and hire again.

This ends taking another's place with an id. It is no wall between agents that may run any
program: they run as you, and can read your files.

- **The first time**: when the hub starts and no browser here is signed in, it opens your
  default browser at `http://127.0.0.1:4800/login#here=…`. That page signs it in and goes on to
  the office. The code is one-time: it works once, for 60 seconds, and only the latest one; it
  comes after `#`, which a browser never sends, so it is in no log, and the hub keeps only a
  hash of what it is exchanged for.
- **A tab opened before**: what it asks is refused and it goes to the sign-in page; *Confirm on
  this Mac* there has the hub open the browser with a new code (once in 30 seconds), and the
  tab goes on by itself once the browser is signed in.
- **After 30 days** the session ends: the next thing you decide goes to the sign-in page, and
  *Confirm on this Mac* signs the browser in again. Restarting the hub does too, since it
  opens the browser when nobody here is signed in. Signing out (`/api/login/out`) ends it at once.
- **Another browser than the default one**, or `ATRIUM_LOGIN_OPEN=none`: sign in with the
  password (Settings, *Other computers*; the switch need not be on).

The session is kept in `data/login.json` as a hash, for 30 days, and in a cookie named after the
port (`atrium_here_4800`), so a test hub on another port signs nothing of the office's out.

The hub listens on this computer only. From another device there are two ways.

- **A private connection**: an SSH forward (`ssh -N -L 4800:127.0.0.1:4800 you@the-mac`, then
  open `http://127.0.0.1:4800/` on that device), or a private network such as Tailscale with
  the name it gives in `ATRIUM_HOSTS`. Encrypted; what decides needs the password there, since
  only this computer's own browser is given a code.
- **The network it is on, with a password**: in the page's Settings, under *Other computers*,
  choose a password (10 characters or more) and turn the switch on. The hub then listens on
  every address, and answers other computers over HTTPS only: through a reverse proxy that
  speaks it (`ATRIUM_PROXIES` for its address, `ATRIUM_HOSTS` for the name). Opened at plain
  `http://<the-mac>.local:4800/`, a page is sent to that name and anything else is refused. A
  session lasts 7 days; five wrong passwords from one address make it wait five minutes; a new
  password, or turning the switch off, signs everyone out. The password and the switch can be
  changed on the hub's own computer only, and the agents' office tools answer to it alone.
  Kept in `data/login.json` (a salted hash).

## Following through

What keeps a plan from ending quietly short of done.

**A stuck plan reaches you.** When an item fails or the gate fails, the manager is told, and
the panel shows a `STUCK` row with what failed and a link to the review page. Answer
`rerun gate` (or `gate: <command>`), `cancel plan`, send an item back from the review page,
or dismiss the row and leave it to the manager. Anything else you write there goes to the
manager as your word on what to do with the plan.

**The office keeps what went wrong.** Every finding on the way is kept with the plan: a
command of the office that failed, a check that said FAIL, a failed gate, a conflict, an item
you sent back, a problem a pull request showed. The review page lists them ("Found on the
way"). From them:

- `GET /api/record` (shown in /app's settings) shows how the plans went, for all and per office: how many
  landed, how many were right the first time, how many you had to send back. This is the
  record that trusting the office more (landing without you) would have to rest on; landing
  stays yours until you decide otherwise.
- A manager is given the latest findings of its office as lessons whenever it is instructed,
  what you sent back first, and is told to plan against them.
- A landed plan is written as one line into the project's `.claude/ledger.jsonl` when the
  project keeps one (the harness format; `agent: "atrium"`, `source: "atrium"`, with
  `findings` and `sent_back`). A project without that file is left alone.

**Routines.** An instruction a manager is given every day at a time of day, as if you had
typed it: "03:00 run the tests in every project and plan fixes for what fails". Set them in
the panel's settings (`HH:MM what to do`, Enter) or with `POST /api/routines
{text, at, office?}`; `GET /api/routines` lists them. A routine runs once a day at or after
its time while the hub is running and the office has a manager. What it leads to goes
through a plan like anything else, so nothing changes without your approval.

**Pull requests.** A finished plan in one repository with an `origin` can go out as a pull
request instead of being landed here: answer `open pr` on the `LAND` row, or press "Open
pull request" on the review page. That pushes the plan's branch and opens the request with
`gh`, with the office's proof as its description. It needs `gh` signed in. From then on the
office looks at the request every minute:

- failing checks, a review that requests changes (with its line comments), or a conflict with
  the base go back to the worker of the last work item; the result is verified, checked and
  gated again as usual, and the office pushes it;
- when checks pass, nobody objects and it merges cleanly, a `PR` row asks you to `merge`
  (or merge it on GitHub yourself; the office notices);
- after three rounds that did not get it green, the office stops and the `PR` row says why.

Opening and merging are your steps each time; the office never pushes to a branch other than
the plan's own.

**Attachments.** Files attached to a request on the office page are stored under
`<ATRIUM_DATA>/uploads/<id>/<safeName>` (outside every project repository and git worktree, so
they are never committed into a project) and carried automatically from the front desk through
leads, meetings, plans, referrals and workers. Every agent is granted read-only access to the
uploads folder (Antigravity gets `read_file(<uploads>)` with `write_file(<uploads>)` denied),
and stored files and their `<id>` folders are locked read-only (`0400`/`0500`) until the hub
deletes or cleans them up—so file and edit tools on any platform cannot overwrite attachments or
create files beside them (an agent allowed to run arbitrary shell commands still shares your OS
user account and could `chmod` them). Defaults: 25 MB per file, 10 files per message, 2 GB total
quota; unattached uploads are removed after 24 hours, and attached files are removed 30 days
after their task and plan finish (files belonging to active tasks or plans are never removed).
Override with `ATRIUM_UPLOAD_MAX_MB`, `ATRIUM_UPLOAD_MAX_FILES`, `ATRIUM_UPLOAD_QUOTA_MB` and
`ATRIUM_UPLOAD_RETENTION_DAYS` (`0` keeps attached files indefinitely).

## Settings

The panel's "settings" view changes these while the office runs; the hub goes by them from
its next decision and keeps them in its data folder. The same over HTTP: `GET /api/settings`,
and `POST /api/settings` with only what changes, e.g.
`{"platforms": {"pi": {"manager": true, "worker": false, "model": "anthropic/claude-haiku-5-5"}}}`.

| Setting | Default | Meaning |
|---|---|---|
| per platform: `enabled` | on | off: nobody is hired on it, its workers get no new work, its CLI is not asked about its account |
| per platform: `manager`, `worker`, `checker` | all on | what it may be hired as, and whether its workers may be given check items |
| per platform: `model` | the CLI's own | the model a new hire gets when none is named (Pi: `provider/model`, which also decides which provider's sign-in is checked) |
| per platform: `maxConcurrent` | 3 | how many of its workers may be on a turn at once |
| `maxConcurrent` | 6 | the same for the whole office |
| `taskTimeoutMin` | 60 | the task limit of the round; 0 for none |
| `waitingAlertMin` | 3 | how long an agent waits in its terminal before the panel lists it |
| `independentChecks` | on | whether a check by an author is refused |

A change applies to what the hub decides next: someone already hired keeps their role and
model, and a turn that is running is not stopped by a lowered limit.

`GET /api/models` lists the models each platform's CLI offers. A place can have a platform and
model of its own: `POST /api/offices` with `{"id", "lead": {"platform", "model"}}` (the manager,
a post's holder; on `main`, the front desk) or `"staff"` (a project office's workers); `null`
takes it back. Someone who is there is moved with `POST /api/model` `{"id", "model", "now"}`:
their terminal ends and starts again on the other model in the same conversation, after their
work in hand, or with `now` at once, their task then taken up where it stopped. The platform
cannot change that way: a conversation does not move between vendors.


`GET /api/docs` lists the user's documents (flows, wireframes, prototypes, research) as pages,
Markdown, PDFs and pictures: in the projects and the posts' folders (pages anywhere git keeps or does
not ignore, submodules too, without built, vendored or served pages; the rest only in a folder for
documents such as docs/), and in the user's own folder `~/Atrium/docs` (`ATRIUM_DOCS`), committed
nowhere, a folder per project. Each has its kind and tags, from `<meta name="atrium:kind">` and
`atrium:tags` (or front matter in Markdown), else guessed from its path and title; the user adds tags
of their own (`POST /api/docs/tags`). `GET /api/docs/open?root=&path=` gives an address
`/doc/<key>/<path>` for one: the key opens that folder's documents and the files they load (no hidden
file, no source) for a day. Pages and pictures are served with a CSP `sandbox` (no
allow-same-origin): they run their scripts but hold no origin of the hub's and send no session; a PDF
comes without it, for the browser's reader, and loads nothing else.

An agent shows the user a document with the office tool `share_doc(path, note, review)`: it appears
as a card with its answer, and with `review` it waits in 待辦 until opened. What the user says about a
document (`POST /api/docs/comment`) goes as a task to the agent who shared it (else its office's lead,
else the front desk), which decides whether it needs anyone above it. The office comes with the skill
`write-doc` (the user's language, one self-contained HTML file, phone-first layout, diagrams), given
once; the user may change or remove it. /app shows the documents under 文件, by project or by kind,
narrowed by tags and type.
## Accounts

Every five minutes the hub asks each enabled CLI whether it is signed in (`claude auth
status`, `codex app-server` `account/read` and `account/rateLimits/read`, `agy models`,
`pi auth check --model <model>`), and the settings view shows the answer. Nobody is hired on
a CLI that is signed out or missing, and the manager is also kept off an account whose usage
window is used up and told which platforms can work. The hub handles no credentials, keeps no
e-mail or organisation, and signs nobody in. Only Codex tells its limits on request.

Not collected in terminals: what each agent spent. The code that adds it up is still there
(`src/hub/prices.ts`, the `spend` table) for when usage is read from the CLIs' own session files.

## Limits so far

- Pi has not been run for real (no provider is signed in). Antigravity has run as a worker through a whole plan, not yet as a manager.
- Claude Code asks once per new folder whether to trust it; answer it in the terminal.
- When an agent ends a turn without `report_done`, the summary is the last lines of its
  screen, terminal decorations included.
- Pull requests have been run against a stand-in for GitHub in the tests, not yet against a
  real repository. They are for plans in one repository, on GitHub, through `gh`.
- A routine that was due while the hub was not running runs when the hub is next up that day,
  and not at all if that day has passed.

## License

MIT
