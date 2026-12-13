'use strict';

const { precheck, runLoop } = require('../backend/agent_loop');

const repoDir = process.argv[2];
if (!repoDir) {
  console.error('Usage: node scripts/try_loop.js <repoDir>');
  process.exitCode = 2;
} else {
  (async () => {
    const startedAt = Date.now();
    const runId = `local-${Date.now()}`;
    const pre = await precheck({ repoDir, runId });
    console.log('precheck →', pre.initialCode);
    if (pre.initialCode === 0) {
      console.log('Rien à réparer');
      return;
    }
    if (pre.initialCode === 11) {
      console.error('Infrastructure Docker/réseau indisponible (code 11).');
      if (pre.initialLogs) console.error(pre.initialLogs);
      process.exitCode = 1;
      return;
    }
    const result = await runLoop({
      runId,
      repoDir,
      initialCode: pre.initialCode,
      initialLogs: pre.initialLogs,
      emit: (event) => console.log(`[${event.step}] a${event.attempt} ${event.status} — ${event.message}`),
    });
    console.log(result.status, 'essais:', result.attempts,
      'durée:', ((Date.now() - startedAt) / 1000).toFixed(1), 's');
    console.log('cause racine:', result.rootCause);
    if (result.status !== 'success') process.exitCode = 1;
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
