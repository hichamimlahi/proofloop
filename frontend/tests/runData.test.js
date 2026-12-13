import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRunEvent,
  calculateMetrics,
  deriveVerification,
  formatDuration,
} from '../src/lib/runData.js';

test('run events append to the active run and reset when a new run starts', () => {
  const first = { runId: 'run-a', step: 'detected', status: 'running' };
  const next = { runId: 'run-a', step: 'testing', status: 'success' };
  const other = { runId: 'run-b', step: 'detected', status: 'running' };

  const initial = { runId: null, events: [] };
  const afterFirst = applyRunEvent(initial, first);
  const afterNext = applyRunEvent(afterFirst, next);
  const afterOther = applyRunEvent(afterNext, other);

  assert.deepEqual(afterFirst.events, [first]);
  assert.deepEqual(afterNext.events, [first, next]);
  assert.equal(afterOther.runId, 'run-b');
  assert.deepEqual(afterOther.events, [other]);
});

test('malformed events without run IDs are ignored', () => {
  const state = { runId: 'run-a', events: [] };
  assert.equal(applyRunEvent(state, { step: 'testing' }), state);
});

test('metrics use recorded runs and successful-run duration and attempt definitions', () => {
  const result = calculateMetrics([
    { status: 'success', durationSec: 52, attempts: 2 },
    { status: 'failed', durationSec: 90, attempts: 3 },
    { status: 'noop', durationSec: 4, attempts: 0 },
  ]);

  assert.equal(result.total, 3);
  assert.equal(result.successRate, 1 / 3);
  assert.equal(result.averageDuration, 52);
  assert.equal(result.averageAttempts, 2);
  assert.equal(result.measuredCost, null);
});

test('empty history never turns targets into measured results', () => {
  const result = calculateMetrics([]);
  assert.equal(result.total, 0);
  assert.equal(result.successRate, null);
  assert.equal(result.averageDuration, null);
  assert.equal(result.averageAttempts, null);
  assert.equal(result.measuredCost, null);
});

test('verification panel data is derived only from matching backend events', () => {
  const evidence = deriveVerification([
    { runId: 'run-a', step: 'diagnosing', logs: 'initial failure' },
    { runId: 'run-a', step: 'testing', status: 'success', message: 'build and tests passed' },
    { runId: 'run-a', step: 'security_check', status: 'error', message: 'gate blocked' },
  ]);
  assert.equal(evidence.initial.logs, 'initial failure');
  assert.equal(evidence.tests.status, 'success');
  assert.equal(evidence.gate.status, 'error');
  assert.equal(deriveVerification([]).tests, null);
});

test('unknown durations are displayed as unknown', () => {
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(undefined), '—');
  assert.equal(formatDuration(52), '52s');
});
