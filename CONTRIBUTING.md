# Contributing

## Setup

Node.js 22.12 or a newer 22, or Node.js 24 or 26.

```
npm install
npm run dev                 # development server on http://localhost:5173
npm run -s check -- --fast  # typecheck, layering, quick tests
npm run -s check            # all tests, goldens, build
npm run -s check -- --full  # plus browser and desktop-shell end-to-end tests
```

A release is built and checked with `npm run -s release:dry` (Windows; about four minutes, output in
`release/artifacts/`). The version lives in `package.json`; after changing it run `npm run -s version:sync`. A
release tag is the bare version, such as `0.1.0`.

The browser tests use an installed Edge or Chrome; nothing is downloaded. `AGENTS.md` lists every command and
is also the instruction file for coding agents. The code map is in `docs/CODEMAP.md`, the module layout and
the decisions behind it in `docs/ARCHITECTURE.md`.

## Rules

- **Physical honesty.** Every assumption is visible in the app, and every derived layer says what it does not
  capture. A new assumption or limit goes into `src/ui/assumptions.ts`; then run `npm run -s docs -- --write`
  so the README follows.
- **The calibration is fixed.** The values in `MODEL_DEFAULTS` were fitted against the Earth. A change of the
  model has to leave the calibration tests and the goldens unchanged, unless a recalibration was agreed
  first.
- **No new runtime dependency** without discussing it first.
- **Language.** Documentation, code comments and commit messages are English. User-visible text is written in
  German, wrapped in `t()`, with an English entry in `src/i18n/en.ts` (`npm run -s i18n:check`).
- **Layering.** `src/model`, `src/world`, `src/map` and `src/climate2d` know no DOM. `npm run -s map -- --check`
  enforces the import rules.
- **Obsidian.** Develop the plugin against `test-vault/` inside this repository only. Never point any tool here
  at a vault you care about.
- **Documentation checks.** `npm run -s docs` checks relative links, the generated limits sections and the
  licence, and refuses local paths in tracked files. The screenshots are made by `npm run -s screenshots`
  (needs a build).

## Licence

By contributing you agree that your contribution is published under the MIT License (`LICENSE`).
