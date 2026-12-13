# ProofLoop Frontend

React dashboard and pitch materials for Module 05. The dashboard follows the contracts in docs/00_CONTRATS_COMMUNS.md and docs/05_Membre5_Frontend_Pitch.md.

## Run locally

Use Node.js 22.12 or newer. In PowerShell:

    cd C:/Users/medkh/Documents/proofloop/frontend
    npm install
    Copy-Item .env.example .env

Set a random 32-byte `DEMO_TOKEN` in `backend/.env`. Do not put it in a `VITE_*` variable: Vite embeds those values in public JavaScript. Enter the token in the dashboard at runtime; it stays in page memory and is cleared when you disconnect or close the page. Then start the backend in a separate terminal and run:

    npm run dev

Open http://localhost:5173. The app uses VITE_API_URL from .env or defaults to http://localhost:4000.

## Dashboard behavior

- Live events use the backend Socket.IO channel run:event.
- Live actions call only POST /api/trigger, POST /api/pr/approve, and POST /api/pr/reject, with the session X-Demo-Token header. The dashboard reads GET /api/health and authenticated GET /api/runs. Socket.IO authenticates with the same token in its handshake.
- The approval action is labelled Approve and merge and asks for confirmation because the backend endpoint merges the GitHub pull request.
- Run history and metrics are derived from records returned by GET /api/runs. If there are no recorded runs, the UI shows no measured values; project targets are labelled as targets.
- Replay mode works without a backend. Historical runs replay the saved events; the built-in example is explicitly marked as simulated and never claims that Docker, tests, or the security gate ran.
- The current API does not provide a signed PatchProof attestation or token cost. The UI does not invent either field.

## Pitch and backup capture

Open /pitch.html for the five-slide, keyboard-navigable deck. Use the print control and choose Save to PDF to export the slides. The deck includes a three-minute timer and speaker notes.

The deck's Record backup control asks the browser to share a screen and downloads a 60–90 second recording as MP4 when supported, otherwise WebM. For the real backup video, record a live backend run after the integration is stable. If recording the offline simulation, keep its simulated label visible and call the video simulated. Copy the final video to the phone and USB used at the event.

## Integration checks

1. Backend listens on port 4000 and allows FRONTEND_ORIGIN=http://localhost:5173.
2. backend/.env has an independently generated 32-byte DEMO_TOKEN.
3. Enter the backend token in the dashboard; do not add it to frontend/.env or store it in local storage.
4. Socket.IO must emit the documented run:event payload with logs and diff as strings.
5. A real pull request action needs valid backend GitHub CLI authentication and a prUrl from a completed run.

When the backend is stopped, the Live view shows an unavailable state and disables real triggers. Switch to Replay to use saved events or the labelled simulation.
