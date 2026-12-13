import { useEffect, useRef, useState } from 'react';
import { SCENARIOS } from './IncidentSelector';
import ConfirmDialog from './ConfirmDialog';
import Icon from './Icon';
import { buildSpokenExplanation, parseVoiceDecision } from '../lib/runData';

function VoiceReview({ explanation, allowed, prUrl, onDecision }) {
  const [state, setState] = useState('idle');
  const [message, setMessage] = useState('');
  const recognitionRef = useRef(null);
  const startedForPrRef = useRef('');
  const onDecisionRef = useRef(onDecision);

  useEffect(() => { onDecisionRef.current = onDecision; }, [onDecision]);

  useEffect(() => {
    if (!prUrl || !allowed) {
      if (prUrl && !allowed) setMessage('Voice decision disabled until tests and the security gate pass.');
      return undefined;
    }
    if (!explanation) {
      setMessage('Voice decision unavailable because no repair explanation was supplied.');
      return undefined;
    }
    if (startedForPrRef.current === prUrl) return undefined;

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !Recognition) {
      setMessage('Automatic voice review is not supported by this browser. Use the manual review buttons.');
      return undefined;
    }

    let recognition = null;
    let listenTimer = null;
    let startTimer = null;
    let speechStarted = false;
    let resultReceived = false;
    let recognitionError = false;
    let decisionSubmitted = false;
    const summary = buildSpokenExplanation(explanation);
    if (!summary) {
      setMessage('Voice decision unavailable because no repair explanation was supplied.');
      return undefined;
    }
    const utterance = new window.SpeechSynthesisUtterance(
      `Repair summary. ${summary}. The sandbox tests and security checks passed. Do you approve this pull request? Say exactly Approve or Reject.`,
    );
    const voices = window.speechSynthesis.getVoices();
    const voice = voices.find((item) => /^en([_-]|$)/i.test(item.lang)) || voices[0];
    utterance.lang = voice?.lang || 'en-US';
    if (voice) utterance.voice = voice;
    utterance.onend = () => {
      setState('listening');
      setMessage('Explanation read. Listening for exactly “Approve” or “Reject”…');
      // A short pause prevents the microphone from transcribing the end of the spoken question.
      listenTimer = window.setTimeout(() => {
        try {
          recognition = new Recognition();
          recognition.lang = 'en-US';
          recognition.continuous = false;
          recognition.interimResults = false;
          recognition.maxAlternatives = 1;
          recognitionRef.current = recognition;
          recognition.onresult = (event) => {
            if (decisionSubmitted) return;
            resultReceived = true;
            const transcript = event.results?.[0]?.[0]?.transcript || '';
            const decision = parseVoiceDecision(transcript);
            if (!decision) {
              setState('idle');
              setMessage('Ambiguous response ignored. Use the manual review buttons or start another review.');
              return;
            }
            decisionSubmitted = true;
            setState('submitting');
            setMessage(`“${decision === 'approve' ? 'Approve' : 'Reject'}” heard. Sending the decision…`);
            Promise.resolve(onDecisionRef.current(decision)).then((ok) => {
              setState(ok ? 'done' : 'error');
              setMessage(ok
                ? decision === 'approve' ? 'Approval sent; the pull request was merged.' : 'Rejection sent; the pull request was closed.'
                : 'The decision failed. Use the manual review buttons to retry.');
            }).catch(() => {
              setState('error');
              setMessage('The decision failed. Use the manual review buttons to retry.');
            });
          };
          recognition.onerror = (event) => {
            recognitionError = true;
            setState('error');
            setMessage(event.error === 'not-allowed'
              ? 'Microphone permission is required. Allow it in the browser, then use the manual review buttons.'
              : 'Voice recognition failed. Use the manual review buttons.');
          };
          recognition.onend = () => {
            recognitionRef.current = null;
            if (!resultReceived && !recognitionError) {
              setState('idle');
              setMessage('No clear voice response received. Use the manual review buttons.');
            }
          };
          recognition.start();
        } catch {
          recognitionRef.current = null;
          setState('error');
          setMessage('Voice recognition could not start. Allow microphone access or use the manual buttons.');
        }
      }, 800);
    };
    utterance.onerror = (event) => {
      setState('error');
      setMessage('Speech playback failed (' + (event?.error || 'unknown error') + '). Use the manual review buttons.');
    };
    // Defer until after React StrictMode's development setup/cleanup probe.
    startTimer = window.setTimeout(() => {
      if (startedForPrRef.current === prUrl) return;
      startedForPrRef.current = prUrl;
      speechStarted = true;
      setState('speaking');
      setMessage('Reading the repair explanation aloud…');
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    }, 0);

    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(listenTimer);
      if (speechStarted) window.speechSynthesis.cancel();
      recognition?.abort();
      recognitionRef.current = null;
    };
  }, [allowed, explanation, prUrl]);

  return (
    <div className="voice-review">
      <div className="voice-explanation"><strong>Repair summary</strong><p>{buildSpokenExplanation(explanation) || 'No repair explanation was supplied.'}</p></div>
      <div className="voice-controls">
        <span role="status">{message || (state === 'listening' ? 'Listening…' : 'Voice review starts automatically when the verified pull request is ready.')}</span>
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

  function requestDecision(action) {
    const approving = action === 'approve';
    setConfirmation({
      action,
      title: approving ? 'Approve and merge?' : 'Reject this repair?',
      confirmLabel: approving ? 'Approve and merge' : 'Reject and close',
      tone: approving ? 'approve' : 'danger',
      message: `${approving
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
          <VoiceReview explanation={repairExplanation} allowed={reviewAllowed} prUrl={prUrl} onDecision={onDecision} />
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
