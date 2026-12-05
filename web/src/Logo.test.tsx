// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Logo } from './Logo';

afterEach(cleanup);

describe('Logo', () => {
  it('is one image named Pillena (the bell over the i is part of it)', () => {
    render(<Logo />);
    const img = screen.getByRole('img', { name: 'Pillena' });
    expect(img.tagName.toLowerCase()).toBe('svg');
    expect(img.querySelector('.logo-bell')).not.toBeNull();
  });
  it('the page links the bell favicon, the PNG fallback and the home-screen icons', () => {
    const html = readFileSync('web/index.html', 'utf8');
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    expect(html).toContain('<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    const manifest = JSON.parse(readFileSync('web/public/manifest.webmanifest', 'utf8'));
    expect(manifest.icons.map((i: { src: string }) => i.src)).toEqual(['/icon-192.png', '/icon-512.png']);
  });
});
