# ProofLoop backend (M2)

## Local setup

Use Node.js 22 or newer. From this directory:

1. Install dependencies with npm install.
2. Copy .env.example to .env.
3. Set a private DEMO_TOKEN of at least 12 characters.
4. Set VICTIM_REPO to the victim repository slug (owner/repo).
5. Run npm start.

The health endpoint is GET http://localhost:4000/api/health; run history is GET /api/runs. The browser dashboard must use the same API URL and DEMO_TOKEN.

## GitHub setup

The GitHub token should be fine-grained and limited to the victim repository, with Contents and Pull requests read/write permissions and Actions read permission. Authenticate the GitHub CLI and configure Git credential management before running repairs. Never paste tokens into source files or commit .env.

The API exposes trigger, pull request decision, run history, health, and signed workflow webhook routes. The webhook is disabled unless WEBHOOK_ENABLED=true and a strong WEBHOOK_SECRET are configured.

## M3 sandbox and security gates

These scripts run in Linux or WSL2 and require Docker, Git, GNU coreutils, and a target repository with a Dockerfile:

- Run `./sandbox_runner.sh <repoDir> [runId]`. It builds the image, then runs `TEST_CMD` (default `npm test`) with networking disabled, 512 MB memory, one CPU, and a 60-second limit. Set `DOCKERFILE` to override the Dockerfile path. Exit codes: 0 passed, 10 build/configuration failure, 11 Docker/network unavailable, 20 tests failed, 30 timed out.
- Run `./security_gate.sh <repoDir>` after the repair. It checks added content for common hard-coded secrets, requires a non-root Dockerfile USER, and blocks changes to test and GitHub workflow files. It exits 40 when it finds a violation.

The sandbox build can access the network to fetch dependencies; the test container cannot. These gates are safeguards for the demo flow and do not replace human review of the proposed patch.

## Current integration status

agent_loop.js is a temporary M2 bootstrap stub. It keeps the backend loadable until M1 supplies the real precheck and runLoop; it does not repair repositories. M3 provides sandbox_runner.sh and security_gate.sh for Linux/WSL2. Make them executable with chmod +x sandbox_runner.sh security_gate.sh before use. A successful real trigger still requires M1's repair loop and M4's victim repository with the expected demo branches.
