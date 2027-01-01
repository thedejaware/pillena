// @vitest-environment jsdom
// WhatsApp on the website: shown only when the server says it is on.
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Alerts } from './Alerts';
import { App } from './App';
import type { Api } from './api';
import { People } from './People';
import { PersonDetail } from './PersonDetail';
import { EVENT_LABEL } from './plan';
import { Privacy } from './Privacy';
import { Settings } from './Settings';
import { Today } from './Today';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const base = { phone: '+971500000001', timezone: 'Asia/Dubai', active: true, callConsent: 'none', callConsentAt: null, callConsentAskedAt: null };
const people = [
  { ...base, id: 'p1', name: 'Wafa', telegramChatId: null, whatsappLinked: true },
  { ...base, id: 'p2', name: 'Tala', telegramChatId: 2, whatsappLinked: false, callConsent: 'yes' },
  { ...base, id: 'p3', name: 'Nora', telegramChatId: null, whatsappLinked: false },
];
const contacts = [
  { id: 'c1', name: 'Wafa', telegramChatId: null, whatsappLinked: true },
  { id: 'c2', name: 'Tala', telegramChatId: 2, whatsappLinked: false },
];
const account = (callMinutesPerMonth: number) => ({
  email: 'a@example.com',
  account: { id: 'a1', timezone: 'Asia/Dubai', callMinutesPerMonth, maxPeople: 5, plan: { id: 'x', name: 'Free', callsEnabled: callMinutesPerMonth > 0 } },
});
const schedule = {
  id: 's1',
  medicineId: 'm1',
  schedule: { kind: 'fixed', times: ['09:00'] },
  ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
  days: { kind: 'daily' },
  active: true,
};
const answers: Record<string, unknown> = {
  '/people': people,
  '/alert-contacts': contacts,
  '/usage': { callMinutesUsed: 0, callMinutesLimit: 0 },
  '/people/p1/medicines': [{ id: 'm1', personId: 'p1', nickname: 'vitamin', active: true }],
  '/people/p2/medicines': [{ id: 'm1', personId: 'p2', nickname: 'vitamin', active: true }],
  '/medicines/m1/schedules': [schedule],
};
function fakeApi(over: { post?: ReturnType<typeof vi.fn>; minutes?: number; extra?: Record<string, unknown> } = {}): Api {
  return {
    me: vi.fn(async () => account(over.minutes ?? 0)),
    get: vi.fn(async (path: string) => ({ ...answers, ...over.extra })[path]),
    post: over.post ?? vi.fn(async () => ({ url: 'https://wa.me/15550100000?text=Link', expiresAt: 'x' })),
    patch: vi.fn(),
    del: vi.fn(),
    peek: vi.fn(),
    forget: vi.fn(),
  } as unknown as Api;
}
const card = async (name: string) => within((await screen.findByText(name)).closest('.card') as HTMLElement);

