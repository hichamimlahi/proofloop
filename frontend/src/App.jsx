import { useCallback, useEffect, useMemo, useState } from 'react';
import { API_URL, setDemoToken as configureDemoToken, approve, getHealth, getRuns, reject, trigger } from './api';
import { MOCK_RUN } from './mock';
import { canReviewRepair, formatDuration, formatTimestamp, latestEvent } from './lib/runData';
import { useRunEvents } from './useRunEvents';
import ActionBar from './components/ActionBar';
import AttemptPanel from './components/AttemptPanel';
import EvidencePanel from './components/EvidencePanel';
import HistoryPanel, { MetricsOverview } from './components/HistoryPanel';
import Icon from './components/Icon';
import IncidentSelector, { SCENARIOS } from './components/IncidentSelector';
import StatusPill from './components/StatusPill';
import Timeline from './components/Timeline';
import VerificationPanel from './components/VerificationPanel';

const INITIAL_HEALTH = { ok: false, busy: false, loading: true, error: '' };

function LatestRunCard({ runId, scenario, events, busy, simulated }) {
  const last = events[events.length - 1];
  const started = events[0]?.timestamp;
  const ended = last?.timestamp;
  const seconds = started && ended ? (new Date(ended) - new Date(started)) / 1000 : null;
  const label = SCENARIOS.find((item) => item.id === scenario)?.label || scenario || 'No incident selected';
  const status = !events.length ? 'pending' : busy ? 'running' : last?.step === 'pr_opened' ? 'success' : last?.step === 'failed' ? 'error' : last?.status === 'error' ? 'error' : 'running';

  return (
    <section className="run-summary" aria-label="Current run summary">
      <div className="summary-main">
        <div className="summary-icon"><Icon name="activity" size={20} /></div>
        <div className="summary-copy">
          <span className="eyebrow">{simulated ? 'Offline replay' : 'Current run'}</span>
          <strong>{events.length ? label : 'Ready to investigate'}</strong>
          <span className="summary-id">{runId || 'Select a scenario to begin'}</span>
        </div>
      </div>
      <div className="summary-stat">
        <span>Attempts</span>
        <strong>{Math.max(0, ...events.map((event) => Number(event.attempt) || 0))}<small> / {last?.maxAttempts || 3}</small></strong>
      </div>
      <div className="summary-stat">
        <span>Elapsed</span>
        <strong>{formatDuration(seconds)}</strong>
      </div>
      <div className="summary-status"><StatusPill status={status} /></div>
    </section>
  );
}

function ConnectionBanner({ mode, replayKind, backendOnline, backendLoading }) {
  if (mode === 'replay' && replayKind === 'simulation') {
    return (
      <div className="notice-banner notice-simulation" role="status">
        <span className="notice-icon"><Icon name="spark" size={17} /></span>
        <div><strong>SIMULATED REPLAY</strong><span>Illustrative events only. No tests, Docker build, Security Gate, or GitHub action ran.</span></div>
      </div>
    );
  }
  if (mode === 'replay' && replayKind === 'ready') {
    return (
      <div className="notice-banner notice-recorded" role="status">
        <span className="notice-icon"><Icon name="history" size={17} /></span>
        <div><strong>OFFLINE REPLAY MODE</strong><span>Pick a captured run or play the marked simulation below.</span></div>
      </div>
    );
  }
  if (mode === 'replay') {
    return (
      <div className="notice-banner notice-recorded" role="status">
        <span className="notice-icon"><Icon name="history" size={17} /></span>
        <div><strong>RECORDED RUN REPLAY</strong><span>Showing captured backend events. Replay does not rerun checks or change a pull request.</span></div>
      </div>
    );
  }
  if (!backendOnline && !backendLoading) {
    return (
      <div className="notice-banner notice-warning" role="status">
        <span className="notice-icon"><Icon name="warning" size={17} /></span>
        <div><strong>Backend connection unavailable</strong><span>Live actions need the backend. Offline replay remains available.</span></div>
      </div>
    );
  }
  return null;
}

function ReplayControls({ runs, onReplayMock, onReplayRun, onBackToLive }) {
  const recorded = [...runs].filter((run) => Array.isArray(run.events) && run.events.length).reverse().slice(0, 4);
  return (
    <section className="replay-controls panel">
      <div className="replay-copy">
        <div className="eyebrow">A dependable plan B</div>
        <h2>Replay without a backend</h2>
        <p>Choose a recorded run or play the built-in simulation. The simulation is visibly marked and is never counted as verification.</p>
      </div>
      <div className="replay-actions">
        <button type="button" className="button button-primary" onClick={onReplayMock}><Icon name="play" size={16} /> Play simulated sample</button>
        {recorded.map((run) => (
          <button type="button" className="button button-secondary replay-run-button" key={run.runId} onClick={() => onReplayRun(run)}>
            <Icon name="history" size={15} /> Replay {run.scenario} · {run.status}
          </button>
        ))}
        <button type="button" className="button button-quiet" onClick={onBackToLive}>Back to live</button>
      </div>
    </section>
  );
}

