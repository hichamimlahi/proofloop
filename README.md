# ProofLoop

ProofLoop is a human-reviewed CI repair demo. It collects a failing run, asks Codex to diagnose and patch the issue, verifies the patch in an isolated Docker sandbox and security gate, then opens a GitHub pull request for human review. The React dashboard shows live run events and history; replay mode works without a live backend.

## Requirements

- Node.js 22.12 or newer and npm
- Git and GitHub CLI (`gh`)
- Docker Desktop with WSL 2 (the sandbox and security scripts run in Linux/WSL)
- Codex CLI and an OpenAI API key
- A configured victim GitHub repository with the demo branches expected by the project

## Local setup

Open two PowerShell terminals from the repository root.

### 1. Configure and start the backend

```powershell
cd backend
npm install
Copy-Item .env.example .env
```

Edit `backend/.env` and set the required values:

- `DEMO_TOKEN`: a randomly generated secret of at least 32 bytes. Enter this in the dashboard when connecting.
- `OPENAI_API_KEY`: the key used by Codex for model requests.
- `GH_TOKEN`: a fine-grained GitHub token scoped to the victim repository with the permissions needed to create and manage pull requests and read Actions results.
- `VICTIM_REPO`: the repository slug in `owner/repo` form.
- `WEBHOOK_SECRET`: a random secret of at least 32 bytes if webhooks are enabled. Keep `WEBHOOK_ENABLED=false` for local use unless a signed webhook endpoint has been configured.

Keep `.env` private and out of Git. Do not put `DEMO_TOKEN`, API keys, or other secrets in frontend `VITE_*` variables. See [backend setup and security notes](backend/README.md) for Codex CLI authentication, GitHub CLI, webhooks, and sandbox details.

Install the Codex CLI and GitHub CLI, authenticate/configure them as described in the backend README, then start the API:

```powershell
npm run dev
```

The backend listens on `http://localhost:4000` by default. Check `http://localhost:4000/api/health`.

### 2. Start the frontend

In the second terminal, from the repository root:

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Connect using the `DEMO_TOKEN` configured in `backend/.env`; the dashboard keeps it in memory only. `VITE_API_URL` defaults to `http://localhost:4000` and can be changed in `frontend/.env` if needed.

## Tests and build

Run the backend tests:

```powershell
cd backend
npm test
```

Run frontend tests and build:

```powershell
cd frontend
npm test
npm run build
```

The automated tests do not require a live GitHub repository or a real repair run. To test the complete live flow, also configure Codex, GitHub access, Docker/WSL, and the victim repository. Sandbox checks run the target repository's test command inside a network-isolated container; image builds may download dependencies.

## Safety notes

- Review the pull request before approving it. The dashboard's approval action can merge the PR; rejection closes it.
- The sandbox and security gate are safeguards for this demo and do not replace human review.
- Keep the backend bound to localhost for local development. Remote use requires an appropriately protected private network or authenticated TLS proxy.
- Never commit `.env`, API keys, GitHub tokens, or generated Codex credentials.

## More documentation

- [Backend setup, GitHub integration, sandbox, and security gate](backend/README.md)
- [Frontend dashboard and replay mode](frontend/README.md)
- [Shared module contracts](docs/00_CONTRATS_COMMUNS.md)
