# Security — SYNTH.TASKER GEN

## Model
A local, single-user tool on `127.0.0.1`. It runs the user's own Gemini CLI and
writes files the user explicitly confirms. It holds no credentials of its own.

## Guarantees
- **Loopback only.** Binds to `127.0.0.1`; never `0.0.0.0`.
- **No keys.** The tool never reads, copies or stores API keys. Authentication
  lives entirely in the user's Gemini CLI configuration/environment.
- **CLI read-only.** The Gemini CLI is always invoked with `--approval-mode plan`,
  so the model cannot modify files. The CLI is spawned via argv (no shell).
- **Token + Origin.** Every mutating route (`/api/v1/config`, `/api/v1/generate`,
  `/api/v1/save`, job cancel) requires the setup token and a matching loopback Origin.
- **Confirm to write.** `POST /api/v1/save` writes a file only when `confirm:true`
  is sent. Generation alone (`/api/v1/generate`) never touches the filesystem.
- **Safe filenames.** The save name is sanitised to `[A-Za-z0-9 _-]`, collapsed,
  length-capped, and always written as a single `<name>.tsk.xml` inside the
  configured import folder — no path separators, no traversal.
- **Local secrets.** `config.json` (mode `0600`) and `*.token` are git-ignored.

## Not in scope
- The tool does not run or install the generated Tasker tasks; the user reviews
  and imports them in Tasker.
- It does not validate that the generated XML is semantically correct Tasker —
  review before importing.

## Reporting
Open a private advisory on the repository.
