'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { precheck, runLoop, filterLogsForCodex } = require('../backend/agent_loop');

function createTempGitRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofloop-test-repo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'exports.discount = (t, p) => t + p;\n');
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:22-alpine\nCMD ["node", "src/app.js"]\n');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function createMocks(t, { sandboxBody, gateBody, codexBody }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofloop-test-mocks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sandboxPath = path.join(dir, 'sandbox.js');
  const gatePath = path.join(dir, 'gate.js');
  const codexPath = path.join(dir, 'codex.js');
  fs.writeFileSync(sandboxPath, sandboxBody);
  fs.writeFileSync(gatePath, gateBody);
  fs.writeFileSync(codexPath, codexBody);
  return { sandboxPath, gatePath, codexPath, dir };
}

function withEnv(t, overrides) {
  const prev = {};
  for (const [k, v] of Object.entries(overrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

test('filterLogsForCodex keeps chronological three-line context, merges overlaps, and redacts secrets', (t) => {
  const token = 'ghp_' + 'x'.repeat(24);
  withEnv(t, { GH_TOKEN: token });
  const lines = Array.from({ length: 24 }, (_, index) => `line ${index + 1}`);
  lines[5] = 'FAIL tests/app.test.js';
  lines[6] = `credential: ${token}`;
  lines[8] = 'TypeError: expected a value';
  lines[19] = '    at runCase (src/test.js:3:4)';

  const result = filterLogsForCodex(lines.join('\n'));
  const expected = [...lines.slice(2, 12), ...lines.slice(16, 23)]
    .map((line) => line.replace(token, '***')).join('\n');
  assert.equal(result.logs, expected);
  assert.equal(result.stats.originalLineCount, 24);
  assert.equal(result.stats.filteredLineCount, 17);
  assert.equal(result.stats.usedFallback, false);
  assert.ok(result.stats.reductionPercent > 0);
  assert.equal(result.logs.includes(token), false);
});

test('filterLogsForCodex falls back to the existing bounded 50-line tail when no signal is found', () => {
  const input = Array.from({ length: 55 }, (_, index) => `ordinary line ${index + 1}`).join('\n');
  const result = filterLogsForCodex(input);
  assert.equal(result.logs.split('\n').length, 50);
  assert.match(result.logs, /^ordinary line 6\n/);
  assert.match(result.logs, /ordinary line 55$/);
  assert.equal(result.stats.originalLineCount, 55);
  assert.equal(result.stats.filteredLineCount, 50);
  assert.equal(result.stats.usedFallback, true);
});

test('precheck returns 0 when sandbox and gate pass', async (t) => {
  const repoDir = createTempGitRepo(t);
  const mocks = createMocks(t, {
    sandboxBody: 'console.log("ok"); process.exit(0);',
    gateBody: 'console.log("gate ok"); process.exit(0);',
    codexBody: 'process.exit(0);',
  });
  withEnv(t, { SANDBOX_RUNNER: mocks.sandboxPath, SECURITY_GATE: mocks.gatePath });

  const res = await precheck({ repoDir, runId: 't-pre-ok' });
  assert.deepEqual(res, { initialCode: 0, initialLogs: '', gateCode: 0, gateLogs: '' });
});

test('precheck retries sandbox once on code 11 and isolates gate failure (code 40)', async (t) => {
  const repoDir = createTempGitRepo(t);
  const stateFile = path.join(repoDir, '.sandbox-count');
  const mocks = createMocks(t, {
    sandboxBody: `
      const fs = require('node:fs');
      const f = ${JSON.stringify(stateFile)};
      const n = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) + 1 : 1;
      fs.writeFileSync(f, String(n));
      if (n === 1) { console.log('transient network'); process.exit(11); }
      console.log('tests ok'); process.exit(0);
    `,
    gateBody: 'console.log("[GATE] VIOLATION: USER root"); process.exit(40);',
    codexBody: 'process.exit(0);',
  });
  withEnv(t, { SANDBOX_RUNNER: mocks.sandboxPath, SECURITY_GATE: mocks.gatePath });

  const res = await precheck({ repoDir, runId: 't-pre-gate' });
  assert.equal(res.initialCode, 40);
  assert.match(res.initialLogs, /\[GATE\] VIOLATION: USER root/);
  assert.equal(res.gateCode, 40);
});

test('precheck prefers sandbox logs over gate logs on test failure (code 20)', async (t) => {
  const repoDir = createTempGitRepo(t);
  const mocks = createMocks(t, {
    sandboxBody: 'console.log("FAIL tests/app.test.js"); process.exit(20);',
    gateBody: 'console.log("[GATE] VIOLATION: something"); process.exit(40);',
    codexBody: 'process.exit(0);',
  });
  withEnv(t, { SANDBOX_RUNNER: mocks.sandboxPath, SECURITY_GATE: mocks.gatePath });

  const res = await precheck({ repoDir, runId: 't-pre-20' });
  assert.equal(res.initialCode, 20);
  assert.match(res.initialLogs, /FAIL tests\/app\.test\.js/);
  assert.equal(res.gateCode, 40);
});

test('runLoop succeeds on attempt 1, detects untracked new files via git add -N, and cleans temp msg file', async (t) => {
  const repoDir = createTempGitRepo(t);
  const runId = `t-bug-app-${Date.now()}`;
  const mocks = createMocks(t, {
    sandboxBody: 'console.log("all tests pass"); process.exit(0);',
    gateBody: 'console.log("gate clean"); process.exit(0);',
    codexBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const outIdx = args.indexOf('--output-last-message');
      const lastMsgFile = args[outIdx + 1];
      const cIdx = args.indexOf('-C');
      const dir = args[cIdx + 1];
      fs.writeFileSync(path.join(dir, 'src', 'helper.js'), 'exports.ok = true;\\n');
      fs.writeFileSync(lastMsgFile, 'Added helper module. Tests now pass.');
    `,
  });
  withEnv(t, {
    SANDBOX_RUNNER: mocks.sandboxPath,
    SECURITY_GATE: mocks.gatePath,
    CODEX_BIN: mocks.codexPath,
  });

  const events = [];
  const res = await runLoop({
    runId,
    repoDir,
    initialCode: 20,
    initialLogs: 'FAIL tests/app.test.js',
    emit: (e) => events.push(e),
  });

  assert.equal(res.status, 'success');
  assert.equal(res.attempts, 1);
  assert.equal(res.lastCode, 0);
  assert.equal(res.rootCause, 'Added helper module. Tests now pass.');
  assert.match(res.diff, /src\/helper\.js/);
  assert.equal(fs.existsSync(path.join(os.tmpdir(), `proofloop-${runId}-a1.txt`)), false);
  assert.deepEqual(events.map((e) => `${e.step}:${e.status}`), [
    'diagnosing:running',
    'patching:running',
    'testing:running',
    'testing:success',
    'security_check:running',
    'security_check:success',
  ]);
});

test('runLoop handles demo/bug-security (attempt 1 gate fail -> attempt 2 reinjection succeeds)', async (t) => {
  const repoDir = createTempGitRepo(t);
  const promptsFile = path.join(repoDir, '.prompts.json');
  const mocks = createMocks(t, {
    sandboxBody: 'console.log("5 tests pass"); process.exit(0);',
    gateBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const df = fs.readFileSync(path.join(process.argv[2], 'Dockerfile'), 'utf8');
      if (!df.includes('USER node')) {
        console.log('gate preamble omitted 1');
        console.log('gate preamble omitted 2');
        console.log('gate preamble omitted 3');
        console.log('gate preamble omitted 4');
        console.log('gate context before 3');
        console.log('gate context before 2');
        console.log('gate context before 1');
        console.log('[GATE] VIOLATION: missing USER node in Dockerfile');
        console.log('gate context after 1');
        console.log('gate context after 2');
        console.log('gate context after 3');
        console.log('gate footer omitted');
        process.exit(40);
      }
      console.log('gate ok');
    `,
    codexBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const dir = args[args.indexOf('-C') + 1];
      const msgFile = args[args.indexOf('--output-last-message') + 1];
      const prompt = args[args.length - 1];
      const pf = ${JSON.stringify(promptsFile)};
      const prompts = fs.existsSync(pf) ? JSON.parse(fs.readFileSync(pf, 'utf8')) : [];
      prompts.push(prompt);
      fs.writeFileSync(pf, JSON.stringify(prompts));
      if (prompts.length === 1) {
        fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'exports.discount = (t, p) => t - t * (p / 100);\\n');
        fs.writeFileSync(msgFile, 'Fixed discount formula.');
      } else {
        fs.appendFileSync(path.join(dir, 'Dockerfile'), 'USER node\\n');
        fs.writeFileSync(msgFile, 'Added non-root USER node to Dockerfile.');
      }
    `,
  });
  withEnv(t, {
    SANDBOX_RUNNER: mocks.sandboxPath,
    SECURITY_GATE: mocks.gatePath,
    CODEX_BIN: mocks.codexPath,
  });

  const initialLogs = Array.from({ length: 30 }, (_, index) => `initial debug ${index + 1}`);
  initialLogs[14] = 'FAIL applyDiscount';
  const res = await runLoop({
    runId: 't-sec',
    repoDir,
    initialCode: 20,
    initialLogs: initialLogs.join('\n'),
    emit: () => {},
  });

  assert.equal(res.status, 'success');
  assert.equal(res.attempts, 2);
  assert.match(res.diff, /src\/app\.js/);
  assert.match(res.diff, /USER node/);
  const prompts = JSON.parse(fs.readFileSync(promptsFile, 'utf8'));
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /FAIL applyDiscount/);
  assert.doesNotMatch(prompts[0], /initial debug 1(?:\n|$)/);
  assert.match(prompts[1], /Failure type: Security Gate \(exit code 40\)/);
  assert.match(prompts[1], /\[GATE\] VIOLATION: missing USER node/);
  assert.match(prompts[1], /gate context before 3/);
  assert.doesNotMatch(prompts[1], /gate preamble omitted/);
  assert.doesNotMatch(prompts[1], /gate footer omitted/);
});

test('runLoop fails immediately without loop on Codex configuration/auth error', async (t) => {
  const repoDir = createTempGitRepo(t);
  const mocks = createMocks(t, {
    sandboxBody: 'process.exit(0);',
    gateBody: 'process.exit(0);',
    codexBody: 'console.error("401 Incorrect API key provided"); process.exit(1);',
  });
  withEnv(t, {
    SANDBOX_RUNNER: mocks.sandboxPath,
    SECURITY_GATE: mocks.gatePath,
    CODEX_BIN: mocks.codexPath,
  });

  const events = [];
  const res = await runLoop({
    runId: 't-auth-fail',
    repoDir,
    initialCode: 20,
    initialLogs: 'FAIL',
    emit: (e) => events.push(e),
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.attempts, 0);
  assert.match(res.lastLogs, /401 Incorrect API key/);
  assert.equal(events.at(-1).step, 'failed');
  assert.equal(events.filter((e) => e.step === 'patching').length, 1);
});

test('runLoop handles Codex timeout (code 30) and escalates after 3 timeouts', async (t) => {
  const repoDir = createTempGitRepo(t);
  const mocks = createMocks(t, {
    sandboxBody: 'process.exit(0);',
    gateBody: 'process.exit(0);',
    codexBody: 'setTimeout(() => {}, 5000);',
  });
  withEnv(t, {
    SANDBOX_RUNNER: mocks.sandboxPath,
    SECURITY_GATE: mocks.gatePath,
    CODEX_BIN: mocks.codexPath,
    CODEX_TIMEOUT_MS: '120',
  });

  const events = [];
  const res = await runLoop({
    runId: 't-timeout',
    repoDir,
    initialCode: 20,
    initialLogs: 'FAIL',
    emit: (e) => events.push(e),
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.attempts, 3);
  assert.equal(res.lastCode, 30);
  assert.equal(res.rootCause, '');
  assert.equal(events.filter((e) => e.step === 'patching' && e.status === 'error').length, 3);
  assert.equal(events.at(-1).step, 'failed');
});

test('runLoop handles no-file-modified (code 99) and single network retry (code 11) without consuming attempt', async (t) => {
  const repoDir = createTempGitRepo(t);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofloop-test-state-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const counterFile = path.join(stateDir, 'counts.json');
  const mocks = createMocks(t, {
    sandboxBody: `
      const fs = require('node:fs');
      const f = ${JSON.stringify(counterFile)};
      const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { codex: 0, sandbox: 0 };
      st.sandbox += 1;
      fs.writeFileSync(f, JSON.stringify(st));
      if (st.sandbox === 1) { console.log('EAI_AGAIN'); process.exit(11); }
      console.log('tests ok'); process.exit(0);
    `,
    gateBody: 'process.exit(0);',
    codexBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const dir = args[args.indexOf('-C') + 1];
      const msgFile = args[args.indexOf('--output-last-message') + 1];
      const f = ${JSON.stringify(counterFile)};
      const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { codex: 0, sandbox: 0 };
      st.codex += 1;
      fs.writeFileSync(f, JSON.stringify(st));
      if (st.codex === 2) {
        fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'exports.discount = (t, p) => t * (1 - p / 100);\\n');
      }
      fs.writeFileSync(msgFile, 'Fixed on second try.');
    `,
  });
  withEnv(t, {
    SANDBOX_RUNNER: mocks.sandboxPath,
    SECURITY_GATE: mocks.gatePath,
    CODEX_BIN: mocks.codexPath,
  });

  const events = [];
  const res = await runLoop({
    runId: 't-99-11',
    repoDir,
    initialCode: 10,
    initialLogs: 'Docker build failed',
    emit: (e) => events.push(e),
  });

  assert.equal(res.status, 'success');
  assert.equal(res.attempts, 2);
  assert.ok(events.some((e) => e.step === 'patching' && e.status === 'error'));
  assert.ok(events.some((e) => e.message.includes('relance automatique')));
});

test('runLoop escalates immediately on persistent infra failure (code 11 twice)', async (t) => {
  const repoDir = createTempGitRepo(t);
  const mocks = createMocks(t, {
    sandboxBody: 'console.log("Docker daemon down"); process.exit(11);',
    gateBody: 'process.exit(0);',
    codexBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const dir = args[args.indexOf('-C') + 1];
      const msgFile = args[args.indexOf('--output-last-message') + 1];
      fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'exports.discount = (t, p) => t - t * (p / 100);\\n');
      fs.writeFileSync(msgFile, 'Fixed app.');
    `,
  });
  withEnv(t, {
    SANDBOX_RUNNER: mocks.sandboxPath,
    SECURITY_GATE: mocks.gatePath,
    CODEX_BIN: mocks.codexPath,
  });

  const res = await runLoop({
    runId: 't-11-twice',
    repoDir,
    initialCode: 20,
    initialLogs: 'FAIL',
    emit: () => {},
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.attempts, 0);
  assert.equal(res.lastCode, 11);
});

test('scripts/try_loop.js CLI handles noop (0) and infra failure (11)', (t) => {
  const repoDir = createTempGitRepo(t);
  const scriptPath = path.resolve(__dirname, '..', 'scripts', 'try_loop.js');

  const okMocks = createMocks(t, {
    sandboxBody: 'process.exit(0);',
    gateBody: 'process.exit(0);',
    codexBody: 'process.exit(1);',
  });
  const okOut = execFileSync(process.execPath, [scriptPath, repoDir], {
    env: { ...process.env, SANDBOX_RUNNER: okMocks.sandboxPath, SECURITY_GATE: okMocks.gatePath },
    encoding: 'utf8',
  });
  assert.match(okOut, /Rien à réparer/);

  const infraMocks = createMocks(t, {
    sandboxBody: 'console.log("daemon down"); process.exit(11);',
    gateBody: 'process.exit(0);',
    codexBody: 'process.exit(1);',
  });
  assert.throws(
    () => execFileSync(process.execPath, [scriptPath, repoDir], {
      env: { ...process.env, SANDBOX_RUNNER: infraMocks.sandboxPath, SECURITY_GATE: infraMocks.gatePath },
      encoding: 'utf8',
    }),
    (err) => err.status === 1 && /code 11/.test(err.stderr)
  );
});

test('scripts/try_loop.js CLI executes precheck + runLoop and exits 0 on success', (t) => {
  const repoDir = createTempGitRepo(t);
  const mocks = createMocks(t, {
    sandboxBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const code = fs.readFileSync(path.join(process.argv[2], 'src', 'app.js'), 'utf8').includes('t - t *') ? 0 : 20;
      console.log(code === 0 ? 'ok' : 'fail');
      process.exit(code);
    `,
    gateBody: 'process.exit(0);',
    codexBody: `
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const dir = args[args.indexOf('-C') + 1];
      const msgFile = args[args.indexOf('--output-last-message') + 1];
      fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'exports.discount = (t, p) => t - t * (p / 100);\\n');
      fs.writeFileSync(msgFile, 'Fixed discount math.');
    `,
  });

  const scriptPath = path.resolve(__dirname, '..', 'scripts', 'try_loop.js');
  const out = execFileSync(process.execPath, [scriptPath, repoDir], {
    env: {
      ...process.env,
      SANDBOX_RUNNER: mocks.sandboxPath,
      SECURITY_GATE: mocks.gatePath,
      CODEX_BIN: mocks.codexPath,
    },
    encoding: 'utf8',
  });

  // Node may add ANSI color codes to console output when FORCE_COLOR is set
  // in the parent shell. Strip them so these checks work in PowerShell too.
  const plainOut = out.replace(/\u001b\[[0-9;]*m/g, '');
  assert.match(plainOut, /precheck → 20/);
  assert.match(plainOut, /success essais: 1/);
  assert.match(plainOut, /cause racine: Fixed discount math\./);
});
