# ProofLoop backend (M2)

## Local setup

Use Node.js 22 or newer. From this directory:

1. Install dependencies with npm install.
2. Copy .env.example to .env.
3. Generate independent 32-byte random values for DEMO_TOKEN and WEBHOOK_SECRET; use the examples in .env.example.
4. Set VICTIM_REPO to the victim repository slug (owner/repo).
5. Authenticate the Codex CLI with the API key: set `CODEX_HOME` to `backend/.codex-home`, then run `codex login --with-api-key` with `OPENAI_API_KEY` on stdin. ProofLoop uses this isolated Codex home so it does not reuse a developer's personal ChatGPT login. This directory is gitignored and must not be committed.
6. Run npm start.

The health endpoint is GET http://localhost:4000/api/health; run history is GET /api/runs. The browser dashboard must request DEMO_TOKEN at runtime, keep it in memory, and send it only in authenticated API and Socket.IO requests. Never place it in a VITE_* build variable.

## GitHub setup

The GitHub token should be fine-grained and limited to the victim repository, with Contents and Pull requests read/write permissions and Actions read permission. Authenticate the GitHub CLI and configure Git credential management before running repairs. Never paste tokens into source files or commit .env.

The API exposes trigger, pull request decision, run history, health, and signed workflow webhook routes. The webhook is disabled unless WEBHOOK_ENABLED=true and a 32-byte random WEBHOOK_SECRET is configured. Bind to 127.0.0.1 by default; use TLS and a private network or authenticated reverse proxy before enabling remote access.

The Codex subprocess does not receive GitHub, webhook, or dashboard tokens. It does receive `OPENAI_API_KEY` because Codex needs it for model requests; use a dedicated key with appropriate spending controls and run repairs only against repositories and branches you trust.

## M3 sandbox and security gates

These scripts run in Linux or WSL2 and require Docker, Git, GNU coreutils, and a target repository with a Dockerfile:

- Run `./sandbox_runner.sh <repoDir> [runId]`. It builds the image, then runs `TEST_CMD` (default `npm test`) with networking disabled, 512 MB memory, one CPU, and a 60-second limit. Set `DOCKERFILE` to override the Dockerfile path. Exit codes: 0 passed, 10 build/configuration failure, 11 Docker/network unavailable, 20 tests failed, 30 timed out.
- Run `./security_gate.sh <repoDir>` after the repair. It checks added content for common hard-coded secrets, requires a non-root Dockerfile USER, and blocks changes to test and GitHub workflow files. It exits 40 when it finds a violation.

The sandbox build can access the network to fetch dependencies; the test container cannot. These gates are safeguards for the demo flow and do not replace human review of the proposed patch.

## Integrated modules and platform notes

The backend uses M1's Codex repair loop, M2's GitHub and API integration, and M3's Docker sandbox and security gate. M4 supplies the victim repository, demo branches, reset script, and measurement tools. The frontend dashboard and replay mode are tracked separately in the M5 assignment.

Run the shell scripts in Linux or WSL2. On first checkout, make them executable with `chmod +x sandbox_runner.sh security_gate.sh`. A real repair run also needs the configured API key, GitHub CLI authentication, Docker, and the victim repository branches listed in the common contracts.
