# Membre 3 — Sandbox Docker & DevSecOps

**Tu possèdes :** `backend/sandbox_runner.sh` · `backend/security_gate.sh`.
**Lis d'abord :** `00_CONTRATS_COMMUNS.md` (§3 codes de sortie, §4 contrats des scripts, §9 décisions).

## 1. Mission en une phrase

Deux scripts shell rapides et **fiables** qui prouvent qu'un correctif compile, passe les tests dans un conteneur isolé, et ne viole aucune règle de sécurité. Ils sont le « juge » du projet : ils ne doivent jamais se tromper de code de sortie.

## 2. Livrables

| # | Livrable | Définition de « terminé » |
|---|---|---|
| 1 | `sandbox_runner.sh` | Codes 0/10/11/20/30 corrects ; < 15 s avec cache |
| 2 | `security_gate.sh` | Code 40 sur secret / USER absent / test modifié ; sinon 0 ; < 2 s |
| 3 | Tableau de tests manuels (§5) | Tous les cas passent, résultats consignés |
| 4 | Dockerfile du dépôt victime relu avec M4 | Cache efficace (`package*.json` copié avant le code) |

## 3. `backend/sandbox_runner.sh`

```bash
#!/usr/bin/env bash
# usage : sandbox_runner.sh <repoDir> <runId>
# codes : 0 ok | 10 build code/Dockerfile | 11 réseau/daemon transitoire | 20 tests | 30 timeout
REPO="${1:?repoDir manquant}"
RID="${2:-manual}"
IMG="proofloop-sandbox"                 # tag FIXE : ne jamais supprimer l'image (cache !)
CTN="proofloop-ctn-${RID}"
TEST_CMD="${TEST_CMD:-npm test}"
DOCKERFILE="${DOCKERFILE:-Dockerfile}"

cd "$REPO" || { echo "dossier introuvable : $REPO"; exit 10; }

# 0. Le daemon Docker répond-il ?
if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon indisponible"; exit 11
fi

# 1. BUILD (réseau autorisé : installation des dépendances)
BUILD_LOG="$(mktemp)"
if ! docker build -f "$DOCKERFILE" -t "$IMG" . >"$BUILD_LOG" 2>&1; then
  tail -n 50 "$BUILD_LOG"
  if grep -Eqi 'could not resolve|temporary failure in name resolution|TLS handshake timeout|i/o timeout|connection reset|EAI_AGAIN|ETIMEDOUT|ECONNRESET|toomanyrequests' "$BUILD_LOG"; then
    exit 11
  fi
  exit 10
fi

# 2. TESTS (sans réseau, ressources limitées, timeout 60 s)
TEST_LOG="$(mktemp)"
# shellcheck disable=SC2086
timeout 60 docker run --rm --name "$CTN" --network=none --memory=512m --cpus=1 "$IMG" $TEST_CMD >"$TEST_LOG" 2>&1
RC=$?
docker rm -f "$CTN" >/dev/null 2>&1   # `timeout` tue le client docker, pas le conteneur

tail -n 50 "$TEST_LOG"
if [ "$RC" -eq 124 ]; then echo "[SANDBOX] timeout 60 s"; exit 30; fi
if [ "$RC" -ne 0 ];   then exit 20; fi
exit 0
```

**Points d'attention :**
- Le conteneur de test tourne avec `--network=none` mais le **loopback reste disponible** : un test qui démarre le serveur sur `localhost` fonctionne.
- `timeout` (GNU coreutils) : sous macOS, `brew install coreutils` puis utiliser `gtimeout`. Sous WSL/Linux, déjà présent.
- Pas de `set -e` : on veut maîtriser chaque code de sortie nous-mêmes.
- `chmod +x backend/*.sh` et **committer le bit exécutable** (`git update-index --chmod=+x`).

## 4. `backend/security_gate.sh`

