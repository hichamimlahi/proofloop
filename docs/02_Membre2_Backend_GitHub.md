# Membre 2 — Backend, Webhooks & GitHub PR

**Tu possèdes :** `backend/server.js` · `backend/github_pr.js` · `backend/mask.js` · `backend/data/runs.json` · la config ngrok/webhook.
**Lis d'abord :** `00_CONTRATS_COMMUNS.md` (surtout §5, §6, §7, §8).

## 1. Mission en une phrase

Exposer l'API et le WebSocket, orchestrer un run de bout en bout (cloner → précheck → boucle → PR), sécuriser les entrées, nettoyer, et mémoriser chaque run.

## 2. Livrables

| # | Livrable | Définition de « terminé » |
|---|---|---|
| 1 | `mask.js` | Aucun secret ne sort dans les logs, prompts ou WebSocket |
| 2 | `github_pr.js` | Clone, branche, commit, push, PR, merge, close fonctionnent sur le dépôt victime |
| 3 | `server.js` | Les 6 endpoints du contrat marchent (testés avec `curl`) |
| 4 | Persistance `runs.json` | Chaque run (même échoué) est enregistré avec ses événements |
| 5 | ngrok + webhook | Un échec CI sur `demo/*` déclenche un run (bonus, voir §8) |

## 3. Étape par étape

### Étape 1 — Initialiser (20 min)

```bash
cd proofloop/backend
npm init -y
npm i express socket.io cors dotenv
mkdir -p data && echo "[]" > data/runs.json
```

Crée `backend/.env` à partir du `.env.example` du fichier de contrats. Ajoute `.env` au `.gitignore`.

**Token GitHub (Fine-Grained PAT)** : GitHub → Settings → Developer settings → Fine-grained tokens.
- Repository access : **uniquement** `proofloop-victim-demo`.
- Permissions : Contents (Read & write), Pull requests (Read & write), Actions (Read), Metadata (Read).

```bash
echo "$GH_TOKEN" | gh auth login --with-token
gh auth setup-git        # permet à git clone / push d'utiliser ce token
gh auth status
```

### Étape 2 — `backend/mask.js` (15 min, à pousser en premier : M1 en a besoin)

```js
'use strict';
const PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/g,          // clés OpenAI
  /github_pat_[A-Za-z0-9_]{20,}/g,   // PAT fine-grained
  /gh[pousr]_[A-Za-z0-9]{20,}/g,     // autres tokens GitHub
  /AKIA[0-9A-Z]{16}/g,               // clés AWS
];
const SECRET_ENV = ['OPENAI_API_KEY', 'GH_TOKEN', 'WEBHOOK_SECRET', 'DEMO_TOKEN'];

function mask(input = '') {
  let s = String(input);
  for (const k of SECRET_ENV) {
    const v = process.env[k];
    if (v && v.length > 6) s = s.split(v).join('***');
  }
  for (const re of PATTERNS) s = s.replace(re, '***');
  return s;
}
module.exports = { mask };
```

### Étape 3 — `backend/github_pr.js`

On utilise `execFile` (pas `exec`) : pas d'injection via un nom de branche.

```js
'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sh = promisify(execFile);

const REPO = () => process.env.VICTIM_REPO;
const WORK = () => process.env.WORKDIR || os.tmpdir();
const dirOf = (runId) => path.join(WORK(), `proofloop-${runId}`);
const numberOf = (x) => String(x).match(/(\d+)\/?$/)?.[1];

async function cloneRepo(runId, branch) {
  const dir = dirOf(runId);
  await sh('git', ['clone', '--depth', '20', '--branch', branch, `https://github.com/${REPO()}.git`, dir]);
  return dir;
}

async function commitAndPush({ repoDir, branch, message }) {
  const git = (...a) => sh('git', a, { cwd: repoDir });
  await git('checkout', '-b', branch);
  await git('add', '-A');
  await git('-c', 'user.name=ProofLoop Bot', '-c', 'user.email=bot@proofloop.dev', 'commit', '-m', message);
  await git('push', '-u', 'origin', branch);
}

// base = la branche EN PANNE (ex. demo/bug-app), pas main : le diff de la PR ne montre que le correctif.
async function openPr({ repoDir, base, branch, title, body }) {
  const { stdout } = await sh('gh', ['pr', 'create', '-R', REPO(), '--base', base, '--head', branch,
    '--title', title, '--body', body], { cwd: repoDir });
  const url = stdout.trim().split('\n').pop();
  return { url, number: Number(numberOf(url)) };
}

async function approvePr(ref) {
  await sh('gh', ['pr', 'merge', numberOf(ref), '--squash', '-R', REPO()]);
}
async function rejectPr(ref) {
  await sh('gh', ['pr', 'close', numberOf(ref), '-R', REPO()]);
}

async function failedLogs(ghRunId) {
  const { stdout } = await sh('gh', ['run', 'view', String(ghRunId), '--log-failed', '-R', REPO()], { maxBuffer: 10 * 1024 * 1024 });
  return stdout.split('\n').slice(-50).join('\n');
}

// NE PAS faire docker rmi : on perdrait le cache de build.
async function cleanup(runId, repoDir) {
  await sh('docker', ['rm', '-f', `proofloop-ctn-${runId}`]).catch(() => {});
  await fs.rm(repoDir || dirOf(runId), { recursive: true, force: true }).catch(() => {});
}

