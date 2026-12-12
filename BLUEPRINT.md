# SYNTH.TASKER GEN — Blueprint

## Purpose
Turn a plain-language description into an importable Tasker task (`.tsk.xml`)
using the user's own Gemini CLI, with a review-then-confirm save into the Tasker
import folder. Closes the loop with [synth-tasker-bridge](https://github.com/SYNTHTECHLABS/synth-tasker-bridge)
(which lists that same folder) and builds on [synth-gemini-gateway](https://github.com/SYNTHTECHLABS/synth-gemini-gateway)'s proven CLI integration.

## Architecture
- Built on `src/synth-kit.js` (config/token/auth/HTTP/health/status/static).
- Reuses the Gemini CLI engine: a single-slot job queue spawns the CLI via argv
  (`gemini --approval-mode plan --output-format stream-json [--model X] -p <prompt>`),
  parses stream-json, handles a 429 cool-down. Read-only — the model changes no files.
- Domain logic: `buildGenPrompt` wraps the request; `extractTaskerXml` pulls the
  `<TaskerData>…</TaskerData>` (or wraps a bare `<Task>`); `safeName` sanitises the
  filename; `listOutputs` lists existing `*.tsk.xml` read-only; the save route writes.

## Workflow
Setup (port) → Settings (binary/model/importDir) → **Generate** (`POST /api/v1/generate`,
preview only) → review/edit XML → **Save** (`POST /api/v1/save` with `confirm:true`)
→ file in the import folder → **Import in Tasker**.

## Security
See SECURITY.md. No keys stored (auth in the user's CLI); CLI read-only; loopback
binding; token+origin on mutating routes; save gated by `confirm:true`; filename
sanitised to one `*.tsk.xml` in the configured folder; no path traversal.

## Open / next
Real device test; richer prompt templates and example library; optional profile
(`.prf.xml`) output; optional routing through synth-gemini-gateway instead of a
direct CLI spawn; screenshots; license/visibility.