describe('choosing WhatsApp or Telegram when linking', () => {
  it.each([
    ['a person', <People api={fakeApi()} whatsapp />, '/people/p3/link', 'Nora'],
    ['an alert contact', <Alerts api={fakeApi()} whatsapp />, '/alert-contacts/c2/link', 'Tala'],
  ] as [string, ReactElement<{ api: Api }>, string, string][])('%s: each button asks for its own link', async (_who, page, path, name) => {
    const post = page.props.api.post as ReturnType<typeof vi.fn>;
    render(page);
    const user = userEvent.setup();
    const c = await card(name);
    await user.click(c.getByRole('button', { name: 'Link WhatsApp' }));
    expect(post).toHaveBeenLastCalledWith(path, { channel: 'whatsapp' });
    expect(await c.findByText('https://wa.me/15550100000?text=Link')).toBeInTheDocument();
    expect(c.getByText('They open the link in WhatsApp and press Send.')).toBeInTheDocument();
    await user.click(c.getByRole('button', { name: /^Link Telegram/ }));
    expect(post).toHaveBeenLastCalledWith(path, { channel: 'telegram' });
    expect(c.queryByText('They open the link in WhatsApp and press Send.')).toBeNull();
  });

  it('shows where each one is linked, and that a new link turns the other off', async () => {
    render(<People api={fakeApi()} whatsapp />);
    const wafa = await card('Wafa');
    expect(wafa.getByText('WhatsApp linked')).toBeInTheDocument();
    expect(wafa.getByRole('button', { name: 'Link WhatsApp again' })).toBeInTheDocument();
    expect(wafa.getByRole('button', { name: 'Link Telegram' })).toBeInTheDocument();
    expect(wafa.getByText('Only one at a time: a new link turns the old one off.')).toBeInTheDocument();
    const tala = await card('Tala');
    expect(tala.getByText('Telegram linked')).toBeInTheDocument();
    expect(tala.getByRole('button', { name: 'Link Telegram again' })).toBeInTheDocument();
    const nora = await card('Nora');
    expect(nora.getByText('Not linked')).toBeInTheDocument();
    expect(nora.queryByText(/Only one at a time/)).toBeNull();
  });

  it('says before the choice that people on WhatsApp are never called; an alert contact does not read that', async () => {
    const first = render(<People api={fakeApi()} whatsapp />);
    for (const name of ['Nora', 'Tala']) expect((await card(name)).getByText('Pillena never calls people on WhatsApp.')).toBeInTheDocument();
    const wafa = await card('Wafa');
    expect(wafa.queryByRole('button', { name: 'Ask again' })).toBeNull();
    expect(wafa.queryByText(/Not on Telegram|Calls:/)).toBeNull();
    first.unmount();
    render(<Alerts api={fakeApi()} whatsapp />);
    await card('Tala');
    expect(screen.queryByText(/never calls/)).toBeNull();
  });

  it('remove names the WhatsApp link', async () => {
    render(<People api={fakeApi()} whatsapp />);
    const wafa = await card('Wafa');
    await userEvent.setup().click(wafa.getByRole('button', { name: 'Remove' }));
    expect(wafa.getByText(/dose history and the WhatsApp link/)).toBeInTheDocument();
  });
});

describe('WhatsApp off: nothing about it is shown', () => {
  it('people, alerts, settings and privacy are as before, and the link button posts without a choice', async () => {
    const post = vi.fn(async () => ({ url: 'https://t.me/x', expiresAt: 'x' }));
    const off = { '/people': [{ ...base, id: 'p2', name: 'Tala', telegramChatId: 2 }], '/alert-contacts': [{ id: 'c2', name: 'Tala', telegramChatId: 2 }] };
    for (const page of [<People api={fakeApi({ post, extra: off })} />, <Alerts api={fakeApi({ post, extra: off })} />]) {
      const r = render(page);
      await userEvent.setup().click((await card('Tala')).getByRole('button', { name: 'Link Telegram again' }));
      expect(post.mock.lastCall).toHaveLength(1);
      expect(document.body.textContent).not.toMatch(/whatsapp/i);
      r.unmount();
    }
    for (const page of [<Settings api={fakeApi({ extra: off })} />, <Privacy />]) {
      const r = render(page);
      await screen.findAllByText(/Telegram/);
      expect(document.body.textContent).not.toMatch(/whatsapp/i);
      r.unmount();
    }
  });
});

