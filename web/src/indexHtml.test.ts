// Link preview tags for WhatsApp / Telegram / search results (landing page design, 2026-12-07).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webDir = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(`${webDir}index.html`, 'utf8');
const LINE = 'Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.';

function meta(attr: 'name' | 'property', key: string): string | undefined {
  const tag = html.match(new RegExp(`<meta[^>]*${attr}="${key}"[^>]*>`))?.[0];
  return tag?.match(/content="([^"]*)"/)?.[1];
}

describe('index.html link preview', () => {
  it('has the page title and description', () => {
    expect(html).toContain("<title>Pillena — medicine reminders that don't give up</title>");
    expect(meta('name', 'description')).toBe(LINE);
  });

  it('has Open Graph tags with absolute addresses', () => {
    expect(meta('property', 'og:title')).toBe("Pillena — medicine reminders that don't give up");
    expect(meta('property', 'og:description')).toBe(LINE);
    expect(meta('property', 'og:url')).toBe('https://pillena.com/');
    expect(meta('property', 'og:image')).toBe('https://pillena.com/og.png');
    expect(meta('property', 'og:type')).toBe('website');
    expect(meta('name', 'twitter:card')).toBe('summary_large_image');
  });

  it('has the preview picture', () => {
    expect(existsSync(`${webDir}public/og.png`)).toBe(true);
  });
});
