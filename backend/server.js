'use strict';

require('dotenv').config();
const express = require('express');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const cors = require('cors');
const { Server } = require('socket.io');
const { mask } = require('./mask');
const gh = require('./github_pr');
const { precheck, runLoop } = require('./agent_loop');

const SCENARIOS = ['bug-app', 'bug-docker', 'bug-security'];
const RUNS_FILE = path.join(__dirname, 'data', 'runs.json');
const WEBHOOK_DELIVERIES_FILE = path.join(__dirname, 'data', 'webhook-deliveries.json');
const MAX_RUNS = 200;
const MAX_EVENT_FIELD_LENGTH = 20_000;
const app = express();
const server = http.createServer(app);
const origin = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';
const io = new Server(server, { cors: { origin } });
app.use(cors({ origin }));
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
let busy = false;

function createRateLimiter({ max, windowMs }) {
  const entries = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let entry = entries.get(key);
    if (!entry || now - entry.startedAt >= windowMs) entry = { startedAt: now, count: 0 };
    entry.count += 1;
    entries.set(key, entry);
    if (entries.size > 10_000) {
      for (const [ip, value] of entries) if (now - value.startedAt >= windowMs) entries.delete(ip);
      while (entries.size > 10_000) entries.delete(entries.keys().next().value);
    }
    if (entry.count > max) return res.status(429).json({ error: 'rate limit exceeded' });
    return next();
  };
}
const limitTrigger = createRateLimiter({ max: 5, windowMs: 60_000 });
const limitPrActions = createRateLimiter({ max: 20, windowMs: 60_000 });
const limitWebhook = createRateLimiter({ max: 60, windowMs: 60_000 });

