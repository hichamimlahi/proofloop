# Membre 5 — Frontend Dashboard & Pitch

**Tu possèdes :** `frontend/` (React + Socket.IO + Mode Replay) · les 5 slides · la vidéo de secours · le chronométrage du pitch.
**Lis d'abord :** `00_CONTRATS_COMMUNS.md` (surtout §6 événement WebSocket, §7 endpoints, §8 `runs.json`).

## 1. Mission en une phrase

Un dashboard lisible depuis le fond de la salle qui montre en direct la boucle (timeline, essais, logs, diff, PR) et laisse l'humain approuver ou rejeter, avec un Mode Replay qui sauve la démo si le réseau tombe.

## 2. Livrables

| # | Livrable | Échéance |
|---|---|---|
| 1 | Dashboard sur **données simulées** (mock) | T+3 h |
| 2 | Dashboard branché au vrai backend (`run:event`, `/api/trigger`) | T+6 h |
| 3 | Boutons Approuver / Rejeter fonctionnels | T+7 h |
| 4 | **Mode Replay** (rejeu d'un run de `/api/runs`) | T+9 h |
| 5 | 5 slides + vidéo de secours | T+12 h |
| 6 | 3 répétitions chronométrées du pitch (3 min) | T+14 h |

## 3. Démarrer (10 min)

```bash
cd proofloop
npm create vite@latest frontend -- --template react
cd frontend && npm i && npm i socket.io-client
```

`frontend/.env` :
```bash
VITE_API_URL=http://localhost:4000
# Do not expose DEMO_TOKEN in Vite; collect it from the user at runtime.
```

Provide a token entry in the dashboard and call `setDemoToken(value)` before loading history, opening the socket, or enabling actions. Keep the value in React/session memory only; do not write it to local storage or include it in logs.

Structure :
```text
frontend/src/
├── main.jsx            (généré)
├── App.jsx
├── api.js
├── useRunEvents.js
├── mock.js
├── index.css
└── components/
    ├── Timeline.jsx
    ├── LogsDiff.jsx
    └── ActionBar.jsx
```

## 4. Le code

### `src/api.js`

```js
export const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';
let TOKEN = ''; // Set from runtime input; never compile into the bundle.
export const setDemoToken = (value) => { TOKEN = value; };
export const getDemoToken = () => TOKEN;

const post = (path, body) => fetch(API + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Demo-Token': TOKEN },
  body: JSON.stringify(body),
});

export const trigger = (scenario) => post('/api/trigger', { scenario });
export const approve = (prUrl) => post('/api/pr/approve', { prUrl });
export const reject = (prUrl) => post('/api/pr/reject', { prUrl });
export const getRuns = () => fetch(API + '/api/runs', { headers: { 'X-Demo-Token': TOKEN } }).then((r) => r.json());
```

### `src/useRunEvents.js` (WebSocket + replay dans un seul hook)

```js
import { useEffect, useReducer, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';
import { API, getDemoToken } from './api';

function reducer(state, ev) {
  if (ev.type === 'clear') return { runId: null, events: [] };
  if (state.runId !== ev.runId) return { runId: ev.runId, events: [ev] };   // nouveau run : on repart de zéro
  return { ...state, events: [...state.events, ev] };
}

export function useRunEvents({ live = true, token = getDemoToken() } = {}) {
  const [state, dispatch] = useReducer(reducer, { runId: null, events: [] });
  const timers = useRef([]);
  const stopReplay = useCallback(() => { timers.current.forEach(clearTimeout); timers.current = []; }, []);

  useEffect(() => {
    if (!live) return undefined;
    const socket = io(API, { auth: { token } });
    socket.on('run:event', (ev) => dispatch(ev));
    return () => socket.disconnect();
  }, [live, token]);

  // Rejoue un run enregistré (tableau d'événements de runs.json) avec des délais plausibles
  const replay = useCallback((events, speed = 1) => {
    stopReplay(); dispatch({ type: 'clear' });
    let t = 0;
    events.forEach((ev, i) => {
      const gap = i === 0 ? 0 : Math.min(2000, Math.max(400, new Date(ev.timestamp) - new Date(events[i - 1].timestamp)));
      t += gap / speed;
      timers.current.push(setTimeout(() => dispatch(ev), t));
    });
  }, [stopReplay]);

  useEffect(() => stopReplay, [stopReplay]);
  return { ...state, replay, stopReplay, clear: () => dispatch({ type: 'clear' }) };
}
```

### `src/mock.js` (pour travailler **sans backend** dès maintenant)

```js
const base = { runId: 'mock-1', maxAttempts: 3, logs: '', diff: '', prUrl: '' };
const t = (s) => new Date(Date.UTC(2026, 11, 12, 14, 30, s)).toISOString();
const diff = '--- a/src/app.js\n+++ b/src/app.js\n@@\n-  return total - pct;\n+  return total - total * (pct / 100);';

export const MOCK_RUN = [
  { ...base, step: 'detected', attempt: 0, status: 'running', message: 'Panne détectée sur demo/bug-app', timestamp: t(0) },
  { ...base, step: 'diagnosing', attempt: 1, status: 'running', message: 'Codex analyse la panne…', logs: 'FAIL tests/app.test.js\n  applyDiscount : 20 % sur 50 donne 40', timestamp: t(3) },
  { ...base, step: 'patching', attempt: 1, status: 'running', message: 'Codex applique un correctif…', timestamp: t(8) },
  { ...base, step: 'testing', attempt: 1, status: 'running', message: 'Build + tests dans la sandbox Docker…', diff, timestamp: t(25) },
  { ...base, step: 'testing', attempt: 1, status: 'success', message: 'Build + tests OK', logs: '✔ 4 tests passés', diff, timestamp: t(38) },
  { ...base, step: 'security_check', attempt: 1, status: 'success', message: 'Security Gate OK', diff, timestamp: t(41) },
  { ...base, step: 'pr_opened', attempt: 1, status: 'success', message: 'PR ouverte, en attente de validation humaine', diff,
    prUrl: 'https://github.com/hichamimlahi/proofloop-victim-demo/pull/1', timestamp: t(46) },
];
```

### `src/components/Timeline.jsx`

```jsx
const STEPS = [
  ['detected', 'Détection'], ['diagnosing', 'Diagnostic Codex'], ['patching', 'Correctif'],
  ['testing', 'Sandbox Docker'], ['security_check', 'Security Gate'], ['pr_opened', 'PR ouverte'],
];

export default function Timeline({ events }) {
  const last = {};
  events.forEach((e) => { last[e.step] = e; });          // dernier état connu de chaque étape
  const failed = events.find((e) => e.step === 'failed');
  return (
    <ol className="timeline">
      {STEPS.map(([key, label]) => {
        const e = last[key];
        const state = !e ? 'pending' : e.status;           // pending | running | success | error
        return (
          <li key={key} className={`step ${state}`}>
            <span className="dot">{state === 'success' ? '✓' : state === 'error' ? '✕' : state === 'running' ? '…' : ''}</span>
            <div><strong>{label}</strong><small>{e ? e.message : ''}</small></div>
          </li>
        );
      })}
      {failed && <li className="step error"><span className="dot">!</span><div><strong>Escalade humaine</strong><small>{failed.message}</small></div></li>}
    </ol>
  );
}
```

### `src/components/LogsDiff.jsx`

```jsx
import { useState } from 'react';

export default function LogsDiff({ events }) {
  const [tab, setTab] = useState('logs');
  const logs = [...events].reverse().find((e) => e.logs)?.logs || '';
  const diff = [...events].reverse().find((e) => e.diff)?.diff || '';
  return (
    <section className="panel">
      <div className="tabs">
        <button className={tab === 'logs' ? 'on' : ''} onClick={() => setTab('logs')}>Logs</button>
        <button className={tab === 'diff' ? 'on' : ''} onClick={() => setTab('diff')}>Diff</button>
      </div>
      <pre className="code">
        {tab === 'logs' ? (logs || 'En attente…') : (diff || 'Pas encore de correctif.').split('\n').map((l, i) => (
          <span key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''}>{l + '\n'}</span>
        ))}
      </pre>
    </section>
  );
}
```

### `src/components/ActionBar.jsx`

```jsx
import { useState } from 'react';
import { trigger, approve, reject } from '../api';

const SCENARIOS = [['bug-app', 'Panne applicative'], ['bug-docker', 'Panne Docker'], ['bug-security', 'Garde-fou sécurité']];

export default function ActionBar({ prUrl, running, onMessage }) {
  const [decided, setDecided] = useState(null);

  async function launch(s) {
    setDecided(null);
    const r = await trigger(s);
    if (r.status === 409) onMessage('Un run est déjà en cours.');
    else if (r.status === 401) onMessage('Token invalide ou expiré.');
    else onMessage('');
  }
  async function decide(fn, label) { const r = await fn(prUrl); setDecided(r.ok ? label : 'Erreur'); }

  return (
    <div className="actions">
      <div className="row">
        {SCENARIOS.map(([k, label]) => (
          <button key={k} className="btn" disabled={running} onClick={() => launch(k)}>▶ {label}</button>
        ))}
      </div>
      {prUrl && !decided && (
        <div className="row decision">
          <a href={prUrl} target="_blank" rel="noreferrer">Voir la PR sur GitHub ↗</a>
          <button className="btn ok" onClick={() => decide(approve, 'PR fusionnée ✓')}>Approuver</button>
          <button className="btn ko" onClick={() => decide(reject, 'PR rejetée')}>Rejeter</button>
        </div>
      )}
      {decided && <p className="verdict">{decided}</p>}
    </div>
  );
}
```

### `src/App.jsx`

```jsx
import { useEffect, useState } from 'react';
import { useRunEvents } from './useRunEvents';
import { getRuns } from './api';
import { MOCK_RUN } from './mock';
import Timeline from './components/Timeline';
import LogsDiff from './components/LogsDiff';
import ActionBar from './components/ActionBar';

export default function App() {
  const { runId, events, replay, clear } = useRunEvents({ live: true });
  const [msg, setMsg] = useState('');
  const [mode, setMode] = useState('live');            // live | replay
  const [saved, setSaved] = useState([]);

  useEffect(() => { getRuns().then(setSaved).catch(() => setSaved([])); }, [events.length]);

  const lastEv = events[events.length - 1];
  const running = events.length > 0 && !['pr_opened', 'failed'].includes(lastEv?.step) && lastEv?.status !== 'error';
  const attempt = Math.max(0, ...events.map((e) => e.attempt || 0));
  const prUrl = events.find((e) => e.prUrl)?.prUrl;

  return (
    <main>
      <header>
        <h1>ProofLoop <small>Break the failure loop. No proof, no PR.</small></h1>
        <div className="modes">
          <button className={mode === 'live' ? 'on' : ''} onClick={() => { setMode('live'); clear(); }}>● Live</button>
          <button className={mode === 'replay' ? 'on' : ''} onClick={() => { setMode('replay'); clear(); }}>⟲ Replay hors ligne</button>
        </div>
      </header>

      {mode === 'live' && <ActionBar prUrl={prUrl} running={running} onMessage={setMsg} />}
      {mode === 'replay' && (
        <div className="row">
          <button className="btn" onClick={() => replay(MOCK_RUN)}>▶ Rejouer l’exemple intégré</button>
          {saved.filter((r) => r.events?.length).slice(-3).map((r) => (
            <button key={r.runId} className="btn" onClick={() => replay(r.events)}>▶ {r.scenario} ({r.status})</button>
          ))}
        </div>
      )}
      {msg && <p className="warn">{msg}</p>}

      <div className="counter">Essai <b>{attempt}</b> / 3 {runId && <small>· {runId}</small>}</div>
      <div className="grid">
        <Timeline events={events} />
        <LogsDiff events={events} />
      </div>
    </main>
  );
}
```

> **Mode Replay hors ligne réel** : `getRuns()` échoue si le backend est coupé. D'où `MOCK_RUN` embarqué dans le code : le bouton « Rejouer l'exemple intégré » marche **sans aucun réseau**. Dès que tu as un vrai run réussi, **remplace `MOCK_RUN`** par ses `events` (copie-les depuis `backend/data/runs.json`) : le replay sera alors 100 % fidèle.

### `src/index.css` (lisible depuis le fond de la salle)

```css
:root { --bg:#0f1420; --card:#171e2e; --txt:#f2f5fa; --mut:#8b95ab; --ok:#2ecc71; --ko:#ff5c5c; --run:#f5a623; --acc:#e85d04; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--txt); font:20px/1.4 system-ui, sans-serif; }
main { max-width:1400px; margin:0 auto; padding:24px; }
header { display:flex; justify-content:space-between; align-items:center; }
h1 { margin:0; font-size:34px; } h1 small { font-size:16px; color:var(--mut); font-weight:400; margin-left:12px; }
.modes button, .tabs button { background:none; color:var(--mut); border:1px solid #2b3550; padding:8px 16px; font-size:16px; cursor:pointer; border-radius:8px; }
.modes .on, .tabs .on { color:var(--txt); border-color:var(--acc); }
.row { display:flex; gap:12px; flex-wrap:wrap; align-items:center; margin:16px 0; }
.btn { background:var(--card); color:var(--txt); border:2px solid #2b3550; padding:14px 22px; font-size:20px; border-radius:10px; cursor:pointer; }
.btn:hover:not(:disabled) { border-color:var(--acc); } .btn:disabled { opacity:.4; cursor:not-allowed; }
.btn.ok { border-color:var(--ok); color:var(--ok); } .btn.ko { border-color:var(--ko); color:var(--ko); }
.decision a { color:var(--acc); margin-right:auto; }
.warn { color:var(--run); } .verdict { font-size:28px; font-weight:700; }
.counter { font-size:26px; margin:8px 0 16px; }
.grid { display:grid; grid-template-columns: 1fr 1.2fr; gap:24px; }
.timeline { list-style:none; margin:0; padding:20px; background:var(--card); border-radius:14px; }
.step { display:flex; gap:16px; padding:12px 0; opacity:.45; } .step small { display:block; color:var(--mut); font-size:15px; }
.step.running, .step.success, .step.error { opacity:1; }
.dot { width:40px; height:40px; border-radius:50%; border:3px solid #2b3550; display:grid; place-items:center; font-weight:700; flex:none; }
.step.success .dot { background:var(--ok); border-color:var(--ok); color:#06210f; }
.step.error .dot { background:var(--ko); border-color:var(--ko); color:#2a0505; }
.step.running .dot { border-color:var(--run); color:var(--run); animation:pulse 1s infinite; }
@keyframes pulse { 50% { opacity:.4; } }
.panel { background:var(--card); border-radius:14px; padding:16px; min-width:0; }
.tabs { display:flex; gap:8px; margin-bottom:12px; }
.code { margin:0; height:420px; overflow:auto; background:#0b0f19; border-radius:10px; padding:14px; font:15px/1.5 ui-monospace, Menlo, monospace; white-space:pre-wrap; }
.add { color:var(--ok); } .del { color:var(--ko); }
```

### Mettre côté backend (message à M2)
- CORS : `FRONTEND_ORIGIN=http://localhost:5173` (déjà dans le contrat).
- Si tu changes de port Vite, préviens M2.

## 5. Lancer et tester

```bash
cd frontend && npm run dev      # http://localhost:5173
```

Checklist de test :
- [ ] Onglet Replay → « Rejouer l'exemple intégré » : la timeline avance étape par étape **sans backend**
- [ ] Backend lancé → clic sur « Panne applicative » : événements en direct
- [ ] Deuxième clic pendant un run → message « Un run est déjà en cours »
- [ ] PR ouverte → boutons Approuver / Rejeter apparaissent, le clic fusionne ou ferme réellement
- [ ] Run `bug-security` : on voit une étape en rouge (gate), puis un 2e essai (compteur à 2) puis le vert
- [ ] Couper le Wi-Fi → le Mode Replay marche toujours
- [ ] Lisibilité : lance la page sur un écran, recule de 4 m : tout est lisible ?
- [ ] Zoom navigateur à 125 % pour le projecteur (Ctrl +)

## 6. Les 5 slides (3 minutes au total)

| # | Slide | Contenu | Temps |
|---|---|---|---|
| 1 | **Le problème** | Une panne CI/CD = des heures perdues ; les assistants IA proposent mais ne prouvent rien. Un chiffre (ton temps humain de référence). | 0:00–0:30 |
| 2 | **ProofLoop** | Schéma de la boucle (Codex → Sandbox → Gate → PR → Humain), tagline « No proof, no PR ». Puis **bascule sur la démo live**. | 0:30–0:40 |
| — | **Démo live** (90 s) | Voir script ci-dessous | 0:40–2:00 |
| 3 | **Garde-fous** | `AGENTS.md`, sandbox sans réseau, 4 contrôles du gate, codes de sortie, humain décideur | 2:00–2:30 |
| 4 | **Résultats mesurés** | Le tableau de M4 (MTTR, succès, essais, coût) vs humain | 2:30–2:45 |
| 5 | **Limites & suite** | Honnête : dépôt simple, gate = première barrière ; suite : SAST complet, multi-dépôts | 2:45–3:00 |

### Script de la démo (90 secondes)

1. « Voici une panne : 2 tests cassés. » → clic **Panne applicative** (5 s)
2. Pendant que ça tourne, commenter la timeline : « Codex diagnostique… il propose un correctif… » (30 s)
3. « Le correctif n'est pas cru sur parole : il est exécuté dans un conteneur isolé sans réseau. » (15 s)
4. « Le gate vérifie qu'aucun test n'a été touché et qu'aucun secret n'est ajouté. » (10 s)
5. « PR ouverte, avec cause racine et preuve. » → ouvrir la PR (10 s)
6. « La décision reste humaine » → clic **Approuver** (10 s)
7. Il reste 10 s de marge. **Si le live échoue à n'importe quel moment : basculer sur Replay sans s'excuser** (« voici un run enregistré »).

Ne montre le scénario 3 en live **que** s'il a réussi 5 fois de suite en répétition ; sinon montre-le en Replay.

## 7. Vidéo de secours

- À T+12 h, une fois le flux stable : enregistre un run complet (OBS ou l'enregistreur d'écran du système), 60–90 s, avec le dashboard plein écran.
- Exporte en `.mp4`, **copie-le sur le téléphone et sur une clé USB** (accessible hors ligne).
- Enregistre aussi le Replay, au cas où.

## 8. Pièges fréquents

- **Page blanche** : erreur CORS ou mauvais `VITE_API_URL` (ouvre la console du navigateur).
- **Le token n'est pas pris en compte** : Vite ne relit `.env` qu'au redémarrage (`npm run dev`).
- **Événements dupliqués** après un rechargement à chaud → le hook déconnecte la socket dans le cleanup, ne le retire pas.
- **Timeline qui « saute »** : c'est normal en cas de retry (l'étape repasse en `running`) ; le compteur d'essais l'explique.
- **Replay trop lent** : le délai entre événements est borné à 2 s ; baisse `speed` si besoin.
- **Écran en 4:3 ou 16:9 au projecteur** : teste dès que possible sur le vrai matériel.

## 9. Ton planning (15 h)

| Heure | Tâche |
|---|---|
| T+0 → 1 h 30 | Vite + React, `mock.js`, `Timeline` visible avec le faux run |
| T+1 h 30 → 3 h | `LogsDiff`, `ActionBar`, CSS lisible ; **jalon T+3 h : démo sur données simulées** |
| T+3 → 6 h | Branchement au vrai backend avec M2 ; plan des slides |
| T+6 → 9 h | Approuver/Rejeter, Replay depuis `/api/runs`, gestion des erreurs (409, 401) |
| T+9 → 11 h | Remplacer `MOCK_RUN` par un vrai run ; peaufiner l'UI ; slides 1–5 en brouillon |
| T+11 → 12 h | **Freeze** ; vidéo de secours |
| T+12 → 15 h | Slides finales (avec les chiffres de M4), 3 répétitions chronométrées, export PDF |

## 10. Definition of Done

Dashboard lisible du fond de la salle ; fonctionne sur données simulées (T+3 h) puis sur le vrai backend (T+6 h) ; Approuver/Rejeter agissent réellement sur GitHub ; **Mode Replay opérationnel sans réseau** ; vidéo de secours sur 2 supports ; pitch tenu en 3 min ± 10 s sur 3 répétitions.