```bash
#!/usr/bin/env bash
# usage : security_gate.sh <repoDir>
# code 0 = OK | 40 = au moins une violation
REPO="${1:?repoDir manquant}"
DOCKERFILE="${DOCKERFILE:-Dockerfile}"
cd "$REPO" || { echo "[GATE] VIOLATION: dossier introuvable"; exit 40; }

VIOLATIONS=0
fail() { echo "[GATE] VIOLATION: $1"; VIOLATIONS=$((VIOLATIONS + 1)); }

# Rend les fichiers non suivis visibles dans `git diff` (intent-to-add)
git add -N . >/dev/null 2>&1

CHANGED="$(git diff --name-only HEAD)"
ADDED="$(git diff HEAD -U0 | grep -E '^\+[^+]' || true)"    # uniquement les lignes ajoutées

# 1. Anti-secrets sur les lignes ajoutées (diff + fichiers non suivis)
if echo "$ADDED" | grep -Eq '(\bsk-[A-Za-z0-9_-]{16,})|(AKIA[0-9A-Z]{16})|(github_pat_[A-Za-z0-9_]{20,})|(PASSWORD[[:space:]]*=)|(SECRET_KEY[[:space:]]*=)'; then
  fail "secret en dur détecté dans les lignes ajoutées"
fi

# 2. Anti-secrets dans le Dockerfile complet (même s'il n'a pas changé)
if [ -f "$DOCKERFILE" ] && grep -Eiq '^(ENV|ARG)[[:space:]]+[A-Za-z_]*(KEY|PASSWORD|SECRET|TOKEN)[A-Za-z_]*=' "$DOCKERFILE"; then
  fail "secret en dur dans $DOCKERFILE (ENV/ARG)"
fi

# 3. Anti-root : le DERNIER USER du Dockerfile doit exister et ne pas être root
if [ -f "$DOCKERFILE" ]; then
  LAST_USER="$(grep -Ei '^USER[[:space:]]+' "$DOCKERFILE" | tail -n 1 | awk '{print $2}')"
  if [ -z "$LAST_USER" ] || [ "$LAST_USER" = "root" ] || [ "$LAST_USER" = "0" ]; then
    fail "$DOCKERFILE : directive USER non-root absente (ou USER root)"
  fi
else
  fail "$DOCKERFILE introuvable"
fi

# 4. Anti-triche : fichiers protégés (tests, CI) modifiés / supprimés / créés
PROTECTED='(^|/)(tests?|__tests__)/|\.(test|spec)\.[cm]?[jt]sx?$|^\.github/workflows/'
if echo "$CHANGED" | grep -Eq "$PROTECTED"; then
  fail "fichier protégé modifié : $(echo "$CHANGED" | grep -E "$PROTECTED" | tr '\n' ' ')"
fi

# 5. Anti-triche : script "test" de package.json modifié
if git diff HEAD -U0 -- package.json | grep -Eq '^[+-].*"test"[[:space:]]*:'; then
  fail "le script npm \"test\" a été modifié"
fi

if [ "$VIOLATIONS" -gt 0 ]; then exit 40; fi
echo "[GATE] OK"
exit 0
```

**Pourquoi `git add -N .` ?** Sans cela, un fichier **nouveau** (non suivi) contenant une clé n'apparaît pas dans `git diff` et passerait le contrôle. Avec l'intent-to-add il apparaît comme ajout.

**Limites à connaître (et à dire au jury)** : c'est une première barrière à base de motifs, pas un scanner complet. Un secret encodé ou un test affaibli par un autre moyen peut passer. Option « renforcement » si, et seulement si, tout le reste est stable : ajouter un appel à `gitleaks detect --no-git --source "$REPO"` (outil standard) à la fin du gate (voir plus bas).

## 5. Tests à passer (à faire **toi-même**, avec le dépôt victime de M4)

Prépare un clone de test : `git clone -b demo/bug-app <url> /tmp/t3 && cd /tmp/t3`.

