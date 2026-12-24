<p align="left"><a href="https://synthtechlabs.github.io/"><img src="docs/logo.png" width="84" alt="SYNTH Tech Labs"></a></p>

# SYNTH.TASKER GEN

**Project page:** [synthtechlabs.github.io/projects/tasker-gen](https://synthtechlabs.github.io/projects/tasker-gen/) · **All SYNTH.UNIVERSE tools:** [synthtechlabs.github.io](https://synthtechlabs.github.io/) · **Help:** [support](https://synthtechlabs.github.io/support/)

**Generate importable Tasker tasks from plain language.** Describe an automation
in your own words; SYNTH.TASKER GEN asks your **Gemini CLI** to produce a Tasker
task as XML, lets you review it, and — only when you confirm — saves it as a
`.tsk.xml` file into your Tasker **import folder**. Then you import it in Tasker.

> Part of **SYNTH.UNIVERSE** · Status: **ALPHA** — installed and set up through the SYNTH.CONTROL launcher on a Galaxy Fold 7 (Termux, Node 24). Generating tasks needs your own Gemini CLI, which was not available in the test run — without it the app shows a clear "CLI not found" message. Screenshots to follow.
> Runs standalone **or** as a tool inside the [SYNTH.CONTROL](https://github.com/SYNTHTECHLABS/synth-control) launcher (port **4921**).

## Requirements

- **Gemini CLI** — installed and authenticated by you (not bundled). This tool
  runs it **read-only** (`--approval-mode plan`) and **stores no API keys**.
  See [docs/GEMINI-CLI.md](docs/GEMINI-CLI.md) to install and sign in.
- **Tasker** — your own paid Android app, to import the generated files.
- **Node.js ≥ 18** and **Termux** (Android).

## How it works (two steps, nothing written without confirmation)

1. **Generate (preview).** You enter a task name + a plain-language description.
   The tool wraps it into a prompt, runs the Gemini CLI, and extracts the Tasker
   XML. `POST /api/v1/generate` returns the XML as a **preview** — no file is
   written.
2. **Save (confirm).** You review (and may edit) the XML, then save it.
   `POST /api/v1/save` requires `confirm:true` and writes `<name>.tsk.xml` into
   the import folder (default `/sdcard/Download/SynthOS (Claude Code)/`).
3. **Import in Tasker.** Open Tasker → **Import** and pick the file.

> The quality of the generated XML depends on the Gemini model. Always review
> before importing — this tool never runs the automation, it only writes a file
> you choose to save.

## Install (Android / Termux)

**Option A — via SYNTH.CONTROL (recommended):** open the launcher, find
**SYNTH.TASKER GEN** in the universe tab, install and start. The launcher injects
the port (4921).

**Option B — standalone:**
```bash
pkg install nodejs git
git clone https://github.com/SYNTHTECHLABS/synth-tasker-gen
cd synth-tasker-gen
./install.sh
./scripts/synth-tasker-gen start
# then open http://127.0.0.1:4921/ → first-time setup
termux-setup-storage   # once, so the import folder under /sdcard is writable
```

In the dashboard **Settings** you can set the Gemini binary (`gemini` or
`synth-gemini`), the model, and the import folder.

## Security

See [SECURITY.md](SECURITY.md). Core rules: binds to `127.0.0.1` only;
token + Origin required for every mutating call; the Gemini CLI runs read-only;
**saving a file requires `confirm:true`**; filenames are sanitised to a single
`*.tsk.xml` in the configured folder (no path traversal); no API keys are read,
copied or stored (auth lives in your Gemini CLI); `config.json` is local and
git-ignored.

## API

| Method | Route | Auth | Purpose |
|--------|-------|------|---------|
| GET  | `/api/v1/health` | — | liveness + setup flag |
| GET  | `/api/v1/status` | — | config, queue, recent jobs, outputs count |
| GET  | `/api/v1/config` | — | current config (binary, model, timeout, importDir) |
| GET  | `/api/v1/outputs` | — | read-only listing of saved `*.tsk.xml` |
| GET  | `/api/v1/events` | — | SSE live log |
| POST | `/api/v1/config` | token | update config |
| POST | `/api/v1/generate` | token | generate a task (preview, writes nothing) |
| POST | `/api/v1/save` | token + `confirm:true` | write `<name>.tsk.xml` to the import folder |

Zero runtime dependencies (pure Node.js standard library). Apache-2.0.

<!-- credits -->
## Credits

SYNTH.TASKER GEN builds on the work of these projects. Thank you!

- [Tasker](https://tasker.joaoapps.com/) — João Dias (joaomgcd)
- [Termux](https://termux.dev/) — Termux contributors
- [Node.js](https://nodejs.org/) — OpenJS Foundation
- [Gemini CLI](https://github.com/google-gemini/gemini-cli) — Google

All credits: [synthtechlabs.github.io/credits/](https://synthtechlabs.github.io/credits/). Names and logos belong to their owners; this project is independent and not affiliated with them.
<!-- /credits -->
