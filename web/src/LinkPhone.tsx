import { useState } from 'react';
import { messageOf, type Api } from './api';
import type { AlertContact, LinkInfo, Person } from './types';

type Channel = 'telegram' | 'whatsapp';
export const CHANNEL_NAME: Record<Channel, string> = { telegram: 'Telegram', whatsapp: 'WhatsApp' };

/** Where this person or contact gets messages; null = not linked. */
export function linkedChannel(row: Pick<Person | AlertContact, 'telegramChatId' | 'whatsappLinked'>): Channel | null {
  if (row.telegramChatId !== null) return 'telegram';
  return row.whatsappLinked ? 'whatsapp' : null;
}

/** "Telegram linked", "WhatsApp linked" or "Not linked". */
export function LinkState({ row }: { row: Parameters<typeof linkedChannel>[0] }) {
  const channel = linkedChannel(row);
  return <span className="muted">{channel ? `${CHANNEL_NAME[channel]} linked` : 'Not linked'}</span>;
}

interface Props {
  api: Api;
  path: string;
  linked: Channel | null;
  /** True when the server has WhatsApp on: then there is a choice. */
  whatsapp?: boolean;
  /** Shown under the choice. */
  note?: string;
}

/** Link buttons. Shows the one-time link (t.me or wa.me) with a Copy button. */
export function LinkPhone({ api, path, linked, whatsapp = false, note }: Props) {
  const [link, setLink] = useState<(LinkInfo & { channel: Channel }) | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function make(channel: Channel) {
    setError('');
    setCopied(false);
    try {
      setLink({ ...(whatsapp ? await api.post<LinkInfo>(path, { channel }) : await api.post<LinkInfo>(path)), channel });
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

  const button = (channel: Channel) => (
    <button type="button" className="secondary" onClick={() => void make(channel)}>
      {`Link ${CHANNEL_NAME[channel]}${linked === channel ? ' again' : ''}`}
    </button>
  );

  return (
    <div className="stack">
      {whatsapp ? (
        <>
          <div className="row wrap">
            {button('whatsapp')}
            {button('telegram')}
          </div>
          {linked && <p className="hint">Only one at a time: a new link turns the old one off.</p>}
          {note && <p className="hint">{note}</p>}
        </>
      ) : (
        button('telegram')
      )}
      {link && (
        <div className="linkbox">
          <code>{link.url}</code>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </button>
            <span className="hint">valid 24 hours, works once</span>
          </div>
          {link.channel === 'whatsapp' && <p className="hint">They open the link in WhatsApp and press Send.</p>}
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
