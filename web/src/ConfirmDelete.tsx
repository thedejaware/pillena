import { useState, type ReactNode } from 'react';
import { messageOf } from './api';

/** The confirm box after Remove (a person) or Delete (a medicine). Same look as "Delete my account" in Settings. */
export function ConfirmDelete({ button, onConfirm, onCancel, children }: { button: string; onConfirm(): Promise<void>; onCancel(): void; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      {children}
      <button
        type="button"
        className="danger"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await onConfirm();
          } catch (e) {
            setError(messageOf(e));
            setBusy(false);
          }
        }}
      >
        {button}
      </button>
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
