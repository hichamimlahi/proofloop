import { useEffect, useRef } from 'react';
import Icon from './Icon';

export default function ConfirmDialog({ open, title, message, confirmLabel, tone = 'danger', busy, onConfirm, onClose }) {
  const cancelRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    cancelRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose, open]);

  if (!open) return null;
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
        <div className={'confirm-icon confirm-' + tone}><Icon name={tone === 'approve' ? 'check' : 'warning'} size={21} /></div>
        <div className="eyebrow">Human decision</div>
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-message">{message}</p>
        <div className="dialog-actions">
          <button type="button" className="button button-secondary" ref={cancelRef} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={'button ' + (tone === 'approve' ? 'button-success' : 'button-danger')} onClick={onConfirm} disabled={busy}>
            {busy ? 'Sending decision…' : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
