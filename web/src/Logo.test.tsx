// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Logo } from './Logo';

afterEach(cleanup);

describe('Logo', () => {
  it('is one image named Pillena; the "ll" is two capsules', () => {
    render(<Logo />);
    const img = screen.getByRole('img', { name: 'Pillena' });
    expect(img.tagName.toLowerCase()).toBe('svg');
    expect(img.querySelectorAll('.logo-capsule')).toHaveLength(2);
    expect(img.querySelector('.logo-bell')).toBeNull();
  });
  it('the favicon is a "p" whose stem is a half-taken capsule, on berry, drawn from shapes (no font)', () => {
    const svg = readFileSync('web/public/favicon.svg', 'utf8');
    expect(svg).toContain('fill="#5A2A3C"'); // berry square
    expect(svg).toContain('<circle'); // the round bowl of the p
    expect(svg).toContain('fill="#D0643F"'); // terracotta half of the capsule stem
    expect(svg).not.toContain('<text'); // browsers draw tab icons without web fonts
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
