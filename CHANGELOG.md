# Changelog — SYNTH.TASKER GEN

All notable changes to this project are documented here.
Format based on Keep a Changelog; versioning follows SemVer.

## [0.1.0] — 2026-12-12 — BETA

### Added
- Generate importable Tasker tasks from plain language via the user's own Gemini
  CLI (read-only `--approval-mode plan`, stream-json), built on `synth-kit.js`.
- Two-step flow: `POST /api/v1/generate` (preview, writes nothing) → review/edit
  → `POST /api/v1/save` (requires `confirm:true`) writes `<name>.tsk.xml` into the
  Tasker import folder (default `/sdcard/Download/SynthOS (Claude Code)/`).
- Read endpoints: `/api/v1/status`, `/api/v1/config`, `/api/v1/outputs` (lists
  saved `*.tsk.xml`), `/api/v1/events` (SSE live log).
- Web dashboard (name + description → generate → review XML → save) and setup wizard.
- Safety: loopback binding, token + Origin on mutating routes, 429 cool-down,
  filename sanitising (single `*.tsk.xml`, no traversal), no API keys stored.
- Smoke test with a fake Gemini CLI (no network): setup, token gate, generate,
  confirm gate, save into a temp folder, outputs listing.
- Port `4921`; Apache-2.0.

### Notes
- Live path against a real Gemini CLI not yet device-tested; verified in demo via
  a fake CLI. The quality of generated XML depends on the Gemini model — review
  before importing.
