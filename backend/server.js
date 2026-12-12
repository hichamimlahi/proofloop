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

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.FRONTEND_ORIGIN } });
app.use(cors({ origin: process.env.FRONTEND_ORIGIN }));
// On garde le corps brut : indispensable pour vérifier la signature HMAC du webhook.
app.use(express.json({ limit: '5mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

let busy = false;   // mutex : un seul run à la fois

const requireToken = (req, res, next) =>
  req.get('x-demo-token') === process.env.DEMO_TOKEN ? next() : res.status(401).json({ error: 'unauthorized' });

const newRunId = () => `run-${Date.now().toString(36)}`;

function saveRun(rec) {
  let all = [];
  try { all = JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8')); } catch { /* fichier vide ou absent */ }
  all.push(rec);
  fs.writeFileSync(RUNS_FILE, JSON.stringify(all, null, 2));
}

async function pipeline({ runId, scenario, branch, source }) {
  const t0 = Date.now();
  const trail = [];
  let repoDir;
  let status = 'failed', attempts = 0, prUrl = '';

  const emit = (e) => {
    const ev = { runId, step: 'detected', attempt: 0, maxAttempts: 3, status: 'running',
      message: '', logs: '', diff: '', prUrl: '', timestamp: new Date().toISOString(), ...e };
    for (const k of ['message', 'logs', 'diff']) ev[k] = mask(ev[k] ?? '');
    trail.push(ev);
    io.emit('run:event', ev);
  };

  try {
    emit({ step: 'detected', status: 'running', message: `Panne détectée sur ${branch} (${source})` });
    repoDir = await gh.cloneRepo(runId, branch);

    const pre = await precheck({ repoDir, runId });
    if (pre.initialCode === 0) {
      status = 'noop';
      emit({ step: 'failed', status: 'error', message: 'Aucune panne reproduite : rien à réparer.' });
      return;
    }

    const res = await runLoop({ runId, repoDir, emit, initialCode: pre.initialCode, initialLogs: pre.initialLogs });
    attempts = res.attempts;
    if (res.status !== 'success') return;     // runLoop a déjà émis l'événement « failed »

    const fixBranch = `fix/proofloop-${runId}`;
    await gh.commitAndPush({ repoDir, branch: fixBranch, message: `fix: réparation automatique ProofLoop (${runId})` });
    const body = [
      '## Cause racine', mask(res.rootCause || '(non fournie)'), '',
      '## Preuve', `- Essais : ${res.attempts}/3`, '- Build Docker + tests unitaires : OK (sandbox isolée, sans réseau)',
      '- Security Gate : OK', '', '```', mask(res.lastLogs.split('\n').slice(-15).join('\n')), '```', '',
      '> Généré par ProofLoop. **La décision de fusion reste humaine.**',
    ].join('\n');
    const pr = await gh.openPr({ repoDir, base: branch, branch: fixBranch, title: `ProofLoop : correctif automatique (${scenario || branch})`, body });
    prUrl = pr.url; status = 'success';
    emit({ step: 'pr_opened', attempt: res.attempts, status: 'success', prUrl, diff: res.diff,
      message: 'PR ouverte, en attente de validation humaine' });
  } catch (err) {
    emit({ step: 'failed', status: 'error', message: `Erreur interne : ${err.message}` });
  } finally {
    await gh.cleanup(runId, repoDir);
    const end = Date.now();
    saveRun({ runId, scenario: scenario || branch, source, status, attempts,
      startedAt: new Date(t0).toISOString(), endedAt: new Date(end).toISOString(),
      durationSec: Math.round((end - t0) / 100) / 10, prUrl, events: trail });
    busy = false;
  }
}

// ---------- Endpoints ----------
app.get('/api/health', (_req, res) => res.json({ ok: true, busy }));
app.get('/api/runs', (_req, res) => {
  try { res.json(JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8'))); } catch { res.json([]); }
});

app.post('/api/trigger', requireToken, (req, res) => {
  const { scenario } = req.body || {};
  if (!SCENARIOS.includes(scenario)) return res.status(400).json({ error: 'scénario inconnu' });
  if (busy) return res.status(409).json({ error: 'busy' });
  busy = true;
  const runId = newRunId();
  pipeline({ runId, scenario, branch: `demo/${scenario}`, source: 'trigger' });   // volontairement sans await
  res.status(202).json({ runId });
});

app.post('/api/pr/approve', requireToken, async (req, res) => {
  try { await gh.approvePr(req.body.prUrl); res.json({ merged: true }); }
  catch (e) { res.status(500).json({ error: mask(e.message) }); }
});
app.post('/api/pr/reject', requireToken, async (req, res) => {
  try { await gh.rejectPr(req.body.prUrl); res.json({ closed: true }); }
  catch (e) { res.status(500).json({ error: mask(e.message) }); }
});

app.post('/webhook/github', (req, res) => {
  if (process.env.WEBHOOK_ENABLED !== 'true') return res.status(202).json({ ignored: 'disabled' });
  const sig = req.get('x-hub-signature-256') || '';
  const expected = 'sha256=' + crypto.createHmac('sha256', process.env.WEBHOOK_SECRET).update(req.rawBody || '').digest('hex');
  const ok = sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!ok) return res.status(401).end();

  const wr = req.body?.workflow_run;
  if (req.get('x-github-event') !== 'workflow_run' || req.body.action !== 'completed' || wr?.conclusion !== 'failure')
    return res.status(202).json({ ignored: 'not a failed workflow_run' });
  if (wr.head_branch.startsWith('fix/proofloop-')) return res.status(202).json({ ignored: 'anti-boucle' });
  if (!wr.head_branch.startsWith('demo/')) return res.status(202).json({ ignored: 'branche hors démo' });
  if (busy) return res.status(409).json({ error: 'busy' });

  busy = true;
  const runId = newRunId();
  pipeline({ runId, scenario: wr.head_branch.replace('demo/', ''), branch: wr.head_branch, source: 'webhook' });
  res.status(202).json({ runId });
});

server.listen(process.env.PORT || 4000, () => console.log('ProofLoop backend sur :' + (process.env.PORT || 4000)));
