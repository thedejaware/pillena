// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { Landing } from './Landing';

afterEach(cleanup);

const ALERT = 'Sena has not confirmed vitamin D (due 09:00). Reason: no answer to the messages and the call.';
/** Text split by <strong> tags still matches as one sentence. */
const whole = (text: string) => (_: string, el: Element | null) => el?.tagName === 'P' && el.textContent === text;

describe('Landing (version 2, Mehmet design)', () => {
  it('shows our logo, the title, subtitle and Log in links to the login form', () => {
    render(<Landing />);
    expect(screen.getAllByRole('img', { name: 'Pillena' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { level: 1, name: "Medicine reminders that don't give up." })).toBeInTheDocument();
    expect(screen.getByText('Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.')).toBeInTheDocument();
    const logins = screen.getAllByRole('link', { name: 'Log in' });
    expect(logins.length).toBeGreaterThan(0);
    for (const l of logins) expect(l).toHaveAttribute('href', '#/login');
  });

  it('every sign-up button opens the sign-up page', () => {
    render(<Landing />);
    for (const name of ['Sign up', 'Start free reminders', 'Set up a reminder', 'Sign up free']) {
      const links = screen.getAllByRole('link', { name });
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) expect(l).toHaveAttribute('href', '#/signup');
    }
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.getAllByText('Free to start. Reminders come on Telegram.')).toHaveLength(2);
    expect(screen.queryByText(/join the list/i)).toBeNull();
  });

  it('only says true things', () => {
    render(<Landing />);
    expect(screen.getByText('Your own timezone')).toBeInTheDocument();
    expect(screen.getByText('Works in Telegram')).toBeInTheDocument();
    expect(screen.getByText('Calls on any phone')).toBeInTheDocument();
    expect(screen.queryByText(/60-second/)).toBeNull();
    expect(screen.queryByText(/No app needed/)).toBeNull();
    expect(screen.queryByText(/calls & caregiver alerts coming soon/i)).toBeNull();
    expect(screen.queryByText(/under a minute/)).toBeNull();
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it('shows the reminder flow with the real bot texts', () => {
    render(<Landing />);
    const demo = screen.getByRole('region', { name: 'Example: one missed dose' });
    expect(within(demo).getByText(/Hi Sena, it's Pillena\. Did you take your/)).toBeInTheDocument();
    expect(within(demo).getByText(whole('Reminder: did you take your vitamin D? If not, Pillena will call you soon.'))).toBeInTheDocument();
    expect(within(demo).getByText('Your phone (Caregiver alert)')).toBeInTheDocument();
    expect(within(demo).getByText(/Pillena is calling/)).toBeInTheDocument();
    expect(within(demo).getByText(whole(ALERT))).toBeInTheDocument();
  });

  it('Taken in the demo stops the flow; Reset brings it back', async () => {
    const user = userEvent.setup();
    render(<Landing />);
    await user.click(screen.getByRole('button', { name: 'Taken' }));
    expect(screen.getByText('✅ Taken at 09:02: vitamin D.')).toBeInTheDocument();
    expect(screen.queryByText(whole(ALERT))).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByText(whole(ALERT))).toBeInTheDocument();
    expect(screen.queryByText('✅ Taken at 09:02: vitamin D.')).toBeNull();
  });

  it('Later in the demo answers like the bot', async () => {
    const user = userEvent.setup();
    render(<Landing />);
    await user.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.getByText("OK. I'll remind you again in 20 minutes.")).toBeInTheDocument();
    expect(screen.getByText(whole(ALERT))).toBeInTheDocument();
  });

  it('has the how-it-works, caregivers and closing sections and the footer line', () => {
    render(<Landing />);
    expect(screen.getByRole('heading', { name: "Persistent when it matters, quiet when it's done." })).toBeInTheDocument();
    for (const t of ['Gentle Telegram check-in', 'A real phone call', 'Alert sent to you']) expect(screen.getByRole('heading', { name: t })).toBeInTheDocument();
    expect(screen.getByText('+60 min, no answer')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "For anyone who looks after someone's medicine" })).toBeInTheDocument();
    expect(screen.getByText('Daily care schedule')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Never wonder if they remembered today's dose." })).toBeInTheDocument();
    expect(screen.getByText('Pillena reminds. It is not medical advice.')).toBeInTheDocument();
  });

  it('the footer links to the privacy page', () => {
    render(<Landing />);
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '#/privacy');
  });

  it('"See how it works" scrolls to the section without changing the address', async () => {
    window.location.hash = '';
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    render(<Landing />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'See how it works' }));
    expect(scrolled.map((e) => e.id)).toEqual(['how-it-works']);
    expect(window.location.hash).toBe('');
  });
});
