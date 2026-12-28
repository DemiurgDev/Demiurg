---
paths:
  - "src/model/**"
  - "src/world/**"
  - "src/map/**"
  - "src/climate2d/**"
---

# Pure core

- No DOM, no three.js, no store, no imports from `src/ui`, `src/three` or `src/worker`.
  `npm run -s map -- --check` enforces it.
- `MODEL_DEFAULTS` in `src/model/params.ts` are calibrated against Earth. Do not change
  them, or the equations they feed, unless the owner has decided on a recalibration.
- After any change under `src/model`: `npm run -s check` (calibration tests and goldens
  stay green and unchanged) and `npm run -s sim -- summary --preset earth` (global mean
  about 15.8 °C, a sea-level mean; see `CALIBRATION.md`).
- Questions about model behaviour go through `npm run -s sim -- …`, not through
  throw-away test files.
- A new parameter needs its type and default in `params.ts`, an entry with a source badge
  in `src/ui/schema.ts`, and a line in the assumptions view if it is an assumption.
- Every new derived quantity states what it does not capture (see "What the model does
  not capture" in `docs/ARCHITECTURE.md`).
