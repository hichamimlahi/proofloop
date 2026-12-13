import { useState } from 'react';
import { SCENARIOS } from './IncidentSelector';
import ConfirmDialog from './ConfirmDialog';
import Icon from './Icon';

export default function ActionBar({
  selected,
  canTrigger,
  tokenReady,
  backendState,
  socketReady,
  backendBusy,
  requestBusy,
  prUrl,
  mode,
  onTrigger,
  onDecision,
}) {
  const [confirmation, setConfirmation] = useState(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const selectedLabel = SCENARIOS.find((scenario) => scenario.id === selected)?.label || selected;
  const statusHint = !tokenReady
    ? 'Enter the private demo token to enable live backend actions.'
    : !backendState?.connected
      ? 'Connect the backend at ' + backendState.baseUrl + ' to start a real run.'
      : !socketReady
        ? 'Waiting for the live Socket.IO connection before starting a run.'
      : backendBusy
        ? 'Another repair is already running.'
        : 'Authenticated connection is ready for the selected backend run.';

  async function confirmDecision() {
    if (!confirmation) return;
    setDecisionBusy(true);
    const result = await onDecision(confirmation.action);
    setDecisionBusy(false);
    setConfirmation(null);
    return result;
  }

  return (
    <>
      <div className="action-strip">
        <div className="action-context">
          <span className="action-label">Ready to trigger</span>
          <strong>{selectedLabel}</strong>
        </div>
        <button type="button" className="button button-primary trigger-button" disabled={!canTrigger || requestBusy} onClick={() => onTrigger(selected)}>
          {requestBusy ? <span className="button-spinner" /> : <Icon name="play" size={16} />}
          {requestBusy ? 'Starting run…' : 'Trigger demo'}
          {!requestBusy && <span className="shortcut">↵</span>}
        </button>
        <p className={'action-hint' + (canTrigger ? '' : ' action-hint-muted')}>{statusHint}</p>
      </div>
      {mode === 'live' && prUrl && (
        <div className="pr-decision-strip">
          <div className="pr-context">
            <span className="pr-check"><Icon name="github" size={18} /></span>
            <div>
              <strong>Repair is ready for human review</strong>
              <a href={prUrl} target="_blank" rel="noreferrer">Open pull request <Icon name="external" size={13} /></a>
            </div>
          </div>
          <div className="pr-buttons">
            <button type="button" className="button button-secondary" disabled={decisionBusy || requestBusy} onClick={() => setConfirmation({ action: 'reject', title: 'Reject this repair?', confirmLabel: 'Reject and close', tone: 'danger', message: 'This sends the reject request to the backend and closes the GitHub pull request.' })}>Reject</button>
            <button type="button" className="button button-success" disabled={decisionBusy || requestBusy} onClick={() => setConfirmation({ action: 'approve', title: 'Approve and merge?', confirmLabel: 'Approve and merge', tone: 'approve', message: 'This sends the approval request to the backend and may merge the GitHub pull request.' })}>Approve and merge</button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmation)}
        title={confirmation?.title}
        message={confirmation?.message}
        confirmLabel={confirmation?.confirmLabel}
        tone={confirmation?.tone}
        busy={decisionBusy}
        onConfirm={confirmDecision}
        onClose={() => setConfirmation(null)}
      />
    </>
  );
}
