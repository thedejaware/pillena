import { useState, useSyncExternalStore } from 'react';
import { Icon } from './Icon';

/** Chrome's event that opens its own install box. Not in TypeScript's DOM types. */
type InstallOffer = Event & { prompt(): Promise<unknown> };

const CLOSED_KEY = 'pillena-install-bar-closed';

const isAndroidPhone = () => /Android.*Mobile/.test(navigator.userAgent);
/** Safari only: Chrome, Firefox and Edge on iPhone, and browsers inside other apps, have other menus. */
const isIphoneSafari = () => /iPhone.*Version\/.*Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|GSA|OPT\//.test(navigator.userAgent);
/** Opened from the Home Screen, not in a browser tab. The second check is for older iPhones. */
const isInstalled = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

// Chrome sends the event once, often before sign-in, so listen from the start and keep it.
let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();
function setOffer(next: InstallOffer | null) {
  offer = next;
  listeners.forEach((tell) => tell());
}
function subscribe(tell: () => void) {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}
window.addEventListener('beforeinstallprompt', (event) => {
  if (!isAndroidPhone()) return; // a computer keeps Chrome's own install button
  event.preventDefault(); // our bar instead of Chrome's
  setOffer(event as InstallOffer);
});
window.addEventListener('appinstalled', () => setOffer(null));

function wasClosed(): boolean {
  try {
    return localStorage.getItem(CLOSED_KEY) !== null;
  } catch {
    return false; // storage is blocked: the bar comes back on the next visit
  }
}

/** "Add Pillena to your Home Screen", on phones, in the logged-in app. */
export function InstallBar() {
  const installOffer = useSyncExternalStore(subscribe, () => offer);
  const [closed, setClosed] = useState(wasClosed);
  const [guideOpen, setGuideOpen] = useState(false);
  const iphone = isIphoneSafari();

  if (closed || isInstalled() || !(iphone || installOffer)) return null;

  const add = () => {
    if (!installOffer) return setGuideOpen(!guideOpen);
    void installOffer.prompt().catch(() => {});
    setOffer(null); // the event works only once
  };
  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(CLOSED_KEY, '1');
    } catch {
      // storage is blocked: closed for this visit only
    }
  };

  return (
    <aside className="install" aria-label="Add to Home Screen">
      <div className="row">
        <p className="grow">Add Pillena to your Home Screen</p>
        <button type="button" className="set-small" aria-expanded={iphone ? guideOpen : undefined} onClick={add}>
          Add
        </button>
        <button type="button" className="link install-close" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {iphone && guideOpen && (
        <div className="install-guide">
          <ol>
            <li>
              Tap <strong>⋯</strong> in Safari, then <strong>Share</strong>.
            </li>
            <li>
              Scroll down and tap <strong>Add to Home Screen</strong>.
            </li>
            <li>
              Leave <strong>Open as Web App</strong> on, and tap <strong>Add</strong>.
            </li>
          </ol>
          <p className="hint">No ⋯ button? Tap the Share button in Safari. The first time you open Pillena from the Home Screen, sign in again.</p>
        </div>
      )}
    </aside>
  );
}