module.exports = { cloneRepo, commitAndPush, openPr, approvePr, rejectPr, failedLogs, cleanup };
```

Test rapide, **avant** d'écrire le serveur :
```bash
node -e "const g=require('./github_pr'); g.cloneRepo('t1','demo/bug-app').then(d=>console.log('cloné dans',d))"
```

### Étape 4 — `backend/server.js`

```js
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

function tokenMatches(candidate) {
  const expected = Buffer.from(process.env.DEMO_TOKEN || '');
  const provided = Buffer.from(String(candidate || ''));
  return expected.length >= 32 && expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}
const requireToken = (req, res, next) =>
  tokenMatches(req.get('x-demo-token')) ? next() : res.status(401).json({ error: 'unauthorized' });
io.use((socket, next) => tokenMatches(socket.handshake.auth?.token) ? next() : next(new Error('unauthorized')));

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
app.get('/api/runs', requireToken, (_req, res) => {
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
```

### Étape 5 — Tester avec `curl` (dans cet ordre)

```bash
curl localhost:4000/api/health
curl -X POST localhost:4000/api/trigger -H "X-Demo-Token: $DEMO_TOKEN" -H "Content-Type: application/json" -d '{"scenario":"bug-app"}'
curl -X POST localhost:4000/api/trigger -H "Content-Type: application/json" -d '{"scenario":"bug-app"}'   # → 401
# deux triggers rapprochés → le second doit répondre 409
curl localhost:4000/api/runs -H "X-Demo-Token: $DEMO_TOKEN" | head -c 600
curl -X POST localhost:4000/api/pr/approve -H "X-Demo-Token: $DEMO_TOKEN" -H "Content-Type: application/json" -d '{"prUrl":"https://github.com/<owner>/proofloop-victim-demo/pull/1"}'
```

Pour voir les événements sans attendre le frontend, ouvre un 2e terminal :
```bash
node -e "require('socket.io-client')" 2>/dev/null || npm i -D socket.io-client
node -e "const {io}=require('socket.io-client');io('http://localhost:4000',{auth:{token:process.env.DEMO_TOKEN}}).on('run:event',e=>console.log(e.step,e.attempt,e.status,e.message))"
```

### Étape 6 — Donner au Membre 5 un faux flux dès que possible

Dès que `server.js` démarre, **partage l'URL du backend** avec M5, même si `agent_loop` est encore un stub. Il pourra brancher le dashboard plus tôt.

## 4. Sécurité (checklist)

- [ ] Signature `X-Hub-Signature-256` vérifiée avec `timingSafeEqual`
- [ ] `fix/proofloop-*` ignoré, seules les branches `demo/*` sont traitées
- [ ] `X-Demo-Token` exigé sur trigger / approve / reject
- [ ] PAT limité au dépôt victime, jamais affiché
- [ ] `mask()` appliqué à `message`, `logs`, `diff` et aux erreurs HTTP
- [ ] `.env` non commité (`git log -p | grep sk-` ne renvoie rien)

## 5. Webhook réel + ngrok (BONUS : seulement si le trigger marche déjà)

1. `ngrok http 4000` → copie l'URL `https://xxxx.ngrok-free.app`.
2. Dépôt victime → Settings → Webhooks → Add webhook :
   - Payload URL : `https://xxxx.ngrok-free.app/webhook/github`
   - Content type : `application/json`
   - Secret : valeur de `WEBHOOK_SECRET`
   - Événement : **Workflow runs** uniquement.
3. Mets `WEBHOOK_ENABLED=true` et relance le backend.
4. Teste : pousse un commit sur `demo/bug-app` ; ou, dans GitHub, **Recent Deliveries → Redeliver**.
5. Débogage : inspecteur ngrok `http://127.0.0.1:4040` (voir requête, réponse, code HTTP).

L'URL ngrok gratuite **change à chaque redémarrage** : mets à jour le webhook. Si ça te coûte plus de 1 h, abandonne : le bouton Trigger Demo suffit (et c'est le Plan B officiel).

## 6. Pièges fréquents

- **`busy` bloqué à `true`** après une exception → il est remis à `false` dans le `finally` : ne le retire jamais.
- **`git push` demande un mot de passe** → `gh auth setup-git` pas fait.
- **PR créée vers `main`** → regarde `base` : ce doit être la branche en panne.
- **CORS** : si le frontend n'arrive pas à appeler l'API, vérifie `FRONTEND_ORIGIN`.
- **Webhook en boucle après un reset** → mets `WEBHOOK_ENABLED=false` pendant `reset_demo.sh`.
- **Dossiers `/tmp/proofloop-*` qui s'accumulent** → `cleanup` doit s'exécuter même en cas d'erreur.

## 7. Ton planning (15 h)

| Heure | Tâche |
|---|---|
| T+0 → 1 h | Init npm, token GitHub, `mask.js` poussé, `github_pr.js` testé |
| T+1 → 3 h | `server.js` avec `agent_loop` en stub, endpoints testés au `curl` |
| T+3 → 6 h | Branchement du vrai `agent_loop` (M1), première vraie PR, flux visible dans le dashboard (M5) |
| T+6 → 9 h | `runs.json` complet, approve/reject, tests d'erreurs (409, 401, échec Codex) |
| T+9 → 11 h | Webhook + ngrok (bonus), nettoyage, README (section backend) |
| T+11 → 15 h | Freeze : plus de nouvelle route. Dry run, roulement de repos |

## 8. Definition of Done

Un `POST /api/trigger` sur `bug-app` : clone → répare → ouvre une vraie PR visible sur GitHub → `/tmp` nettoyé → run présent dans `runs.json` avec tous ses événements → `approve` fusionne la PR.
