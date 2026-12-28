---
name: run-demiurg
description: Launch and drive the Demiurg app to see a change working (the built single file in a headless browser, the dev server, later the Electron shell). Use when asked to run, start, screenshot or try the app.
---

Cheapest first:

1. **Headless proof.** `npm run -s build`, then `npm run -s smoke`: every tab and preset,
   fails on console errors, blank canvases and network requests. One tab as text:
   `npm run -s smoke -- --tab klima --text`. A screenshot:
   `npm run -s smoke -- --tab globus --shot` writes `.shots/<preset>-<tab>.png`; read one
   PNG, not all of them.
2. **Interactive.** Start the preview configuration `demiurg` from
   `.claude/launch.json` (Vite dev server on port 5173) and use the browser pane.
3. **Scripted.** Drive the app through `window.__app.store` (parameters, result, busy
   flag) and the `data-tab` and `data-preset` attributes.

The Electron shell arrives with milestone M9 (`npm run app`).
