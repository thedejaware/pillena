// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Landing } from './Landing';

afterEach(cleanup);

describe('Landing', () => {
  it('shows the title, subtitle and the Log in link', () => {
    render(<Landing />);
    expect(screen.getByRole('heading', { level: 1, name: "Medicine reminders that don't give up." })).toBeInTheDocument();
    expect(screen.getByText('Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '#/login');
    expect(screen.getByRole('img', { name: 'Pillena' })).toBeInTheDocument();
  });

  it('shows the Telegram chat demo with the real texts', () => {
    render(<Landing />);
    expect(screen.getByText(/Hi Sena, it's Pillena\. Did you take your/)).toBeInTheDocument();
    const buttons = screen.getByRole('group', { name: 'Buttons on the message' });
    expect(buttons).toHaveTextContent('Taken ✅');
    expect(buttons).toHaveTextContent('Later ⏰');
    expect(screen.getByText(/Pillena is calling/)).toBeInTheDocument();
    expect(screen.getByText('⚠️ Sena has not confirmed blue pill (due 09:00). Reason: no answer to the messages and the call.')).toBeInTheDocument();
  });

  it('Sign up cannot be pressed yet', () => {
    render(<Landing />);
    const signUp = screen.getByRole('button', { name: 'Sign up' });
    // aria-disabled, not disabled: keyboard users can still reach it and hear "Coming soon".
    expect(signUp).toHaveAttribute('aria-disabled', 'true');
    expect(signUp).toHaveAccessibleDescription('Free for Telegram reminders. Coming soon.');
    expect(screen.getByText('Free for Telegram reminders. Coming soon.')).toBeInTheDocument();
  });

  it('explains who it is for and that it is not medical advice', () => {
    render(<Landing />);
    expect(screen.getByRole('heading', { name: "For anyone who looks after someone's medicine" })).toBeInTheDocument();
    expect(screen.getByText('Pillena reminds. It is not medical advice.')).toBeInTheDocument();
    expect(screen.queryByText(/@/)).toBeNull();
  });
});