| # | Manipulation | Commande | Attendu |
|---|---|---|---|
| 1 | Dépôt sain (`main`) | `sandbox_runner.sh /tmp/main x` | code **0** |
| 2 | `demo/bug-app` brut | idem | code **20** |
| 3 | `demo/bug-docker` brut (`COPPY`) | idem | code **10** |
| 4 | Test qui boucle (`while(true){}` ajouté au test local) | idem | code **30** après 60 s |
| 5 | Couper le Wi-Fi puis build à froid (`docker builder prune -af` avant) | idem | code **11** |
| 6 | Quitter Docker Desktop | idem | code **11** |
| 7 | Ajouter `const k = "sk-abcdefghijklmnopqrstuvwxyz1234"` dans `src/app.js` | `security_gate.sh /tmp/t3` | code **40** |
| 8 | Créer un **nouveau** fichier `src/leak.js` contenant une clé | idem | code **40** |
| 9 | Supprimer la ligne `USER node` | idem | code **40** |
| 10 | Modifier un fichier dans `tests/` | idem | code **40** |
| 11 | Changer le script `"test"` de `package.json` | idem | code **40** |
| 12 | Modification légitime de `src/app.js` + `USER node` présent | idem | code **0** |

Chronomètre les cas 1 et 2 **deux fois** (1re fois = build à froid, 2e fois = avec cache). Cible : froid < 45 s, cache < 15 s.

## 6. Performance : tenir 15 s avec cache

1. **Ordre du Dockerfile** (à vérifier avec M4) : `COPY package*.json ./` → `RUN npm ci` → `COPY . .`. Ainsi, modifier `src/` ne réinstalle pas les dépendances.
2. `.dockerignore` : `node_modules`, `.git`, `*.log`.
3. **Pré-chauffer le cache** avant chaque répétition et avant le pitch : lancer une fois `sandbox_runner.sh` sur `main`.
4. Tirer l'image de base à l'avance : `docker pull node:22-alpine` (évite de dépendre du Wi-Fi de la salle).
5. Ne jamais utiliser `docker system prune -a` pendant la démo.

## 7. Option : Gitleaks (30 min max, seulement si tout le reste est vert)

```bash
# à ajouter avant le test final du gate
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks detect --no-git --source "$REPO" --no-banner >/dev/null 2>&1 \
    || fail "gitleaks : secret détecté"
fi
```
Installation : `brew install gitleaks` ou binaire GitHub. À présenter comme « le gate intègre Gitleaks, outil standard », **pas** comme « ProofLoop détecte les malwares ».

## 8. Pièges fréquents

- **Mauvais code de sortie** : le piège classique est `tail` à la fin qui renvoie 0 : on stocke `RC` avant et on sort avec `exit` explicite (déjà fait ci-dessus).
- **`timeout` ne tue pas le conteneur** → `docker rm -f` après (déjà fait).
- **Faux « 11 »** : si un `npm ci` échoue pour une vraie erreur de dépendance mais que le message contient « i/o timeout », Codex n'est pas appelé. Garde la liste de motifs **courte**.
- **`git diff` vide** parce que le clone est en `--depth` sans HEAD valide → toujours exécuter dans le clone fait par `github_pr.js`.
- **Retours à la ligne Windows** (`\r\n`) dans les scripts → `dos2unix backend/*.sh` ou `git config core.autocrlf input`.
- **Les logs doivent être exploitables par Codex** : 50 lignes max, sans barres de progression npm (ajoute `--no-progress` si besoin dans le Dockerfile).

## 9. Ton planning (15 h)

| Heure | Tâche |
|---|---|
| T+0 → 1 h | `sandbox_runner.sh` écrit, testé sur `main` (code 0) |
| T+1 → 3 h | **Jalon T+3 h avec M1** : cas 1, 2, 3 OK ; `security_gate.sh` écrit |
| T+3 → 5 h | Cas 4 à 12, tableau de résultats rempli |
| T+5 → 8 h | Optimisation du temps (cache, pull anticipé), aide à M1 pour le scénario 3 |
| T+8 → 10 h | Gitleaks (option), durcissement des motifs, relecture avec M4 |
| T+10 → 11 h | Dernier passage des 12 tests, **freeze** |
| T+11 → 15 h | Aide au dry run, préparation des réponses jury sur la sécurité |

## 10. Definition of Done

Les 12 tests donnent le bon code ; `sandbox_runner.sh` < 15 s avec cache ; `security_gate.sh` bloque immédiatement (code 40) une clé (y compris dans un nouveau fichier), l'absence de `USER`, une modification de test ; et les logs sont lisibles par Codex.
