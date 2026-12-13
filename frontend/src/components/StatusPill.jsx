const labels = {
  success: 'Passed',
  error: 'Blocked',
  running: 'Running',
  pending: 'Waiting',
  connected: 'Connected',
  connecting: 'Connecting',
  disconnected: 'Disconnected',
  paused: 'Offline replay',
  error_connection: 'Connection error',
  failed: 'Failed',
  noop: 'No change',
  simulation: 'Simulated',
  recorded: 'Recorded run',
};

export default function StatusPill({ status = 'pending', children, dot = true }) {
  const label = children || labels[status] || status;
  return (
    <span className={'status-pill status-' + status}>
      {dot && <span className="status-dot" />}
      {label}
    </span>
  );
}
