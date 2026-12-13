import Icon from './Icon';

export default function MetricCard({ label, value, note, icon, target, state = 'measured' }) {
  return (
    <article className="metric-card">
      <div className="metric-top">
        <span className="metric-icon"><Icon name={icon} size={17} /></span>
        <span className={'metric-state metric-' + state}>{state === 'measured' ? 'Observed' : 'Target'}</span>
      </div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      <div className="metric-note">{note}</div>
      {target && <div className="metric-target">Target: {target}</div>}
    </article>
  );
}
