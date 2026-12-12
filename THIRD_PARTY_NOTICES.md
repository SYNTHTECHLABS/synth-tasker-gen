# Third-Party Notices — SYNTH.TASKER GEN

No bundled runtime dependencies (no node_modules).

External programs (provided by the user, not bundled):
- **Gemini CLI** (`gemini` / `synth-gemini`) — installed and authenticated by the user; run read-only (`--approval-mode plan --output-format stream-json`); contacts Google's cloud. Its own license; not part of this project. This tool stores no keys.
- **Tasker** — the user's own paid third-party app; imports the generated `.tsk.xml` files. Its own license; not bundled.

Node.js standard modules (MIT): http, fs, path, child_process, string_decoder, os, crypto.
