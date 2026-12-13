import { useMemo, useState } from 'react';
import { latestEvent } from '../lib/runData';
import Icon from './Icon';

function DiffView({ value }) {
  if (!value) return <div className="empty-code"><Icon name="code" size={24} /><span>No code difference has been supplied yet.</span></div>;
  return value.split('\n').map((line, index) => {
    const className = line.startsWith('+++') || line.startsWith('---')
      ? 'diff-file'
      : line.startsWith('+')
        ? 'diff-add'
        : line.startsWith('-')
          ? 'diff-remove'
          : line.startsWith('@@')
            ? 'diff-hunk'
            : 'diff-context';
    return <span className={className} key={index}>{line || ' '}{'\n'}</span>;
  });
}

export default function EvidencePanel({ events = [], simulated = false }) {
  const [tab, setTab] = useState('logs');
  const [copied, setCopied] = useState(false);
  const logEvent = latestEvent(events, (event) => Boolean(event.logs));
  const diffEvent = latestEvent(events, (event) => Boolean(event.diff));
  const logText = logEvent?.logs || '';
  const diffText = diffEvent?.diff || '';
  const selectedText = tab === 'logs' ? logText : diffText;
  const sourceLabel = simulated
    ? 'SIMULATED SAMPLE — not live verification'
    : logEvent || diffEvent
      ? 'LIVE BACKEND EVENT'
      : 'WAITING FOR BACKEND EVIDENCE';

  const timeLabel = useMemo(() => {
    const event = tab === 'logs' ? logEvent : diffEvent;
    if (!event?.timestamp) return null;
    const value = new Date(event.timestamp);
    return Number.isNaN(value.getTime()) ? null : value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }, [diffEvent, logEvent, tab]);

  async function copyEvidence() {
    if (!selectedText) return;
    try {
      await navigator.clipboard.writeText(selectedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="panel evidence-panel" aria-labelledby="evidence-title">
      <div className="panel-heading evidence-heading">
        <div>
          <div className="eyebrow">Inspect the proof</div>
          <h2 id="evidence-title">Logs &amp; code change</h2>
        </div>
        <span className={'source-label' + (simulated ? ' source-simulated' : '')}>{sourceLabel}</span>
      </div>
      <div className="evidence-toolbar">
        <div className="segmented-control" role="tablist" aria-label="Evidence type">
          <button type="button" role="tab" aria-selected={tab === 'logs'} className={tab === 'logs' ? 'active' : ''} onClick={() => setTab('logs')}>Logs</button>
          <button type="button" role="tab" aria-selected={tab === 'diff'} className={tab === 'diff' ? 'active' : ''} onClick={() => setTab('diff')}>Diff</button>
        </div>
        <div className="evidence-actions">
          {timeLabel && <time>{timeLabel}</time>}
          <button type="button" className="icon-button" onClick={copyEvidence} disabled={!selectedText} aria-label="Copy evidence" title={copied ? 'Copied' : 'Copy'}>
            <Icon name={copied ? 'check' : 'download'} size={15} />
          </button>
        </div>
      </div>
      <div className="terminal-frame">
        <div className="terminal-topbar">
          <span className="terminal-lights"><i /><i /><i /></span>
          <span>{tab === 'logs' ? 'run output' : 'repair.patch'}</span>
          <span>{simulated ? 'demo' : logEvent?.attempt ? 'attempt ' + logEvent.attempt : 'read only'}</span>
        </div>
        <pre className="evidence-code">
          {tab === 'logs'
            ? logText || (simulated ? 'Simulation sample has not started.' : 'Logs will appear when the backend emits an event.')
            : <DiffView value={diffText} />}
        </pre>
      </div>
      <p className="evidence-caption">
        {simulated
          ? 'Every result shown here is simulated. No Docker build, unit test, security scan, or GitHub action ran.'
          : 'Text is shown exactly as received from the backend event stream.'}
      </p>
    </section>
  );
}