function tokenMatches(candidate) {
  const expected = process.env.DEMO_TOKEN || '';
  const provided = String(candidate || '');
  const expectedBytes = Buffer.from(expected);
  const providedBytes = Buffer.from(provided);
  if (expectedBytes.length < 32 || expectedBytes.length !== providedBytes.length) return false;
  return crypto.timingSafeEqual(expectedBytes, providedBytes);
}
function requireToken(req, res, next) {
  if (!tokenMatches(req.get('x-demo-token'))) return res.status(401).json({ error: 'unauthorized' });
  return next();
}
io.use((socket, next) => {
  if (tokenMatches(socket.handshake.auth && socket.handshake.auth.token)) return next();
  return next(new Error('unauthorized'));
});
function newRunId() { return 'run-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'); }
function saveRun(record) {
  let records = [];
  try { records = JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8')); } catch { /* initialize absent data */ }
  if (!Array.isArray(records)) records = [];
  records = records.filter((item) => item && item.runId !== record.runId);
  records.push(record);
  fs.mkdirSync(path.dirname(RUNS_FILE), { recursive: true });
  fs.writeFileSync(RUNS_FILE, JSON.stringify(records.slice(-MAX_RUNS), null, 2));
}
function readWebhookDeliveries() {
  try {
    const deliveries = JSON.parse(fs.readFileSync(WEBHOOK_DELIVERIES_FILE, 'utf8'));
    return Array.isArray(deliveries) ? deliveries : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
function rememberWebhookDelivery(deliveryId) {
  const deliveries = readWebhookDeliveries().filter((item) => item && item.id !== deliveryId);
  deliveries.push({ id: deliveryId, seenAt: Date.now() });
  const recent = deliveries.filter((item) => Date.now() - item.seenAt < 7 * 24 * 60 * 60 * 1000).slice(-2_000);
  fs.mkdirSync(path.dirname(WEBHOOK_DELIVERIES_FILE), { recursive: true });
  const temporary = WEBHOOK_DELIVERIES_FILE + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(recent));
  fs.renameSync(temporary, WEBHOOK_DELIVERIES_FILE);
}
function bounded(value) {
  return String(value || '').slice(0, MAX_EVENT_FIELD_LENGTH);
}

async function pipeline({ runId, scenario, branch, source }) {
  const started = Date.now();
  const events = [];
  let repoDir;
  let status = 'failed';
  let attempts = 0;
  let prUrl = '';
  const emit = (partial) => {
    const event = { runId, step: 'detected', attempt: 0, maxAttempts: 3, status: 'running', message: '', logs: '', diff: '', prUrl: '', timestamp: new Date().toISOString(), ...partial };
    for (const field of ['message', 'logs', 'diff']) event[field] = bounded(mask(event[field] || ''));
    if (typeof event.explanation === 'string') event.explanation = bounded(mask(event.explanation));
    events.push(event);
    io.emit('run:event', event);
  };
  try {
    emit({ step: 'detected', status: 'running', message: 'Failure detected on ' + branch + ' (' + source + ')' });
    repoDir = await gh.cloneRepo(runId, branch);
    const check = await precheck({ repoDir, runId });
    if (check.initialCode === 0) {
      status = 'noop';
      emit({ step: 'failed', status: 'error', message: 'No failure reproduced; nothing to repair.' });
      return;
    }
    const result = await runLoop({ runId, repoDir, emit, initialCode: check.initialCode, initialLogs: check.initialLogs });
    attempts = result.attempts;
    if (result.status !== 'success') return;
    const fixBranch = 'fix/proofloop-' + runId;
    await gh.commitAndPush({ repoDir, branch: fixBranch, message: 'fix: ProofLoop repair (' + runId + ')' });
    const body = [
      '## Cause racine', result.rootCause || '(non fournie)', '',
      '## Evidence', '- Attempts: ' + result.attempts + '/3', '- Docker build and tests: passed in isolated sandbox', '- Security Gate: passed', '',
      'Logs:', String(result.lastLogs || '').split('\n').slice(-15).join('\n'), '',
      '> Generated by ProofLoop. A human must make the merge decision.',
    ].map(mask).join('\n');
    const pull = await gh.openPr({ repoDir, base: branch, branch: fixBranch, title: 'ProofLoop : correctif (' + scenario + ')', body });
    prUrl = pull.url;
    status = 'success';
    const persistedAt = Date.now();
    saveRun({ runId, scenario, source, status, attempts,
      startedAt: new Date(started).toISOString(), endedAt: new Date(persistedAt).toISOString(),
      durationSec: Math.round((persistedAt - started) / 100) / 10, prUrl, events });
    emit({ step: 'pr_opened', attempt: result.attempts, status: 'success', prUrl, diff: result.diff, explanation: result.rootCause, message: 'Pull request opened and waiting for human review' });
  } catch (error) {
    emit({ step: 'failed', status: 'error', message: 'Erreur interne : ' + mask(error.message || error) });
  } finally {
    try { await gh.cleanup(runId, repoDir); }
    catch (error) { emit({ step: 'failed', status: 'error', message: 'Nettoyage incomplet : ' + mask(error.message || error) }); status = 'failed'; }
    const ended = Date.now();
    saveRun({ runId, scenario, source, status, attempts, startedAt: new Date(started).toISOString(), endedAt: new Date(ended).toISOString(), durationSec: Math.round((ended - started) / 100) / 10, prUrl, events });
    busy = false;
  }
}

app.get('/api/health', (_req, res) => res.json({ ok: true, busy }));
app.get('/api/runs', requireToken, (_req, res) => {
  try { return res.json(JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8'))); }
  catch { return res.json([]); }
});
app.post('/api/trigger', requireToken, limitTrigger, (req, res) => {
  const scenario = req.body && req.body.scenario;
  if (!SCENARIOS.includes(scenario)) return res.status(400).json({ error: 'unknown scenario' });
  if (busy) return res.status(409).json({ error: 'busy' });
  busy = true;
  const runId = newRunId();
  pipeline({ runId, scenario, branch: 'demo/' + scenario, source: 'trigger' }).catch((error) => { busy = false; console.error(mask(error)); });
  return res.status(202).json({ runId });
});
app.post('/api/pr/approve', requireToken, limitPrActions, async (req, res) => {
  try { await gh.approvePr(req.body && req.body.prUrl); return res.json({ merged: true }); }
  catch (error) { return res.status(400).json({ error: mask(error.message) }); }
});
app.post('/api/pr/reject', requireToken, limitPrActions, async (req, res) => {
  try { await gh.rejectPr(req.body && req.body.prUrl); return res.json({ closed: true }); }
  catch (error) { return res.status(400).json({ error: mask(error.message) }); }
});
app.post('/webhook/github', limitWebhook, (req, res) => {
  if (process.env.WEBHOOK_ENABLED !== 'true') return res.status(202).json({ ignored: 'disabled' });
  const secret = process.env.WEBHOOK_SECRET || '';
  if (Buffer.byteLength(secret) < 32) return res.status(503).json({ error: 'webhook not configured' });
  const signature = req.get('x-hub-signature-256') || '';
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody || '').digest('hex');
  const valid = signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  if (!valid) return res.status(401).end();
  const workflow = req.body && req.body.workflow_run;
  if (req.get('x-github-event') !== 'workflow_run' || req.body?.action !== 'completed' || workflow?.conclusion !== 'failure') return res.status(202).json({ ignored: 'not a failed workflow_run' });
  const branch = String(workflow.head_branch || '');
  if (branch.startsWith('fix/proofloop-')) return res.status(202).json({ ignored: 'anti-loop' });
  if (!/^demo\/(bug-app|bug-docker|bug-security)$/.test(branch)) return res.status(202).json({ ignored: 'branch not managed' });
  if (busy) return res.status(409).json({ error: 'busy' });
  const deliveryId = req.get('x-github-delivery') || '';
  if (!/^[A-Za-z0-9-]{1,128}$/.test(deliveryId)) return res.status(400).json({ error: 'missing or invalid delivery id' });
  try {
    if (readWebhookDeliveries().some((item) => item && item.id === deliveryId)) return res.status(202).json({ ignored: 'duplicate delivery' });
    rememberWebhookDelivery(deliveryId);
  }
  catch (error) { return res.status(503).json({ error: 'could not record webhook delivery' }); }
  busy = true;
  const runId = newRunId();
  pipeline({ runId, scenario: branch.slice('demo/'.length), branch, source: 'webhook' }).catch((error) => { busy = false; console.error(mask(error)); });
  return res.status(202).json({ runId });
});

if (require.main === module) {
  const port = Number(process.env.PORT || 4000);
  const host = process.env.HOST || '127.0.0.1';
  if (Buffer.byteLength(process.env.DEMO_TOKEN || '') < 32) {
    throw new Error('DEMO_TOKEN must contain at least 32 random bytes.');
  }
  if (process.env.WEBHOOK_ENABLED === 'true' && Buffer.byteLength(process.env.WEBHOOK_SECRET || '') < 32) {
    throw new Error('WEBHOOK_SECRET must contain at least 32 random bytes when webhooks are enabled.');
  }
  server.listen(port, host, () => console.log(`ProofLoop backend listening on ${host}:${port}`));
}
module.exports = { app, server };
