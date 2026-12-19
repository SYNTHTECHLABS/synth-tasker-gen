#!/usr/bin/env node
'use strict';
/*
 * SYNTH.TASKER GEN — generate importable Tasker tasks with the Gemini CLI.
 * Uses src/synth-kit.js (config/token/auth/HTTP/health/status/static).
 * Domain logic: wrap a plain-language request into a prompt, run the Gemini CLI
 * (argv spawn, --approval-mode plan = read-only, stream-json parser), extract the
 * Tasker XML, then — only on explicit confirm — save it as a .tsk.xml file into
 * the import folder so the user can import it in Tasker.
 *
 * Two-step safety: POST /api/v1/generate returns a PREVIEW (writes nothing);
 * POST /api/v1/save requires confirm:true (and token+origin) before any file is
 * written. The Gemini CLI runs read-only and never writes files itself.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const crypto = require('crypto');
const kit = require('./synth-kit');

const app = kit.create({ slug: 'tasker-gen', name: 'SYNTH.TASKER GEN', version: '0.1.1', defaultPort: 4921, webDir: path.join(__dirname, '..', 'web') });

const DEFAULT_IMPORT_DIR = '/sdcard/Download/SynthOS (Claude Code)/';
const DEFAULTS = { binary: 'gemini', model: '', timeoutMs: 120000, importDir: DEFAULT_IMPORT_DIR };
const QUOTA_COOLDOWN_MS = 10 * 60 * 1000;
let quotaBlockedUntil = 0;

function cfgNow() {
  const c = app.loadConfig() || {};
  return {
    binary: c.binary || DEFAULTS.binary,
    model: c.model || '',
    timeoutMs: Number(c.timeoutMs) || DEFAULTS.timeoutMs,
    importDir: (typeof c.importDir === 'string' && c.importDir.length) ? c.importDir : DEFAULT_IMPORT_DIR
  };
}
function validConfig(c) {
  if (!['gemini', 'synth-gemini'].includes(c.binary)) throw new Error('Binary must be gemini or synth-gemini');
  if (typeof c.model !== 'string' || c.model.length > 80 || !/^[\w.-]*$/.test(c.model)) throw new Error('Model invalid');
  if (!(Number.isFinite(c.timeoutMs) && c.timeoutMs >= 5000 && c.timeoutMs <= 600000)) throw new Error('timeoutMs 5000-600000');
  if (typeof c.importDir !== 'string' || c.importDir.length < 1 || c.importDir.length > 300 || c.importDir.includes('\0')) throw new Error('importDir invalid');
  return { binary: c.binary, model: c.model, timeoutMs: c.timeoutMs, importDir: c.importDir };
}

// ---- Tasker helpers ----
function safeName(n) {
  n = String(n == null ? '' : n).trim().replace(/\.tsk\.xml$/i, '');
  n = n.replace(/[^A-Za-z0-9 _-]/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!n) n = 'task';
  return n.slice(0, 60);
}
function extractTaskerXml(text) {
  if (!text) return null;
  const s = String(text);
  let m = s.match(/<TaskerData\b[\s\S]*<\/TaskerData>/i);
  if (m) return m[0].trim();
  m = s.match(/<Task\b[\s\S]*<\/Task>/i);
  if (m) return '<TaskerData sr="" dvi="1" tv="6.3.13">\n' + m[0].trim() + '\n</TaskerData>';
  return null;
}
function looksLikeTaskerXml(xml) {
  return typeof xml === 'string' && xml.length >= 10 && xml.length <= 200000 && /<Task\b/i.test(xml) && /<\/Task>/i.test(xml);
}
function buildGenPrompt(description, name) {
  return [
    'You are a Tasker (Android automation) expert. Generate exactly ONE importable Tasker task as Tasker XML.',
    'Output ONLY the XML. No explanation, no comments, no markdown code fences.',
    'The root element MUST be <TaskerData> and it MUST contain exactly one <Task>.',
    'Give the task the name "' + name + '". Use valid Tasker action codes. Keep it minimal and correct.',
    '',
    'Task requirement: ' + description
  ].join('\n');
}
function listOutputs(dir) {
  const out = { importDir: dir, exists: false, files: [] };
  try {
    const st = fs.statSync(dir);
    if (!st.isDirectory()) { out.note = 'Path is not a directory.'; return out; }
    out.exists = true;
    for (const name of fs.readdirSync(dir)) {
      if (!/\.tsk\.xml$/i.test(name)) continue;
      try { const s = fs.statSync(path.join(dir, name)); if (s.isFile()) out.files.push({ name, size: s.size, mtime: s.mtime.toISOString() }); } catch (e) {}
    }
    out.files.sort((a, b) => b.mtime.localeCompare(a.mtime));
  } catch (e) { out.note = 'Import folder not reachable (missing or no access).'; }
  return out;
}

// ---- Job queue (runs the Gemini CLI) ----
const jobs = new Map(); const queue = []; let active = null; let nextJob = 0;
const events = []; let seq = 0; const listeners = new Set();
function emit(type, detail, jobId) { const ev = { seq: ++seq, at: new Date().toISOString(), type, detail: String(detail || '').slice(0, 800), jobId: jobId || null }; events.push(ev); if (events.length > 300) events.shift(); for (const res of listeners) { try { res.write('data: ' + JSON.stringify(ev) + '\n\n'); } catch (e) {} } }

function makeJob(prompt, opts) {
  opts = opts || {};
  if (typeof prompt !== 'string' || prompt.length < 1 || prompt.length > 30000) throw new Error('Prompt required (max 30,000 characters)');
  if (queue.length >= 15) throw new Error('Queue full');
  const c = cfgNow();
  const j = { id: 'T-' + String(++nextJob).padStart(5, '0') + '-' + crypto.randomBytes(2).toString('hex'), kind: opts.kind || 'generate', prompt, createdAt: new Date().toISOString(), status: 'queued', stage: 'Queued', model: opts.model != null ? opts.model : c.model, binary: c.binary, timeoutMs: c.timeoutMs, tools: [], stdoutChars: 0, stderrChars: 0 };
  jobs.set(j.id, j);
  if (jobs.size > 100) { for (const [k, v] of jobs) { if (v.status !== 'running' && v.status !== 'queued') { jobs.delete(k); break; } } }
  queue.push(j); emit('QUEUED', j.kind + ' binary=' + j.binary + ' promptChars=' + prompt.length, j.id); pump();
  return j;
}
function info(j) { return { id: j.id, kind: j.kind, status: j.status, stage: j.stage, model: j.reportedModel || j.model || 'auto', createdAt: j.createdAt, elapsedMs: j.elapsedMs || null, error: j.error || null, stats: j.stats || null }; }
function complete(j, status, msg) { if (j.finished) return; j.finished = true; j.status = status; j.elapsedMs = Date.now() - (j.t0 || Date.now()); if (msg) j.error = String(msg).slice(0, 900); emit(status.toUpperCase(), j.error || ('elapsed=' + j.elapsedMs + 'ms'), j.id); if (j.resolve) j.resolve(j); }
function pump() { if (active || queue.length === 0) return; const j = queue.shift(); active = j; run(j).catch(e => { if (!j.finished) { j.t0 = j.t0 || Date.now(); complete(j, 'error', e.message); } }).finally(() => { active = null; pump(); }); }
function waitJob(j) { return new Promise(r => { j.resolve = r; if (j.finished) r(j); }); }
function stopTree(child) { try { process.kill(-child.pid, 'SIGTERM'); } catch (e) { try { child.kill('SIGTERM'); } catch (x) {} } setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {} }, 800); }

async function run(j) {
  j.status = 'running'; j.t0 = Date.now(); j.stage = 'CLI starting';
  if (Date.now() < quotaBlockedUntil) { complete(j, 'quota_exceeded', 'Paused due to API limit until ' + new Date(quotaBlockedUntil).toISOString()); return; }
  let child, text = '', stderr = '', buf = '', fatal = null, initSeen = false, resultSeen = false, failed = false;
  const dec = new StringDecoder('utf8');
  const args = ['--approval-mode', 'plan', '--output-format', 'stream-json'];
  if (j.model) args.push('--model', j.model); args.push('-p', j.prompt);
  emit('SPAWN', 'binary=' + j.binary + ' model=' + (j.model || 'auto'), j.id);
  try { child = spawn(j.binary, args, { env: Object.assign({}, process.env, { NO_COLOR: '1', CI: '1' }), stdio: ['ignore', 'pipe', 'pipe'], detached: true }); j.child = child; emit('PID', String(child.pid || '?'), j.id); }
  catch (e) { complete(j, 'error', 'CLI could not start: ' + e.message); return; }
  const timer = setTimeout(() => { if (j.finished) return; j.timedout = true; stopTree(child); complete(j, 'timeout', 'CLI timeout after ' + Math.floor(j.timeoutMs / 1000) + 's; init=' + initSeen); }, j.timeoutMs);

  function parseLine(s) {
    if (!s.trim()) return; let ev; try { ev = JSON.parse(s); } catch (e) { emit('OUTPUT', s.slice(0, 120), j.id); return; }
    if (ev.type === 'init') { initSeen = true; j.stage = 'Model connected'; if (ev.model) j.reportedModel = ev.model; emit('INIT', 'model=' + (ev.model || '?'), j.id); }
    else if (ev.type === 'message' && ev.role === 'assistant') { if (typeof ev.content === 'string') { text += ev.content; j.stage = 'Generating'; } }
    else if (ev.type === 'tool_use') { j.stage = 'Tool: ' + (ev.tool_name || '?'); j.tools.push(ev.tool_name || '?'); emit('TOOL_USE', ev.tool_name || '?', j.id); }
    else if (ev.type === 'error') { failed = true; fatal = ev.message || (ev.error && ev.error.message) || 'CLI error'; emit('CLI_ERROR', fatal, j.id); }
    else if (ev.type === 'result') { resultSeen = true; j.stats = ev.stats || null; if (ev.status === 'error') { failed = true; fatal = (ev.error && ev.error.message) || 'Result error'; } emit('RESULT', ev.status || '?', j.id); }
  }
  child.stdout.on('data', b => { j.stdoutChars += b.length; if (j.stdoutChars > 2000000) { try { child.kill(); } catch (e) {} fatal = 'Output over limit'; return; } buf += dec.write(b); let p; while ((p = buf.indexOf('\n')) !== -1) { parseLine(buf.slice(0, p)); buf = buf.slice(p + 1); } });
  child.stderr.on('data', b => { j.stderrChars += b.length; stderr = (stderr + b.toString('utf8')).slice(-5000); if (!j.quotaHit && /(status\s*429|RESOURCE_EXHAUSTED|exceeded your current quota)/i.test(stderr)) { j.quotaHit = true; quotaBlockedUntil = Date.now() + QUOTA_COOLDOWN_MS; fatal = 'Google API 429 (quota/rate limit). Paused until ' + new Date(quotaBlockedUntil).toISOString(); emit('QUOTA', fatal, j.id); stopTree(child); } });
  child.on('error', e => { failed = true; fatal = (e && e.code === 'ENOENT') ? 'Gemini CLI not found ("' + (j.binary || 'gemini') + '"). Install it and sign in once in Termux, then retry. See README.' : 'CLI error: ' + e.message; });
  await new Promise(resolve => child.on('close', (code, signal) => {
    clearTimeout(timer); if (buf) parseLine(buf);
    emit('EXIT', 'code=' + code + ' init=' + initSeen + ' result=' + resultSeen + ' chars=' + text.length, j.id);
    if (!j.finished) {
      if (j.cancelled) complete(j, 'cancelled', 'Manually cancelled');
      else if (j.quotaHit) complete(j, 'quota_exceeded', fatal);
      else if (code !== 0 || failed || fatal) complete(j, 'error', fatal || ('Exit ' + code + '; ' + stderr.slice(0, 300)));
      else if (!text.trim()) complete(j, 'error', 'CLI finished without an answer');
      else { j.response = text; complete(j, 'success'); }
    }
    resolve();
  }));
}

function jobResult(j) { return j.status === 'success' ? { ok: true, response: j.response, jobId: j.id, elapsedMs: j.elapsedMs } : { ok: false, error: j.error || j.status, status: j.status, jobId: j.id, elapsedMs: j.elapsedMs }; }

const APP_DEF = {
  onSetup(body) {
    const c = {
      binary: ['gemini', 'synth-gemini'].includes(body.binary) ? body.binary : 'gemini',
      model: typeof body.model === 'string' ? body.model : '',
      timeoutMs: Number(body.timeoutMs) || DEFAULTS.timeoutMs,
      importDir: (typeof body.importDir === 'string' && body.importDir.length) ? body.importDir : DEFAULT_IMPORT_DIR
    };
    try { return validConfig(c); } catch (e) { return DEFAULTS; }
  },
  async status() {
    const c = cfgNow();
    const out = listOutputs(c.importDir);
    return { config: c, queue: queue.length, active: active ? info(active) : null, quotaUntil: Date.now() < quotaBlockedUntil ? new Date(quotaBlockedUntil).toISOString() : null, recent: events.slice(-12), jobs: Array.from(jobs.values()).slice(-10).reverse().map(info), outputs: { importDir: out.importDir, exists: out.exists, count: out.files.length } };
  },
  async routes(ctx) {
    const { req, res, method, pathname, json, readBody } = ctx;

    // --- SSE live log (read) ---
    if (method === 'GET' && pathname === '/api/v1/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': connected\n\n'); listeners.add(res);
      for (const ev of events.slice(-40)) res.write('data: ' + JSON.stringify(ev) + '\n\n');
      const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (e) {} }, 15000);
      req.on('close', () => { clearInterval(hb); listeners.delete(res); });
      return true;
    }
    // --- read (open) ---
    if (method === 'GET' && pathname === '/api/v1/config') { json(res, 200, { ok: true, config: cfgNow() }); return true; }
    if (method === 'GET' && pathname === '/api/v1/outputs') { const c = cfgNow(); json(res, 200, Object.assign({ ok: true }, listOutputs(c.importDir))); return true; }
    if (method === 'GET' && pathname === '/api/v1/jobs') { json(res, 200, { ok: true, jobs: Array.from(jobs.values()).slice(-30).reverse().map(info) }); return true; }

    // --- mutating (token + origin already checked by the kit) ---
    if (method === 'POST' && pathname === '/api/v1/config') {
      const d = await readBody(req) || {};
      try { const merged = validConfig(Object.assign({}, cfgNow(), d)); app.saveConfig(Object.assign({}, app.loadConfig(), merged)); json(res, 200, { ok: true, config: merged }); }
      catch (e) { json(res, 400, { ok: false, message: e.message }); }
      return true;
    }
    // Generate a Tasker task — PREVIEW ONLY, writes no file.
    if (method === 'POST' && pathname === '/api/v1/generate') {
      const d = await readBody(req) || {};
      const desc = String(d.description || '').trim();
      const name = safeName(d.name || 'task');
      if (desc.length < 3) { json(res, 400, { ok: false, message: 'A description of at least 3 characters is required.' }); return true; }
      if (desc.length > 4000) { json(res, 400, { ok: false, message: 'Description too long (max 4000 characters).' }); return true; }
      try {
        const j = makeJob(buildGenPrompt(desc, name.replace(/_/g, ' ')), { kind: 'generate', model: d.model });
        const out = await waitJob(j);
        if (out.status !== 'success') { json(res, out.status === 'quota_exceeded' ? 429 : 504, jobResult(out)); return true; }
        const xml = extractTaskerXml(out.response);
        if (!xml) { json(res, 422, { ok: false, message: 'No Tasker XML found in the model output.', jobId: j.id, raw: String(out.response || '').slice(0, 2000) }); return true; }
        json(res, 200, { ok: true, name, filename: name + '.tsk.xml', xml, jobId: j.id, elapsedMs: out.elapsedMs });
      } catch (e) { json(res, 400, { ok: false, message: e.message }); }
      return true;
    }
    // Save a reviewed task into the import folder — requires confirm:true.
    if (method === 'POST' && pathname === '/api/v1/save') {
      const d = await readBody(req) || {};
      if (d.confirm !== true) { json(res, 400, { ok: false, message: 'Confirmation required: set confirm=true to write the file.' }); return true; }
      const name = safeName(d.name || 'task');
      const xml = String(d.xml || '');
      if (!looksLikeTaskerXml(xml)) { json(res, 400, { ok: false, message: 'Invalid Tasker XML (needs a <Task>...</Task> element).' }); return true; }
      const dir = cfgNow().importDir;
      try {
        fs.mkdirSync(dir, { recursive: true });
        const full = path.join(dir, name + '.tsk.xml');
        fs.writeFileSync(full, xml, 'utf8');
        emit('SAVED', full, null);
        json(res, 200, { ok: true, path: full, filename: name + '.tsk.xml', bytes: Buffer.byteLength(xml) });
      } catch (e) { json(res, 500, { ok: false, message: 'Could not write to the import folder: ' + e.message, importDir: dir }); }
      return true;
    }
    if (method === 'POST' && /^\/api\/v1\/jobs\/T-[\w-]+\/cancel$/.test(pathname)) {
      const id = pathname.split('/')[4]; const j = jobs.get(id);
      if (!j) { json(res, 404, { ok: false, message: 'unknown' }); return true; }
      if (j.status === 'queued') { const n = queue.indexOf(j); if (n >= 0) queue.splice(n, 1); j.t0 = Date.now(); complete(j, 'cancelled', 'cancelled before start'); }
      else if (j.status === 'running') { j.cancelled = true; if (j.child) stopTree(j.child); }
      json(res, 200, { ok: true, status: j.status });
      return true;
    }
    return false;
  }
};

if (require.main === module) app.serve(APP_DEF);
module.exports = { APP_DEF, safeName, extractTaskerXml, looksLikeTaskerXml, buildGenPrompt, listOutputs };
