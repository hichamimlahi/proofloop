import Icon from './Icon';

export const SCENARIOS = [
  {
    id: 'bug-app',
    number: '01',
    label: 'Application failure',
    description: 'A regression breaks unit tests in the application.',
    signal: '2 failing tests',
    icon: 'code',
  },
  {
    id: 'bug-docker',
    number: '02',
    label: 'Docker build failure',
    description: 'A broken Dockerfile prevents the image from building.',
    signal: 'Build exit 10',
    icon: 'terminal',
  },
  {
    id: 'bug-security',
    number: '03',
    label: 'Security gate',
    description: 'A repair must also satisfy the non-root user rule.',
    signal: 'Gate exit 40',
    icon: 'shield',
  },
];

export default function IncidentSelector({ selected, onSelect, disabled }) {
  return (
    <section className="incident-section" aria-labelledby="incident-title">
      <div className="section-heading">
        <div>
          <div className="eyebrow">Choose a failure mode</div>
          <h2 id="incident-title">Select an incident</h2>
        </div>
        <span className="section-note">Three prepared demo scenarios</span>
      </div>
      <div className="incident-grid">
        {SCENARIOS.map((scenario) => (
          <button
            type="button"
            className={'incident-card' + (selected === scenario.id ? ' selected' : '')}
            aria-pressed={selected === scenario.id}
            key={scenario.id}
            disabled={disabled}
            onClick={() => onSelect(scenario.id)}
          >
            <span className="incident-topline">
              <span className="incident-number">{scenario.number}</span>
              <Icon name={scenario.icon} size={18} />
            </span>
            <span className="incident-title">{scenario.label}</span>
            <span className="incident-description">{scenario.description}</span>
            <span className="incident-signal">{scenario.signal}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
