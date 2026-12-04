import { useState } from 'react';
import { messageOf, type Api } from './api';
import type { LinkInfo } from './types';

/** "Link Telegram" button. Shows the one-time t.me link with a Copy button. */
export function LinkTelegram({ api, path, linked }: { api: Api; path: string; linked: boolean }) {
  const [link, setLink] = useState<LinkInfo | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function make() {
    setError('');
    setCopied(false);
    try {
      setLink(await api.post<LinkInfo>(path));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link!.url);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the link and copy it by hand.');
    }
  }

  return (
    <div className="stack">
      <button type="button" className="secondary" onClick={() => void make()}>
        {linked ? 'Link Telegram again' : 'Link Telegram'}
      </button>
      {link && (
        <div className="linkbox">
          <code>{link.url}</code>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </button>
            <span className="hint">valid 24 hours, works once</span>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
