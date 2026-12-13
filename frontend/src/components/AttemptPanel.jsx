import StatusPill from './StatusPill';
import { eventState } from '../lib/runData';
import Icon from './Icon';

export default function AttemptPanel({ events = [], maxAttempts = 3 }) {
  const attempts = new Map();
  events.forEach((event) => {
    const number = Number(event.attempt) || 0;
    if (number <= 0) return;
    if (!attempts.has(number)) attempts.set(number, []);
    attempts.get(number).push(event);
  });

  const rows = [...attempts.entries()].sort((a, b) => a[0] - b[0]);
  const latestAttempt = rows.length ? rows[rows.length - 1][0] : 0;

  return (
    <section className="panel attempts-panel" aria-labelledby="attempts-title">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">Bounded repair loop</div>
          <h2 id="attempts-title">Codex attempts</h2>
        </div>
        <span className="attempt-counter">{latestAttempt}<span> / {maxAttempts}</span></span>
      </div>
      {rows.length === 0 ? (
        <div className="empty-state compact-empty">
          <div className="empty-icon"><Icon name="spark" size={19} /></div>
          <strong>No repair attempts yet</strong>
          <p>Each attempt will show diagnosis, patch, sandbox, and gate feedback.</p>
        </div>
      ) : (
        <div className="attempt-list">
          {rows.map(([number, attemptEvents]) => {
            const last = attemptEvents[attemptEvents.length - 1];
            const hasFailure = attemptEvents.some((event) => event.status === 'error');
            const status = last?.status === 'success' && !hasFailure
              ? 'success'
              : last?.status === 'error' || hasFailure
                ? 'error'
                : 'running';
            return (
              <article className="attempt-row" key={number}>
                <span className={'attempt-index attempt-' + status}>{number}</span>
                <div className="attempt-copy">
                  <div className="attempt-heading">
                    <strong>Attempt {number}</strong>
                    <StatusPill status={status} />
                  </div>
                  <p>{last?.message || 'Waiting for the next event.'}</p>
                  <div className="attempt-stages">
                    {['diagnosing', 'patching', 'testing', 'security_check'].map((step) => {
                      const stepEvent = [...attemptEvents].reverse().find((event) => event.step === step);
                      return <span className={stepEvent ? 'stage-done stage-' + eventState(stepEvent) : ''} key={step}>{step.replace('_', ' ')}</span>;
                    })}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
