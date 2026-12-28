---
paths:
  - "src/ui/**"
  - "src/three/**"
  - "src/editor/**"
  - "src/globe/**"
  - "src/main.ts"
---

# UI

- No UI framework. The DOM is built with `el()` from `src/ui/views/common.ts`.
- User-visible text is written in German. It goes through `t()` from
  `src/i18n/t.ts` and gets an entry in `src/i18n/en.ts`. Numbers shown to the user go
  through `fmtNum()` from `src/i18n/format.ts` (`de()` in `src/ui/charts.ts` is a thin
  alias).
- Colours come from `src/ui/colors.ts` (validated palettes); do not introduce new ones.
  Temperature is diverging around 0 °C.
- Nothing recomputes while the user edits the map. Expensive runs are button-triggered and
  happen in the worker.
- Verify with `npm run -s check -- --full`. Read a view as text with
  `npm run -s smoke -- --tab <id> --text` before reaching for `--shot`.
- Keep the test hooks stable: `data-tab`, `data-preset`, `window.__app`.
