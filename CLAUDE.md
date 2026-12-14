# Atrium

The hub you may be working under runs from this checkout (launchd label `com.<you>.atrium.hub`, the one `*.atrium.hub.plist` in `~/Library/LaunchAgents`).
Pages (`src/hub/*.html`, `i18n.js`) are read from disk on every request: a change is live at once.
Hub code (`src/hub/*.ts`) and changes to the launchd plist need a restart.

## Restarting the hub

- Run `scripts/restart-hub.sh` as **one** command. It unloads, loads again (reading a changed
  plist) and waits until the hub answers, in a detached process.
- Never run `launchctl bootout` (or `kill` the hub) on its own: while the hub is down the user
  cannot open the office to approve the next command, and the work is stuck until someone at
  this computer starts it again.
- Restart only when no other task is running or queued. The hub tells that to a signed-in browser
  only (no program is an exception): ask the user, who sees it in the office.
- Your terminal survives the restart; office tools fail for a few seconds while it comes back.

## Checks

`npm test` (about 100 s) before saying it is done. There is no tsc; the tests are the check.

A hub you start yourself to try something (port 4801 or 4802, data in a temp folder) gets
`ATRIUM_HC_SESSION=<a name of its own>`: without it, the agents it hires would open in the user's
own Herdr and stay there after it. The hub refuses to open them in the user's hc anyway.
