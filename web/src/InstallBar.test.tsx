// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallBar } from './InstallBar';

const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const TEXT = 'Add Pillena to your Home Screen';
const phone = (userAgent: string) => vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
/** Chrome's event, with its prompt() watched. */
function chromeOffersInstall() {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => ({ outcome: 'accepted' })) });
  act(() => void window.dispatchEvent(event));
  return event;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  act(() => void window.dispatchEvent(new Event('appinstalled'))); // forget Chrome's event
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('InstallBar', () => {
  it('Android: shows only after Chrome offers the install; Add opens the install box of Chrome, once', async () => {
    phone(ANDROID);
    render(<InstallBar />);
    expect(screen.queryByText(TEXT)).toBeNull();
    const event = chromeOffersInstall();
    expect(event.defaultPrevented).toBe(true);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add' }));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(TEXT)).toBeNull(); // the event works only once
  });

  it('Android: an offer that came before sign-in is not lost', () => {
    phone(ANDROID);
    chromeOffersInstall();
    render(<InstallBar />);
    expect(screen.getByText(TEXT)).toBeInTheDocument();
  });

  it('iPhone: Add opens and closes the guide', async () => {
    phone(IPHONE);
    render(<InstallBar />);
    const user = userEvent.setup();
    expect(screen.queryByRole('list')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('list')).toHaveTextContent('Add to Home Screen');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('✕ closes the bar, and it stays closed on this phone', async () => {
    phone(IPHONE);
    const first = render(<InstallBar />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(TEXT)).toBeNull();
    first.unmount();
    render(<InstallBar />);
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('is hidden when Pillena is opened from the Home Screen', () => {
    phone(IPHONE);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }));
    render(<InstallBar />);
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('is hidden on a computer, which keeps the install button of Chrome, and in Chrome on iPhone', () => {
    phone(DESKTOP);
    const { unmount } = render(<InstallBar />);
    expect(chromeOffersInstall().defaultPrevented).toBe(false);
    expect(screen.queryByText(TEXT)).toBeNull();
    unmount();
    phone(IPHONE_CHROME);
    render(<InstallBar />);
    expect(screen.queryByText(TEXT)).toBeNull();
  });
});
