# ProofLoop — Contrats communs (à lire par TOUS avant de coder)

> Ce fichier est la source de vérité des interfaces entre les 5 rôles.
> **Règle d'or :** on ne change un contrat qu'après accord de Hicham et prévenir les autres membres sur le chat.
> Objectif : chacun code en parallèle sans attendre les autres.

---

## 0. Pré-requis machine (chaque membre, 20 min max)

```bash
node -v          # >= 22
docker info      # doit répondre (daemon lancé)
gh auth status   # connecté (voir Membre 2 pour le token)
codex --version # OpenAI Codex CLI installé (npm i -g @openai/codex)
git --version
```

- **Windows :** utiliser **WSL2** (les scripts `.sh` y tournent nativement, Docker Desktop avec intégration WSL).
- **Ne jamais committer** `.env`, clés, tokens. `.env` est dans `.gitignore` dès le premier commit.

---

## 1. Dépôts, ports, noms

| Élément | Valeur |
|---|---|
| Dépôt principal | `proofloop` |
| Dépôt victime | `proofloop-victim-demo` |
| Backend | `http://localhost:4000` |
| Frontend (Vite) | `http://localhost:5173` |
| ngrok inspecteur | `http://127.0.0.1:4040` |
| Branches de panne | `demo/bug-app`, `demo/bug-docker`, `demo/bug-security` |
| Branche de réparation | `fix/proofloop-<runId>` |
| Image Docker de la sandbox | `proofloop-sandbox` (tag fixe → le cache Docker est réutilisé) |
| Conteneur de tests | `proofloop-ctn-<runId>` |

---

## 2. Variables d'environnement (`backend/.env.example`)

```bash
OPENAI_API_KEY=sk-...            # clé API (NE JAMAIS commiter)
GH_TOKEN=github_pat_...          # Fine-Grained PAT limité au dépôt victime
VICTIM_REPO=hichamimlahi/proofloop-victim-demo
WEBHOOK_SECRET=<64 hex characters generated cryptographically>
DEMO_TOKEN=<64 hex characters generated cryptographically>
WEBHOOK_ENABLED=false            # true seulement quand ngrok + webhook sont prêts
PORT=4000
HOST=127.0.0.1  # set 0.0.0.0 only for intentional remote access
WORKDIR=/tmp                     # dossier des clones temporaires
FRONTEND_ORIGIN=http://localhost:5173
```

Frontend (`frontend/.env`) :
```bash
VITE_API_URL=http://localhost:4000
# Never put DEMO_TOKEN in VITE_*; ask the user at runtime and keep it in memory only.
```

---

## 3. Codes de sortie (scripts shell)

| Code | Qui le produit | Signification | Réaction de l'orchestrateur |
|---|---|---|---|
| 0 | sandbox / gate | Succès | Étape suivante / ouverture de PR |
| 10 | sandbox | Échec du `docker build` lié au code ou au Dockerfile | Réinjecter les logs dans Codex |
| 11 | sandbox | Échec réseau transitoire (ou daemon Docker indisponible) | **1 relance auto** sans Codex ; si ça échoue encore → escalade, **sans consommer d'essai** |
| 20 | sandbox | Tests unitaires en échec | Réinjecter les logs dans Codex |
| 30 | sandbox | Timeout des tests (60 s) | Réinjecter avec mention du timeout |
| 40 | gate | Violation du Security Gate | Réinjecter la règle violée |
| 99 | agent_loop (interne) | Codex n'a modifié aucun fichier | Réinjecter un message explicite |

Les logs sont écrits sur **stdout** (stderr fusionné), **50 dernières lignes maximum**.

---

## 4. Contrats des scripts shell

```text
backend/sandbox_runner.sh <repoDir> <runId>
  → build (réseau OK) puis tests (--network=none, 512 Mo, 1 CPU, timeout 60 s)
  → exit 0 | 10 | 11 | 20 | 30
  → variable optionnelle : TEST_CMD (défaut : "npm test"), DOCKERFILE (défaut : "Dockerfile")

backend/security_gate.sh <repoDir>
  → analyse le diff vs HEAD + fichiers non suivis + Dockerfile complet
  → exit 0 | 40 ; chaque violation sur une ligne "[GATE] VIOLATION: ..."
```

---

## 5. Contrats des modules JavaScript (CommonJS)

```js
// backend/mask.js                                   (Membre 2)
mask(str) -> string          // remplace clés/tokens par ***

// backend/agent_loop.js                             (Membre 1)
precheck({ repoDir, runId }) -> { initialCode, initialLogs, gateCode, gateLogs }
   // initialCode 0 = rien à réparer. Sinon code 10/20/30/40.
runLoop({ runId, repoDir, emit, initialCode, initialLogs })
   -> { status: 'success'|'failed', attempts, diff, rootCause, lastCode, lastLogs }

// backend/github_pr.js                              (Membre 2)
cloneRepo(runId, branch) -> repoDir
commitAndPush({ repoDir, branch, message })
openPr({ repoDir, base, branch, title, body }) -> { url, number }
approvePr(prUrlOrNumber) ; rejectPr(prUrlOrNumber)
failedLogs(ghRunId) -> string          // gh run view --log-failed
cleanup(runId, repoDir)
```

`emit(partial)` est fourni par `server.js` : il complète l'objet (runId, timestamp, maxAttempts…), masque les secrets et diffuse sur Socket.IO.

