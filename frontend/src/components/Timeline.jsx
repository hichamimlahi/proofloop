import { eventState, PIPELINE_STEPS } from '../lib/runData';
import Icon from './Icon';

function stepIcon(status) {
  if (status === 'success') return <Icon name="check" size={17} />;
  if (status === 'error') return <Icon name="warning" size={16} />;
  if (status === 'running') return <span className="loader-dot" />;
  return <span className="step-number">•</span>;
}

export default function Timeline({ events = [] }) {
  const latest = {};
  events.forEach((event) => { latest[event.step] = event; });
  const failed = [...events].reverse().find((event) => event.step === 'failed');

  return (
    <section className="panel timeline-panel" aria-labelledby="timeline-title">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">Repair pipeline</div>
          <h2 id="timeline-title">Run timeline</h2>
        </div>
        <span className="timeline-progress">
          {events.length ? events.length + ' events' : 'Awaiting incident'}
        </span>
      </div>
      <ol className="timeline-list">
        {PIPELINE_STEPS.map((step, index) => {
          const event = latest[step.key];
          const status = eventState(event);
          const message = event?.message || 'Waiting for this stage';
          return (
            <li className={'timeline-step state-' + status} key={step.key}>
              <div className="timeline-rail">
                <span className="timeline-marker">{stepIcon(status)}</span>
                {index < PIPELINE_STEPS.length - 1 && <span className="timeline-line" />}
              </div>
              <div className="timeline-copy">
                <div className="timeline-title-row">
                  <strong>{step.label}</strong>
                  {event?.attempt > 0 && <span className="mini-attempt">Attempt {event.attempt}</span>}
                  <span className={'timeline-state state-text-' + status}>
                    {status === 'pending' ? 'Queued' : status === 'running' ? 'In progress' : status}
                  </span>
                </div>
                <p>{message}</p>
                {event?.timestamp && <time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>}
              </div>
            </li>
          );
        })}
        {failed && (
          <li className="timeline-step state-error escalation-step">
            <div className="timeline-rail"><span className="timeline-marker"><Icon name="warning" size={16} /></span></div>
            <div className="timeline-copy">
              <div className="timeline-title-row"><strong>Human escalation</strong><span className="timeline-state state-text-error">Needs review</span></div>
              <p>{failed.message || 'The repair loop stopped for human review.'}</p>
            </div>
          </li>
        )}
      </ol>
    </section>
  );
}
