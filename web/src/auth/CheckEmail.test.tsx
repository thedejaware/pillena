// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CheckEmail } from './CheckEmail';

afterEach(cleanup);

it('tells the person to check their inbox and links to Sign in', () => {
  render(<CheckEmail email="a@example.com" />);
  expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
  expect(screen.getByText(/a@example\.com/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '#/login');
});
