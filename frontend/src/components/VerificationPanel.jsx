import { deriveVerification, eventState, formatTimestamp } from '../lib/runData';
import StatusPill from './StatusPill';
import Icon from './Icon';

function EvidenceCard({ title, icon, event, emptyText, detailLabel }) {
  const status = event ? eventState(event) : 'pending';
  return (
    <article className="verification-card">
      <div className="verification-icon"><Icon name={icon} size={17} /></div>
      <div className="verification-body">
        <div className="verification-title-row">
          <strong>{title}</strong>
          <StatusPill status={status} />
        </div>
        <p>{event?.message || emptyText}</p>
        {event?.logs && <pre className="verification-snippet">{event.logs}</pre>}
        {event?.timestamp && <time dateTime={event.timestamp}>{formatTimestamp(event.timestamp)}</time>}
        {event && <span className="evidence-source">{detailLabel}</span>}
      </div>
    </article>
  );
}

export default function VerificationPanel({ events = [], simulated = false }) {
  const evidence = deriveVerification(events);
  const prefix = simulated ? 'Simulation: ' : '';
  return (
    <section className="panel verification-panel" aria-labelledby="verification-title">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">Evidence from backend events</div>
          <h2 id="verification-title">Verification</h2>
        </div>
        {simulated && <StatusPill status="simulation" />}
      </div>
      <div className="verification-stack">
        <EvidenceCard
          title="Initial failure evidence"
          icon="activity"
          event={evidence.initial}
          emptyText={prefix + 'Waiting for diagnostic logs.'}
          detailLabel={simulated ? 'Simulated sample' : 'Backend supplied'}
        />
        <EvidenceCard
          title="Sandbox tests"
          icon="terminal"
          event={evidence.tests}
          emptyText={prefix + 'No testing event has been received.'}
          detailLabel={simulated ? 'Not a real test run' : 'Backend supplied'}
        />
        <EvidenceCard
          title="Security gate"
          icon="shield"
          event={evidence.gate}
          emptyText={prefix + 'No security gate result has been received.'}
          detailLabel={simulated ? 'Not a real gate run' : 'Backend supplied'}
        />
      </div>
      {!simulated && <p className="evidence-footnote">The current API provides logs and status events; it does not emit a signed PatchProof attestation.</p>}
    </section>
  );
}
