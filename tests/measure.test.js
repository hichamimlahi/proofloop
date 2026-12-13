'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { computeMetrics, formatMetrics, runMeasurements } = require('../scripts/measure');

test('computeMetrics aggregates MTTR, success rate, attempts, and per-scenario breakdown', () => {
  const runs = [
    { scenario: 'bug-app', status: 'success', durationSec: 40, attempts: 1 },
    { scenario: 'bug-docker', status: 'success', durationSec: 50, attempts: 1 },
    { scenario: 'bug-security', status: 'success', durationSec: 60, attempts: 2 },
    { scenario: 'bug-app', status: 'failed', durationSec: 95, attempts: 3 },
  ];

  const m = computeMetrics(runs);
  assert.equal(m.total, 4);
  assert.equal(m.success, 3);
  assert.equal(m.successRatePct, 75);
  assert.equal(m.mttrSec, 50);
  assert.equal(Number(m.avgAttempts.toFixed(2)), 1.33);
  assert.deepEqual(
    m.byScenario.map((s) => ({ scenario: s.scenario, success: s.success, total: s.total })),
    [
      { scenario: 'bug-app', success: 1, total: 2 },
      { scenario: 'bug-docker', success: 1, total: 1 },
      { scenario: 'bug-security', success: 1, total: 1 },
    ]
  );

  const report = formatMetrics(m);
  assert.match(report, /Runs : 4 \| succès : 3 \(75 %\)/);
  assert.match(report, /MTTR \(s\) : 50\.0/);
  assert.match(report, /bug-security: 1\/1 succès/);
});

test('runMeasurements triggers scenarios sequentially against backend API and slices new runs', async (t) => {
  const runs = [
    { runId: 'existing-run', scenario: 'bug-app', status: 'success', durationSec: 30, attempts: 1 },
  ];
  let busy = false;
  const triggered = [];

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, busy }));
      return;
    }
    if (req.method === 'GET' && req.url === '/api/runs') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(runs));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/trigger') {
      assert.equal(req.headers['x-demo-token'], 'secret-token');
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const { scenario } = JSON.parse(body);
        const runId = 'run-' + (triggered.length + 1);
        triggered.push(scenario);
        busy = true;
        setTimeout(() => {
          runs.push({
            runId,
            scenario,
            status: 'success',
            durationSec: scenario === 'bug-security' ? 60 : 45,
            attempts: scenario === 'bug-security' ? 2 : 1,
          });
          busy = false;
        }, 15);
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ runId }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  const { port } = server.address();

  const logs = [];
  const res = await runMeasurements({
    api: `http://127.0.0.1:${port}`,
    token: 'secret-token',
    count: 3,
    pollMs: 10,
    postTriggerWaitMs: 5,
    log: (line) => logs.push(line),
  });

  assert.deepEqual(triggered, ['bug-app', 'bug-docker', 'bug-security']);
  assert.equal(res.runs.length, 3);
  assert.equal(res.metrics.success, 3);
  assert.equal(res.metrics.mttrSec, 50);
  assert.ok(logs.some((l) => l.includes('run 3/3 bug-security → HTTP 202')));
});

test('runMeasurements rejects when DEMO_TOKEN is missing', async () => {
  await assert.rejects(
    () => runMeasurements({ token: '', count: 1 }),
    /DEMO_TOKEN est requis/
  );
});
