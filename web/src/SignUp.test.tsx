// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Api } from './api';
import { SignUp } from './SignUp';

afterEach(cleanup);

function fakeApi(post: Api['post']): Api {
  return { get: vi.fn(), post, patch: vi.fn(), del: vi.fn(), postBlob: vi.fn() } as unknown as Api;
}

describe('SignUp page (waiting list)', () => {
  it('shows the email box, the privacy line, a Log in link and a logo back to the home page', () => {
    render(<SignUp api={fakeApi(vi.fn())} onLogin={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Start free Telegram reminders' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toHaveAttribute('type', 'email');
    expect(screen.getByText('We only use your email to tell you when Pillena is ready for you.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '#/login');
    expect(screen.getByRole('link', { name: 'Pillena' })).toHaveAttribute('href', '#/');
  });

  it('the bot trap field is hidden from people', () => {
    const { container } = render(<SignUp api={fakeApi(vi.fn())} onLogin={vi.fn()} />);
    const trap = container.querySelector('input[name="website"]')!;
    expect(trap).toHaveAttribute('tabindex', '-1');
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('sends the email and shows the thank-you message', async () => {
    const post = vi.fn(async () => ({ status: 'listed' }));
    render(<SignUp api={fakeApi(post as never)} onLogin={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(post).toHaveBeenCalledWith('/signups', { email: 'new@example.com', website: '' });
    expect(await screen.findByRole('heading', { name: "You're on the list" })).toBeInTheDocument();
    expect(screen.getByText("Thanks! We'll be in touch at new@example.com.")).toBeInTheDocument();
  });

  it("Mehmet's email goes to the login code instead", async () => {
    const onLogin = vi.fn();
    render(<SignUp api={fakeApi(vi.fn(async () => ({ status: 'login' })) as never)} onLogin={onLogin} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'me@example.com');
    await user.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(onLogin).toHaveBeenCalledWith('me@example.com');
    expect(screen.queryByRole('heading', { name: "You're on the list" })).toBeNull();
  });

  it('shows the server error, for example too many tries', async () => {
    const post = vi.fn(async () => {
      throw new ApiError(429, 'Too many tries. Please try again in an hour.');
    });
    render(<SignUp api={fakeApi(post as never)} onLogin={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'x@example.com');
    await user.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries. Please try again in an hour.');
  });
});