---

## 6. Événement WebSocket

- **Nom de l'événement Socket.IO : `run:event`** (un seul canal pour tout). Le client doit s'authentifier avec `io(API, { auth: { token } })`.
- Payload (inchangé par rapport au cahier des charges) :

```json
{
  "runId": "run-m3x9k2",
  "step": "detected | diagnosing | patching | testing | security_check | pr_opened | failed",
  "attempt": 1,
  "maxAttempts": 3,
  "status": "running | success | error",
  "message": "Exécution des tests dans la sandbox Docker...",
  "logs": "FAIL tests/app.test.js ...",
  "diff": "--- a/src/app.js\n+++ b/src/app.js ...",
  "prUrl": "",
  "timestamp": "2026-12-12T14:32:00Z"
}
```

Règles : `logs` et `diff` peuvent être vides (`""`), jamais `null`. Un retry ré-émet les mêmes `step` avec `attempt` incrémenté.

---

## 7. Endpoints REST

| Endpoint | Auth | Requête | Réponse |
|---|---|---|---|
| `GET /api/health` | non | — | `{ ok: true, busy: false }` |
| `POST /api/trigger` | `X-Demo-Token` | `{ "scenario": "bug-app" }` | `202 { runId }` · `409 { error: "busy" }` · `400` scénario inconnu |
| `GET /api/runs` | `X-Demo-Token` | — | tableau de runs (schéma §8) |
| `POST /api/pr/approve` | `X-Demo-Token` | `{ "prUrl": "..." }` | `{ merged: true }` |
| `POST /api/pr/reject` | `X-Demo-Token` | `{ "prUrl": "..." }` | `{ closed: true }` |
| `POST /webhook/github` | signature HMAC | payload GitHub | `202` |

---

## 8. Schéma de `backend/data/runs.json`

```json
[
  {
    "runId": "run-m3x9k2",
    "scenario": "bug-app",
    "source": "trigger",
    "status": "success",
    "attempts": 1,
    "startedAt": "2026-12-12T14:31:00Z",
    "endedAt": "2026-12-12T14:31:52Z",
    "durationSec": 52.3,
    "prUrl": "https://github.com/.../pull/1",
    "events": [ /* tous les événements WebSocket du run, dans l'ordre */ ]
  }
]
```

`status` ∈ `success` (PR ouverte) · `failed` (escalade) · `noop` (aucune panne reproduite).
Ce fichier alimente **le Mode Replay (Membre 5)** et **les métriques (Membre 4)**.

---

## 9. Décisions de conception (à connaître)

1. **La PR vise la branche en panne**, pas `main` (`--base demo/bug-app`). Sinon le diff affiché mélange le bug et le correctif.
2. **Au 1er essai, Codex ne reçoit que les logs de la sandbox** (pas ceux du gate). C'est ce qui rend le scénario 3 reproductible : le gate bloque à l'essai 1, et la règle violée n'est donnée à Codex qu'à l'essai 2.
3. **Les essais s'accumulent** : Codex repart des fichiers déjà modifiés (pas de `git reset` entre deux essais).
4. **Un seul run à la fois** (mutex dans `server.js`).
5. **L'image Docker garde un tag fixe** (`proofloop-sandbox`) : ne jamais faire `docker rmi` après un run, on perdrait le cache et le temps de build exploserait.
6. **Le webhook GitHub ne traite que les branches `demo/*`** et ignore `fix/proofloop-*` (anti-boucle).
7. **Pendant `reset_demo.sh`, mettre `WEBHOOK_ENABLED=false`** : les force-push relancent la CI et déclencheraient des runs fantômes.

---

## 10. Règles de collaboration Git

- Une branche par membre : `feat/m1-agent-loop`, `feat/m2-backend`, `feat/m3-sandbox`, `feat/m4-victim-qa`, `feat/m5-frontend`.
- Petits commits fréquents ; `git pull --rebase origin main` avant chaque push ; merge dans `main` **au minimum toutes les 2 h**.
- Jamais de `push --force` sur `main` du dépôt `proofloop`.
- Un fichier = un propriétaire (voir arborescence). Si tu dois modifier le fichier d'un autre, demande-lui.

## 11. Jalons communs (15 h restantes, T = maintenant)

| Heure | Jalon | Responsables |
|---|---|---|
| T+1 h | Dépôts créés, `.env` configurés, `docker info` / `gh` / `codex` OK chez tous | Tous |
| T+3 h | **Scénario 1 en local** : `agent_loop` + `sandbox_runner` + `security_gate` réparent `demo/bug-app` | M1 + M3 (+ M4 pour le dépôt) |
| T+6 h | **Chaîne complète** : `/api/trigger` → Codex → sandbox → gate → vraie PR → dashboard | M1 + M2 + M5 |
| T+9 h | Scénario 3 reproductible + scénario 2 si le temps le permet | M1 + M3 + M4 |
| T+10 h | **Mesures** : 10 runs + référence humaine | M4 |
| T+11 h | **FEATURE FREEZE** : plus aucune nouvelle fonctionnalité | Hicham |
| T+12 h | Dry run complet, vidéo de secours | Tous |
| T+12 → 15 h | Slides, 3 répétitions chronométrées, sommeil par roulement | M5 + tous |

**Règle de coupe :** une brique en retard de plus de 2 h est simplifiée ou abandonnée. Le scénario 1 fiable passe avant tout.
