const runId = 'simulation-security-repair';
const start = Date.UTC(2026, 11, 13, 9, 0, 0);
const stamp = (offset) => new Date(start + offset * 1000).toISOString();
const base = { runId, maxAttempts: 3, logs: '', diff: '', prUrl: '' };
const diff = [
  '--- a/Dockerfile',
  '+++ b/Dockerfile',
  '@@',
  ' COPY . .',
  '+USER node',
  ' CMD [\"node\", \"src/app.js\"]',
].join('\n');

export const MOCK_RUN = [
  { ...base, step: 'detected', attempt: 0, status: 'running', message: '[SIMULATION] Failure detected on demo/bug-security', timestamp: stamp(0) },
  { ...base, step: 'diagnosing', attempt: 1, status: 'running', message: '[SIMULATION] Codex inspects the failing test and repository rules', logs: '[SIMULATION ONLY] 1 unit test failed: computeTotal\nNo real test process ran.', timestamp: stamp(3) },
  { ...base, step: 'patching', attempt: 1, status: 'running', message: '[SIMULATION] Codex proposes a minimal application fix', timestamp: stamp(8) },
  { ...base, step: 'testing', attempt: 1, status: 'success', message: '[SIMULATION] Sandbox checks are shown for presentation only', logs: '[SIMULATION ONLY] Build: passed (example)\nTests: passed (example)\nNo Docker container was started.', diff, timestamp: stamp(17) },
  { ...base, step: 'security_check', attempt: 1, status: 'error', message: '[SIMULATION] Security Gate blocks the missing non-root USER rule', logs: '[SIMULATION ONLY] Dockerfile must select a non-root user.', diff, timestamp: stamp(20) },
  { ...base, step: 'diagnosing', attempt: 2, status: 'running', message: '[SIMULATION] Gate feedback is sent into attempt 2', logs: '[SIMULATION ONLY] Exit code 40: non-root USER directive is missing.', timestamp: stamp(25) },
  { ...base, step: 'patching', attempt: 2, status: 'running', message: '[SIMULATION] Codex adds the required non-root USER directive', diff, timestamp: stamp(32) },
  { ...base, step: 'testing', attempt: 2, status: 'success', message: '[SIMULATION] Example sandbox result: build and tests passed', logs: '[SIMULATION ONLY] Build: passed (example)\nTests: passed (example)\nNo Docker container was started.', diff, timestamp: stamp(41) },
  { ...base, step: 'security_check', attempt: 2, status: 'success', message: '[SIMULATION] Example Security Gate result: clean', logs: '[SIMULATION ONLY] Gate: passed (example)\nNo repository was checked.', diff, timestamp: stamp(45) },
  { ...base, step: 'pr_opened', attempt: 2, status: 'success', message: '[SIMULATION] A sample run would now request human review', diff, timestamp: stamp(50) },
];
