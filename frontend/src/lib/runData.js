export const PIPELINE_STEPS = [
  { key: 'detected', label: 'Incident detected', short: 'Detect' },
  { key: 'diagnosing', label: 'Codex diagnosis', short: 'Diagnose' },
  { key: 'patching', label: 'Repair attempt', short: 'Patch' },
  { key: 'testing', label: 'Docker sandbox', short: 'Test' },
  { key: 'security_check', label: 'Security gate', short: 'Gate' },
  { key: 'pr_opened', label: 'Pull request', short: 'Review' },
];

export function applyRunEvent(state, event) {
  if (!event || !event.runId) return state;
  if (event.step === 'clear') return { runId: null, events: [] };
  if (state.runId !== event.runId) return { runId: event.runId, events: [event] };
  return { ...state, events: [...state.events, event] };
}

export function latestEvent(events = [], predicate) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (predicate(events[index])) return events[index];
  }
  return null;
}

export function parseVoiceDecision(transcript) {
  const answer = String(transcript || '').trim().toLowerCase().replace(/[.!?]+$/, '').trim();
  if (answer === 'approve') return 'approve';
  if (answer === 'reject') return 'reject';
  return null;
}

export function buildSpokenExplanation(explanation) {
  const sentences = String(explanation || '')
    .replace(/\\\[/g, '[')
    .replace(/\\\]/g, ']')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\b(?:[\w.-]+[\\/])+[\w.-]+\.(?:js|jsx|ts|tsx)(?::\d+(?::\d+)?)?/gi, 'the source file')
    .replace(/\b([a-z][A-Za-z]*)([A-Z][A-Za-z]*)\b/g, (_match, first, second) => `${first} ${second.toLowerCase()}`)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !/\b(?:tests?|docker|build|security gate)\b/i.test(sentence));
  const summary = sentences[0] || '';
  return summary.length > 240 ? summary.slice(0, 237).replace(/\s+\S*$/, '') + '…' : summary;
}

export function canReviewRepair(events = [], prUrl = '', mode = 'live') {
  if (mode !== 'live' || !prUrl) return false;
  const tests = latestEvent(events, (event) => event.step === 'testing');
  const gate = latestEvent(events, (event) => event.step === 'security_check');
  const terminal = latestEvent(events, (event) => event.step === 'pr_opened' || event.step === 'failed');
  return tests?.status === 'success'
    && gate?.status === 'success'
    && terminal?.step === 'pr_opened'
    && terminal.status === 'success'
    && terminal.prUrl === prUrl;
}

export function deriveVerification(events = []) {
  const initial = events.find((event) => event.step === 'diagnosing' && event.logs) || null;
  const tests = latestEvent(events, (event) => event.step === 'testing') || null;
  const gate = latestEvent(events, (event) => event.step === 'security_check') || null;
  return { initial, tests, gate };
}

export function calculateMetrics(runs = []) {
  const successful = runs.filter((run) => run.status === 'success');
  const durationValues = successful.map((run) => Number(run.durationSec)).filter(Number.isFinite);
  const attemptValues = successful.map((run) => Number(run.attempts)).filter(Number.isFinite);
  return {
    total: runs.length,
    successRate: runs.length ? successful.length / runs.length : null,
    averageDuration: durationValues.length
      ? durationValues.reduce((sum, value) => sum + value, 0) / durationValues.length
      : null,
    averageAttempts: attemptValues.length
      ? attemptValues.reduce((sum, value) => sum + value, 0) / attemptValues.length
      : null,
    measuredCost: null,
  };
}

export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return '—';
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 60) return value.toFixed(value < 10 ? 1 : 0) + 's';
  const minutes = Math.floor(value / 60);
  const rest = Math.round(value % 60);
  return minutes + 'm ' + String(rest).padStart(2, '0') + 's';
}

export function formatTimestamp(value) {
  if (!value) return 'Time not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Time not recorded';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function eventState(event) {
  if (!event) return 'pending';
  if (event.status === 'error' || event.step === 'failed') return 'error';
  return event.status || 'running';
}