function Toast({ item, onDismiss }) {
  if (!item) return null;
  return (
    <div className={'toast toast-' + item.kind} role={item.kind === 'error' ? 'alert' : 'status'}>
      <span>{item.kind === 'error' ? <Icon name="warning" size={17} /> : <Icon name="check" size={17} />}</span>
      <p>{item.message}</p>
      <button type="button" aria-label="Dismiss notification" onClick={onDismiss}>×</button>
    </div>
  );
}

export default function App() {
  const [mode, setMode] = useState('live');
  const [view, setView] = useState('dashboard');
  const [scenario, setScenario] = useState('bug-app');
  const [health, setHealth] = useState(INITIAL_HEALTH);
  const [runs, setRuns] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [demoTokenInput, setDemoTokenInput] = useState('');
  const [tokenReady, setTokenReady] = useState(false);
  const [replayKind, setReplayKind] = useState('recorded');
  const [toast, setToast] = useState(null);
  const [prDecision, setPrDecision] = useState('');
  const [lastReplayLabel, setLastReplayLabel] = useState('');
  const { runId, events, socketState, replay, clear } = useRunEvents({ enabled: mode === 'live' && tokenReady, tokenReady });
  const latest = events[events.length - 1];
  const simulated = mode === 'replay' && replayKind === 'simulation';
  const isRunning = mode === 'live' && (health.busy || Boolean(latest && latest.step !== 'pr_opened' && latest.step !== 'failed'));
  const activeScenario = useMemo(() => {
    const saved = runs.find((run) => run.runId === runId);
    return saved?.scenario || scenario;
  }, [runId, runs, scenario]);
  const prUrl = mode === 'live' && !prDecision
    ? [...events].reverse().find((event) => event.prUrl)?.prUrl || ''
    : '';
  const prOpenedEvent = latestEvent(events, (event) => event.step === 'pr_opened');
  const reviewAllowed = canReviewRepair(events, prUrl, mode);
  const connection = health.ok
    ? { status: socketState === 'connected' ? 'connected' : socketState === 'error' ? 'error_connection' : socketState, label: socketState === 'connected' ? 'Live stream connected' : 'Backend is reachable' }
    : { status: health.loading ? 'connecting' : 'disconnected', label: health.loading ? 'Checking backend' : 'Backend offline' };
  if (mode === 'replay') {
    connection.status = 'paused';
    connection.label = 'Socket paused for replay';
  }

  const refreshBackend = useCallback(async () => {
    const [healthResult, runsResult] = await Promise.allSettled([getHealth(), tokenReady ? getRuns() : Promise.resolve([])]);
    if (healthResult.status === 'fulfilled') {
      setHealth({ ...healthResult.value, ok: true, loading: false, error: '' });
    } else {
      setHealth({ ok: false, busy: false, loading: false, error: healthResult.reason?.message || 'Backend unavailable.' });
    }
    if (tokenReady && runsResult.status === 'fulfilled') {
      setRuns(runsResult.value);
      setHistoryError('');
    } else if (!tokenReady) {
      setRuns([]);
      setHistoryError('');
    } else {
      setHistoryError(runsResult.reason?.message || 'Run history is unavailable.');
    }
  }, [tokenReady]);

  useEffect(() => {
    if (mode !== 'live') return undefined;
    refreshBackend();
    const timer = window.setInterval(refreshBackend, 12000);
    return () => window.clearInterval(timer);
  }, [mode, refreshBackend]);

  useEffect(() => {
    if (latest?.step === 'pr_opened' || latest?.step === 'failed') refreshBackend();
  }, [latest?.step, refreshBackend]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 6500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function switchMode(nextMode) {
    if (nextMode === mode) return;
    clear();
    setPrDecision('');
    setReplayKind(nextMode === 'replay' ? 'ready' : 'recorded');
    setLastReplayLabel('');
    setMode(nextMode);
    setView('dashboard');
  }

  function replaySimulation() {
    setReplayKind('simulation');
    setLastReplayLabel('Built-in security scenario');
    setScenario('bug-security');
    setPrDecision('');
    setMode('replay');
    setView('dashboard');
    replay(MOCK_RUN, { speed: 3 });
  }

  function replayRecorded(run) {
    setReplayKind('recorded');
    setLastReplayLabel(run.runId);
    setScenario(run.scenario || 'bug-app');
    setPrDecision('');
    setMode('replay');
    setView('dashboard');
    replay(run.events, { speed: 3 });
  }

  function connectDemoToken(event) {
    event.preventDefault();
    const value = demoTokenInput.trim();
    if (value.length < 32) {
      setToast({ kind: 'error', message: 'The demo token must contain at least 32 characters.' });
      return;
    }
    configureDemoToken(value);
    setTokenReady(true);
    setDemoTokenInput('');
    setToast({ kind: 'success', message: 'Private demo session connected. The token stays in memory only.' });
  }

  function disconnectDemoToken() {
    configureDemoToken('');
    setTokenReady(false);
    setDemoTokenInput('');
    setRuns([]);
    setPrDecision('');
    clear();
    setToast({ kind: 'success', message: 'Demo session disconnected.' });
  }

  async function handleTrigger(selectedScenario) {
    if (!tokenReady || !health.ok || requestBusy || health.busy) return;
    setRequestBusy(true);
    clear();
    setPrDecision('');
    setMode('live');
    setToast(null);
    const result = await trigger(selectedScenario);
    setRequestBusy(false);
    if (result.status === 202 && result.data?.runId) {
      setScenario(selectedScenario);
      setToast({ kind: 'success', message: 'Repair run started: ' + result.data.runId });
      refreshBackend();
      return;
    }
    if (result.status === 401) {
      setToast({ kind: 'error', message: 'Backend rejected the demo token. Check the token and reconnect.' });
    } else if (result.status === 409) {
      setToast({ kind: 'error', message: 'Another repair is already running. Wait for it to finish.' });
      refreshBackend();
    } else if (result.status === 400) {
      setToast({ kind: 'error', message: 'The backend rejected this scenario. Check the scenario contract.' });
    } else {
      setToast({ kind: 'error', message: result.data?.error || 'The trigger request could not reach the backend.' });
      refreshBackend();
    }
  }

  async function handleDecision(action) {
    if (!prUrl) return false;
    const result = action === 'approve' ? await approve(prUrl) : await reject(prUrl);
    if (result.ok) {
      const message = action === 'approve'
        ? 'Approval accepted by the backend; the pull request was merged.'
        : 'Rejection accepted by the backend; the pull request was closed.';
      setPrDecision(action);
      setToast({ kind: 'success', message });
      refreshBackend();
      return true;
    }
    setToast({
      kind: 'error',
      message: result.status === 401
        ? 'Backend rejected the demo token. Check the token and reconnect.'
        : result.data?.error || 'The pull request decision failed.',
    });
    return false;
  }

  function replayFromHistory(run) {
    replayRecorded(run);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="ProofLoop dashboard">
          <span className="brand-mark"><span /></span>
          <span className="brand-name">ProofLoop<small>REPAIR CONTROL</small></span>
        </a>
        <nav className="primary-nav" aria-label="Main navigation">
          <button type="button" className={view === 'dashboard' ? 'nav-link active' : 'nav-link'} onClick={() => setView('dashboard')}><Icon name="activity" size={16} /> Run console</button>
          <button type="button" className={view === 'history' ? 'nav-link active' : 'nav-link'} onClick={() => setView('history')}><Icon name="history" size={16} /> History &amp; metrics</button>
          <a className="nav-link pitch-link" href="/pitch.html"><Icon name="play" size={15} /> Pitch deck <Icon name="external" size={13} /></a>
        </nav>
        <div className="topbar-right">
          <div className="connection-status">
            <span className={'connection-light light-' + connection.status} />
            <span>{connection.label}</span>
          </div>
          <div className="mode-toggle" role="group" aria-label="Dashboard mode">
            <button type="button" className={mode === 'live' ? 'selected' : ''} onClick={() => switchMode('live')}><span className="live-indicator" />Live</button>
            <button type="button" className={mode === 'replay' ? 'selected' : ''} onClick={() => switchMode('replay')}><Icon name="history" size={14} />Replay</button>
          </div>
        </div>
      </header>

      <main className="main-content">
        <section className="hero-row">
          <div className="hero-copy">
            <div className="hero-eyebrow"><span className="eyebrow-line" /> HUMAN-IN-THE-LOOP CI REPAIR</div>
            <h1>AI repair.<br /><em>Proof first.</em></h1>
            <p>ProofLoop reproduces a CI failure, repairs it in a controlled loop, and asks a human to review the pull request.</p>
            <div className="hero-tags"><span><Icon name="shield" size={14} /> Isolated checks</span><span><Icon name="github" size={14} /> Human review</span><span><Icon name="activity" size={14} /> Live evidence</span></div>
          </div>
          <div className="hero-visual" aria-hidden="true">
            <div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="orbit orbit-three" />
            <div className="hero-core"><span className="core-ring"><Icon name="spark" size={27} /></span><strong>ProofLoop</strong><small>NO PROOF, NO PR</small></div>
            <div className="orbit-node node-agent"><Icon name="spark" size={16} /><span>Codex</span></div>
            <div className="orbit-node node-sandbox"><Icon name="terminal" size={16} /><span>Sandbox</span></div>
            <div className="orbit-node node-gate"><Icon name="shield" size={16} /><span>Gate</span></div>
            <div className="orbit-node node-human"><Icon name="github" size={16} /><span>Human</span></div>
          </div>
        </section>

        <ConnectionBanner mode={mode} replayKind={replayKind} backendOnline={health.ok} backendLoading={health.loading} />
        {mode === 'live' && (
          <section className="token-panel" aria-label="Backend access">
            {!tokenReady ? (
              <form className="token-form" onSubmit={connectDemoToken}>
                <label htmlFor="demo-token">Private demo token</label>
                <input
                  id="demo-token"
                  type="password"
                  autoComplete="new-password"
                  spellCheck="false"
                  value={demoTokenInput}
                  onChange={(event) => setDemoTokenInput(event.target.value)}
                  placeholder="Paste the backend DEMO_TOKEN"
                  aria-describedby="demo-token-help"
                />
                <button className="button button-secondary" type="submit">Connect</button>
                <span id="demo-token-help">Used for this page session only; never saved or included in the frontend build.</span>
              </form>
            ) : (
              <div className="token-connected">
                <span><span className="connection-light light-connected" /> Private demo session connected</span>
                <button className="button button-quiet" type="button" onClick={disconnectDemoToken}>Disconnect</button>
              </div>
            )}
          </section>
        )}
        <Toast item={toast} onDismiss={() => setToast(null)} />

        {view === 'dashboard' ? (
          <>
            {mode === 'replay' && (
              <ReplayControls
                runs={runs}
                onReplayMock={replaySimulation}
                onReplayRun={replayRecorded}
                onBackToLive={() => switchMode('live')}
              />
            )}
            {mode === 'live' && (
              <>
                <IncidentSelector selected={scenario} onSelect={setScenario} disabled={isRunning || requestBusy} />
                <ActionBar
                  selected={scenario}
                  canTrigger={Boolean(health.ok && socketState === 'connected' && tokenReady && !health.busy && !isRunning)}
                  tokenReady={tokenReady}
                  backendState={{ connected: health.ok, baseUrl: API_URL }}
                  socketReady={socketState === 'connected'}
                  backendBusy={Boolean(health.busy || isRunning)}
                  requestBusy={requestBusy}
                  prUrl={prUrl}
                  repairExplanation={prOpenedEvent?.explanation || ''}
                  reviewAllowed={reviewAllowed}
                  mode={mode}
                  onTrigger={handleTrigger}
                  onDecision={handleDecision}
                />
              </>
            )}

            <LatestRunCard
              runId={runId || (mode === 'replay' ? lastReplayLabel : '')}
              scenario={activeScenario}
              events={events}
              busy={isRunning}
              simulated={simulated}
            />

            <div className="dashboard-grid dashboard-top-grid">
              <Timeline events={events} />
              <EvidencePanel events={events} simulated={simulated} />
            </div>
            <div className="dashboard-grid dashboard-bottom-grid">
              <AttemptPanel events={events} maxAttempts={latest?.maxAttempts || 3} />
              <VerificationPanel events={events} simulated={simulated} />
            </div>
            {mode === 'replay' && runs.length > 0 && (
              <HistoryPanel runs={runs} onReplay={replayFromHistory} />
            )}
          </>
        ) : (
          <>
            <MetricsOverview runs={runs} />
            <HistoryPanel runs={runs} onReplay={replayFromHistory} />
            {historyError && <div className="history-error">{historyError}</div>}
          </>
        )}

        <footer className="app-footer">
          <div className="footer-brand"><span className="brand-mark brand-mark-small"><span /></span><span>ProofLoop</span></div>
          <span>Break the failure loop. No proof, no PR.</span>
          <span className="footer-api">API <code>{API_URL}</code></span>
          <span className="footer-copy">Human review always required</span>
        </footer>
      </main>
    </div>
  );
}
