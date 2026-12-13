import { calculateMetrics, formatDuration, formatTimestamp } from '../lib/runData';
import MetricCard from './MetricCard';
import StatusPill from './StatusPill';
import Icon from './Icon';

const scenarioLabel = (value) => ({
  'bug-app': 'Application',
  'bug-docker': 'Docker build',
  'bug-security': 'Security gate',
}[value] || value || 'Unknown scenario');

export function MetricsOverview({ runs = [] }) {
  const metrics = calculateMetrics(runs);
  const hasRuns = metrics.total > 0;
  return (
    <section className="metrics-section" aria-labelledby="metrics-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow">From backend/data/runs.json</div>
          <h2 id="metrics-title">Repair metrics</h2>
        </div>
        <span className="section-note">{hasRuns ? metrics.total + ' recorded runs' : 'No measured runs yet'}</span>
      </div>
      <div className="metrics-grid">
        <MetricCard
          label="Average time to PR"
          value={hasRuns && metrics.averageDuration !== null ? formatDuration(metrics.averageDuration) : '—'}
          note={hasRuns ? 'Mean duration of successful runs' : 'Waiting for recorded backend runs'}
          icon="clock"
          target="≤ 60s"
          state={hasRuns ? 'measured' : 'target'}
        />
        <MetricCard
          label="Success rate"
          value={hasRuns && metrics.successRate !== null ? Math.round(metrics.successRate * 100) + '%' : '—'}
          note={hasRuns ? 'Successful runs divided by all runs' : 'No success rate has been measured'}
          icon="activity"
          target="≥ 80%"
          state={hasRuns ? 'measured' : 'target'}
        />
        <MetricCard
          label="Average attempts"
          value={hasRuns && metrics.averageAttempts !== null ? metrics.averageAttempts.toFixed(1) : '—'}
          note={hasRuns ? 'Mean attempts across successful runs' : 'No attempt average has been measured'}
          icon="spark"
          target="≤ 1.5"
          state={hasRuns ? 'measured' : 'target'}
        />
        <MetricCard
          label="Cost per run"
          value="Not reported"
          note="The current runs API has no token-cost field."
          icon="cloud"
          target="Measure during QA"
          state="target"
        />
      </div>
      {!hasRuns && <p className="metrics-disclaimer">Targets are from the project specification. No performance result is being claimed yet.</p>}
    </section>
  );
}

export default function HistoryPanel({ runs = [], onReplay }) {
  const ordered = [...runs].sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));
  return (
    <section className="panel history-panel" aria-labelledby="history-title">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">Stored backend records</div>
          <h2 id="history-title">Repair history</h2>
        </div>
        <span className="history-total">{ordered.length} {ordered.length === 1 ? 'run' : 'runs'}</span>
      </div>
      {ordered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon"><Icon name="history" size={21} /></div>
          <strong>No runs have been stored</strong>
          <p>When the backend records a run, it will appear here and can be replayed offline.</p>
        </div>
      ) : (
        <div className="history-table-wrap">
          <table className="history-table">
            <thead>
              <tr><th>Scenario</th><th>Result</th><th>Attempts</th><th>Duration</th><th>Started</th><th><span className="sr-only">Replay</span></th></tr>
            </thead>
            <tbody>
              {ordered.map((run) => (
                <tr key={run.runId}>
                  <td><span className="history-scenario">{scenarioLabel(run.scenario)}</span><small>{run.runId}</small></td>
                  <td><StatusPill status={run.status === 'success' ? 'success' : run.status === 'noop' ? 'noop' : 'error'} /></td>
                  <td>{Number.isFinite(Number(run.attempts)) ? run.attempts : '—'} / 3</td>
                  <td>{formatDuration(run.durationSec)}</td>
                  <td>{formatTimestamp(run.startedAt)}</td>
                  <td><button type="button" className="table-replay" disabled={!Array.isArray(run.events) || run.events.length === 0} onClick={() => onReplay(run)}><Icon name="play" size={14} /> Replay</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="history-footnote">A history replay shows recorded events; it does not rerun tests or change a pull request.</p>
    </section>
  );
}
