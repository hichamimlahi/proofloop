# Rapport QA & Métriques — ProofLoop (Membre 4)

## 1. Dépôt victime (`proofloop-victim-demo`)

Dépôt : https://github.com/hichamimlahi/proofloop-victim-demo

| Branche | Tag baseline | Vérification locale |
|---|---|---|
| `main` | `baseline/main` | `npm test` : **5/5 passent** (`0` échec) |
| `demo/bug-app` | `baseline/demo-bug-app` | `npm test` : **2/5 échouent** (`applyDiscount`) |
| `demo/bug-docker` | `baseline/demo-bug-docker` | `Dockerfile` contient `COPPY . .` (à valider via `docker build` hors sandbox) |
| `demo/bug-security` | `baseline/demo-bug-security` | `npm test` : **1/5 échoue** (`computeTotal`) et `USER node` retiré du `Dockerfile` |

## 2. Définitions & Seuils cibles

- **MTTR** : moyenne de `durationSec` des runs `success` — **cible : ≤ 60 s**
- **Taux de succès** : `runs success / runs lancés` — **cible : ≥ 80 %**
- **Essais moyens** : moyenne de `attempts` des runs `success` — **cible : ≤ 1,5**
- **Coût moyen par run** : `(coût OpenAI après − avant) / nombre de runs`

## 3. Tableau de synthèse (à compléter après intégration M2 + M3)

| Scénario | Humain (min) | ProofLoop (s) | Essais moyens | Succès |
|---|---|---|---|---|
| `bug-app` | *à mesurer* | *à mesurer* | *à mesurer* | `/N` |
| `bug-docker` | *à mesurer* | *à mesurer* | *à mesurer* | `/N` |
| `bug-security` | *à mesurer* | *à mesurer* | *à mesurer* | `/N` |
| **Moyenne** | *à mesurer* | *à mesurer* | *à mesurer* | `/N` |
| **Coût moyen / run** | — | — | — | *à mesurer* |

## 4. Protocole de mesure

1. Désactiver les webhooks (`WEBHOOK_ENABLED=false`), puis exécuter `./scripts/reset_demo.sh`.
2. Pré-chauffer le cache Docker (`backend/sandbox_runner.sh` sur `main`).
3. Relever la consommation OpenAI avant le lot.
4. Lancer `DEMO_TOKEN=... node scripts/measure.js 10`.
5. Relever la consommation OpenAI après le lot et remplir le tableau ci-dessus.
