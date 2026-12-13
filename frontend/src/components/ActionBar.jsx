import { useEffect, useRef, useState } from 'react';
import { SCENARIOS } from './IncidentSelector';
import ConfirmDialog from './ConfirmDialog';
import Icon from './Icon';
import { parseVoiceDecision } from '../lib/runData';

function VoiceReview({ explanation, allowed, onDecisionIntent }) {
  const [state, setState] = useState('idle');
  const [message, setMessage] = useState('');
  const recognitionRef = useRef(null);
  const speechSupported = typeof window !== 'undefined'
    && Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  const recognitionSupported = typeof window !== 'undefined'
    && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => () => {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.abort();
  }, []);

  function readAndAsk() {
    if (!allowed || !explanation || !speechSupported) return;
    const utterance = new window.SpeechSynthesisUtterance(
      `Repair explanation. ${explanation}. Do you approve this solution? Say exactly Approve or Reject.`,
    );
    utterance.lang = 'en-US';
    utterance.onend = () => {
      setState('ready');
      setMessage('Explanation read. Click “Start voice answer”, then say exactly “Approve” or “Reject”.');
    };
    utterance.onerror = () => {
      setState('idle');
      setMessage('Speech playback failed. You can still use the manual buttons.');
    };
    window.speechSynthesis.cancel();
    setMessage('Reading the repair explanation…');
    setState('speaking');
    window.speechSynthesis.speak(utterance);
  }

  function startListening() {
    if (!allowed || !recognitionSupported) return;
    try {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      const recognition = new Recognition();
      recognition.lang = 'en-US';
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        const decision = parseVoiceDecision(transcript);
        if (!decision) {
          setState('idle');
          setMessage('Response unclear; ignored. Say exactly “Approve” or “Reject”, or use the manual buttons.');
          return;
        }
        if (!allowed) return;
        setState('idle');
        setMessage(`“${decision === 'approve' ? 'Approve' : 'Reject'}” heard. Confirm the decision below.`);
        onDecisionIntent(decision);
      };
      recognition.onerror = (event) => {
        setState('idle');
        setMessage(event.error === 'not-allowed'
          ? 'Microphone permission was denied. Use the manual buttons.'
          : 'Voice recognition failed. Use the manual buttons.');
      };
      recognition.onend = () => {
        recognitionRef.current = null;
        setState((current) => current === 'listening' ? 'idle' : current);
      };
      recognitionRef.current = recognition;
      recognition.start();
      setState('listening');
      setMessage('Listening for exactly “Approve” or “Reject”…');
    } catch {
      recognitionRef.current = null;
      setState('idle');
      setMessage('Voice recognition could not start. Use the manual buttons.');
    }
  }

  return (
    <div className="voice-review">
      <div className="voice-explanation"><strong>Repair explanation</strong><p>{explanation || 'No repair explanation was supplied.'}</p></div>
      <div className="voice-controls">
        <button type="button" className="button button-secondary" disabled={!allowed || !explanation || !speechSupported || state === 'speaking' || state === 'listening'} onClick={readAndAsk}>Read and ask</button>
        {state === 'ready' && (
          <button type="button" className="button button-secondary" disabled={!allowed || !recognitionSupported} onClick={startListening}>Start voice answer</button>
        )}
        {state === 'listening' && <button type="button" className="button button-quiet" onClick={() => recognitionRef.current?.abort()}>Stop listening</button>}
        <span role="status">{message || (!allowed
          ? 'Voice review is disabled until the tests and security gate pass.'
          : !explanation
            ? 'Voice review is disabled because no repair explanation was supplied.'
          : !speechSupported || !recognitionSupported
            ? 'Voice review is not supported by this browser.'
            : '')}</span>
      </div>
    </div>
  );
}

export default function ActionBar({
  selected,
  canTrigger,
  tokenReady,
  backendState,
  socketReady,
  backendBusy,
  requestBusy,
  prUrl,
  repairExplanation,
  reviewAllowed,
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

  function requestDecision(action, fromVoice = false) {
    const approving = action === 'approve';
    setConfirmation({
      action,
      title: approving ? 'Approve and merge?' : 'Reject this repair?',
      confirmLabel: approving ? 'Approve and merge' : 'Reject and close',
      tone: approving ? 'approve' : 'danger',
      message: `${fromVoice ? `Voice selected ${approving ? 'Approve' : 'Reject'}. ` : ''}${approving
        ? 'Review the pull request and confirm to send approval to the backend; this may merge it.'
        : 'Confirm to send rejection to the backend and close the GitHub pull request.'}`,
    });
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
          <VoiceReview explanation={repairExplanation} allowed={reviewAllowed} onDecisionIntent={(action) => requestDecision(action, true)} />
          <div className="pr-buttons">
            <button type="button" className="button button-secondary" disabled={decisionBusy || requestBusy} onClick={() => requestDecision('reject')}>Reject</button>
            <button type="button" className="button button-success" disabled={!reviewAllowed || decisionBusy || requestBusy} onClick={() => requestDecision('approve')}>Approve and merge</button>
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
