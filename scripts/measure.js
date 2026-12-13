'use strict';

// usage : node scripts/measure.js 10     (10 runs répartis sur les 3 scénarios)
const DEFAULT_SCENARIOS = ['bug-app', 'bug-docker', 'bug-security'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN);

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${url}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  }
  return { status: res.status, data };
}

async function waitIdle(api, pollMs = 1000) {
  for (;;) {
    const { data } = await fetchJson(`${api}/api/health`);
    if (!data?.busy) return;
    await sleep(pollMs);
  }
}

function computeMetrics(runs, scenarios = DEFAULT_SCENARIOS) {
  const ok = runs.filter((r) => r.status === 'success');
  const successRatePct = runs.length ? (ok.length / runs.length) * 100 : 0;
  const mttrSec = avg(ok.map((r) => Number(r.durationSec)).filter(Number.isFinite));
  const avgAttempts = avg(ok.map((r) => Number(r.attempts)).filter(Number.isFinite));
  const byScenario = scenarios.map((scenario) => {
    const group = runs.filter((r) => r.scenario === scenario);
    const groupOk = group.filter((r) => r.status === 'success');
    return {
      scenario,
      total: group.length,
      success: groupOk.length,
      mttrSec: avg(groupOk.map((r) => Number(r.durationSec)).filter(Number.isFinite)),
      avgAttempts: avg(groupOk.map((r) => Number(r.attempts)).filter(Number.isFinite)),
    };
  });
  return { total: runs.length, success: ok.length, successRatePct, mttrSec, avgAttempts, byScenario };
}

function formatMetrics(metrics) {
  const fmt = (val, digits) => (Number.isFinite(val) ? val.toFixed(digits) : 'N/A');
  const lines = [
    '',
    '=== RÉSULTATS ===',
    `Runs : ${metrics.total} | succès : ${metrics.success} (${metrics.successRatePct.toFixed(0)} %)`,
    `MTTR (s) : ${fmt(metrics.mttrSec, 1)}`,
    `Essais moyens : ${fmt(metrics.avgAttempts, 2)}`,
    ...metrics.byScenario.map(
      (s) => ` - ${s.scenario}: ${s.success}/${s.total} succès (MTTR ${fmt(s.mttrSec, 1)} s, essais ${fmt(s.avgAttempts, 2)})`
    ),
  ];
  return lines.join('\n');
}

async function runMeasurements({
  api = process.env.API || 'http://localhost:4000',
  token = process.env.DEMO_TOKEN,
  count = Number(process.argv[2] || 10),
  scenarios = DEFAULT_SCENARIOS,
  pollMs = 1000,
  postTriggerWaitMs = 2000,
  log = console.log,
} = {}) {
  if (!token) throw new Error('DEMO_TOKEN est requis dans les variables d’environnement.');
  if (!Number.isInteger(count) || count < 1) throw new Error(`Nombre de runs invalide : ${count}`);
  const authHeaders = { 'X-Demo-Token': token };

  const { data: initialRuns } = await fetchJson(`${api}/api/runs`, { headers: authHeaders });
  const previousRunIds = new Set(Array.isArray(initialRuns) ? initialRuns.map((run) => run.runId) : []);

  for (let i = 0; i < count; i++) {
    const scenario = scenarios[i % scenarios.length];
    await waitIdle(api, pollMs);
    const { status } = await fetchJson(`${api}/api/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ scenario }),
    });
    log(`run ${i + 1}/${count} ${scenario} → HTTP ${status}`);
    await sleep(postTriggerWaitMs);
    await waitIdle(api, pollMs);
  }

  const { data: allRuns } = await fetchJson(`${api}/api/runs`, { headers: authHeaders });
  const runs = Array.isArray(allRuns) ? allRuns.filter((run) => !previousRunIds.has(run.runId)) : [];
  const metrics = computeMetrics(runs, scenarios);
  log(formatMetrics(metrics));
  return { runs, metrics };
}

module.exports = { DEFAULT_SCENARIOS, computeMetrics, formatMetrics, runMeasurements };

if (require.main === module) {
  runMeasurements().catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
}