describe('WhatsApp on, but for now only for the super admin account', () => {
  const me = { ...account(0), isSuperAdmin: false };
  async function logIn(user: ReturnType<typeof userEvent.setup>) {
    await user.click((await screen.findAllByRole('link', { name: 'Log in' }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Sign in (dev mode)' }));
  }
  async function open(isSuperAdmin: boolean) {
    me.isSuperAdmin = isSuperAdmin;
    const byPath: Record<string, unknown> = {
      ...answers,
      '/people': [people[2]],
      '/alert-contacts': [contacts[1]],
      '/public-config': { devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b', whatsapp: true },
      '/me': me,
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(byPath[url.replace('/api', '')] ?? []))));
    render(<App />);
    const user = userEvent.setup();
    await logIn(user);
    return user;
  }

  it('the super admin has the choice under People and under Alerts', async () => {
    const user = await open(true);
    for (const [page, name] of [['People', 'Nora'], ['Alerts', 'Tala']] as const) {
      await user.click(await screen.findByRole('link', { name: page }));
      await card(name);
      expect(await screen.findByRole('button', { name: 'Link WhatsApp' })).toBeInTheDocument();
    }
  });

  it('another family reads nothing about WhatsApp on any page', async () => {
    const user = await open(false);
    for (const [page, text] of [['People', 'Nora'], ['Alerts', 'Tala'], ['Settings', 'Free (Telegram only)']] as const) {
      await user.click(await screen.findByRole('link', { name: page }));
      await screen.findByText(text);
      await new Promise((r) => setTimeout(r, 5));
      expect(document.body.textContent).not.toMatch(/whatsapp/i);
    }
  });

  it('after the super admin signs out, the next family in this tab does not see it', async () => {
    const user = await open(true);
    await user.click(await screen.findByRole('link', { name: 'People' }));
    await screen.findByRole('button', { name: 'Link WhatsApp' });
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    me.isSuperAdmin = false;
    await logIn(user);
    await user.click(await screen.findByRole('link', { name: 'People' }));
    await card('Nora');
    await new Promise((r) => setTimeout(r, 5));
    expect(document.body.textContent).not.toMatch(/whatsapp/i);
  });
});

describe('texts that name the channel', () => {
  it('schedules: WhatsApp messages and no word about a call for a person on WhatsApp; Telegram and the call as before for the other', async () => {
    const first = render(<PersonDetail api={fakeApi({ minutes: 30 })} personId="p1" />);
    expect(await screen.findByText('3 WhatsApp messages, 20 min apart')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('WhatsApp messages')).toBeInTheDocument();
    expect(screen.queryByText(/phone call|Telegram/i)).toBeNull();
    first.unmount();
    render(<PersonDetail api={fakeApi({ minutes: 30 })} personId="p2" />);
    expect(await screen.findByText('3 Telegram messages, 20 min apart, then a call at +60 min')).toBeInTheDocument();
  });

  it('settings', async () => {
    render(<Settings api={fakeApi()} whatsapp />);
    expect(await screen.findByText('Free (no calls)')).toBeInTheDocument();
    expect(screen.getByText('Calls are not on for this family yet. Reminders and alerts work on Telegram and WhatsApp.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send me a test message' })).toBeInTheDocument();
  });

  it('overview: confirmed by WhatsApp, and every WhatsApp event has a name', async () => {
    const dose = { id: 'd1', personId: 'p1', personName: 'Wafa', medicineNickname: 'vitamin', localDue: '09:00', status: 'taken', stepIndex: 1, totalSteps: 3, missedReason: null, called: false, confirmedVia: 'whatsapp', confirmedLocal: '09:04', late: false };
    render(<Today api={fakeApi({ extra: { '/doses?date=2026-12-05': [dose] } })} initialDate="2026-12-05" />);
    expect(await screen.findByText(/confirmed by WhatsApp at 09:04/)).toBeInTheDocument();
    for (const e of ['wa_sent', 'wa_button', 'wa_linked', 'wa_unlinked', 'wa_failed']) expect(EVENT_LABEL[e]).toMatch(/WhatsApp/);
  });
});

describe('privacy page', () => {
  it('WhatsApp on: names what is stored, what is not, and Meta', () => {
    render(<Privacy whatsapp />);
    const text = document.body.textContent!;
    expect(text).toContain("WhatsApp's own ID for the person and the time of their last message");
    expect(text).toContain('We do not store them, and we do not store the messages.');
    expect(screen.getByText('WhatsApp (Meta)')).toBeInTheDocument();
    expect(text).toContain('people who choose WhatsApp');
    // The alert contact chose WhatsApp, the person may be on Telegram: their name goes to Meta too.
    expect(text).toContain('also when that person uses Telegram');
    expect(text).toContain('also send the phone number');
  });

  it('#/privacy follows the server', async () => {
    window.location.hash = '#/privacy';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ devMode: true, supabaseUrl: '', supabaseAnonKey: '', botUsername: 'b', whatsapp: true }))));
    render(<App />);
    expect(await screen.findByText('WhatsApp (Meta)')).toBeInTheDocument();
  });
});
