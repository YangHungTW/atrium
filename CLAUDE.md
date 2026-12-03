# Atrium

The hub you may be working under runs from this checkout (launchd label `com.example.atrium.hub`).
Pages (`src/hub/*.html`, `i18n.js`) are read from disk on every request: a change is live at once.
Hub code (`src/hub/*.ts`) and changes to the launchd plist need a restart.

## Restarting the hub

- Run `scripts/restart-hub.sh` as **one** command. It unloads, loads again (reading a changed
  plist) and waits until the hub answers, in a detached process.
- Never run `launchctl bootout` (or `kill` the hub) on its own: while the hub is down the user
  cannot open the office to approve the next command, and the work is stuck until someone at
  this computer starts it again.
- Restart only when no other task is running or queued (`curl -s http://127.0.0.1:4800/api/state`).
- Your terminal survives the restart; office tools fail for a few seconds while it comes back.

## Checks

`npm test` (about 100 s) before saying it is done. There is no tsc; the tests are the check.
