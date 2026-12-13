# ProofLoop pitch rehearsal

Open http://localhost:5173/pitch.html. The deck contains five slides; the 90-second live dashboard demo sits between slides 2 and 3. Use the built-in clock to keep the full presentation to three minutes.

| Time | Slide / action | Spoken point |
|---|---|---|
| 0:00–0:30 | 1 — The failure loop | CI failures consume time in log review and local reproduction. An assistant that only suggests code does not prove a repair. |
| 0:30–0:40 | 2 — ProofLoop | Codex proposes a bounded repair; Docker tests and the Security Gate provide evidence before a pull request. |
| 0:40–2:00 | Live dashboard demo | Select an incident, follow the timeline and attempts, inspect logs and diff, then show the human review action. |
| 2:00–2:30 | 3 — Guardrails | Tests run without network and with resource limits. The gate protects tests and rejects hard-coded secrets. A person makes the merge decision. |
| 2:30–2:45 | 4 — Measured results | Use only real values from the M4 QA report. Until ten runs are recorded, present the thresholds as targets, not achievements. |
| 2:45–3:00 | 5 — Limits and next | This is a first barrier for a simple target repository. Next: complete QA, broader security analysis, and multi-repository support. |

## Three timed run-throughs

Record each actual spoken rehearsal. Do not mark a rehearsal complete using the slide clock alone.

| Rehearsal | Duration | Change for next run |
|---|---:|---|
| 1 |  |  |
| 2 |  |  |
| 3 |  |  |

## Backup video

After a real end-to-end run succeeds:

1. Open the pitch deck and choose Record backup.
2. Share the dashboard window, perform the live run, and stop after 60–90 seconds.
3. Confirm whether the browser downloaded MP4 or WebM. Keep the dashboard source badge visible throughout.
4. If using Replay, keep the SIMULATED REPLAY banner in frame and label the video as simulated.
5. Copy the final file to the event phone and USB drive, then play both copies once.

No rehearsal time, real run measurement, or video file should be filled in from a mock session.
