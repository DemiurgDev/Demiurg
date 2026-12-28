---
paths:
  - "plugin/**"
  - "electron/**"
  - "test-vault/**"
  - "scripts/**"
---

# Vault safety

- The owner's real Obsidian vault must never be read or written by anything you run.
  Plugin builds are copied only into `<repo>/test-vault`; the copy script refuses every
  other target.
- Never call the Obsidian CLI: it falls back to the most recently focused vault.
- Never start the Obsidian in `.cache/obsidian` directly, and never open an `obsidian://`
  link through the system (`start`, `Invoke-Item`, a second launch by hand): the link can
  reach the owner's real vault. Only `scripts/lib/obsidian-sandbox.mjs` starts it
  (`npm run -s obsidian:smoke`), shielded by `obsidian-shim.cjs`, on a temp profile and a
  temp copy of `test-vault/`. The reasons are in AGENTS.md, hard rule 1.
- Electron tests use a temp user-data dir and stubbed dialogs, so native dialogs and the
  recent-files list cannot reach real files.
- The plugin never writes the world file and never creates a note without asking the
  user.
