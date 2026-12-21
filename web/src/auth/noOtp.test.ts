// @vitest-environment node
// Sign-in is by password or Google. No code-by-email login may come back.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('..', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
}

it('no file in web/src calls signInWithOtp or verifyOtp', () => {
  // Built from pieces so this file does not match itself.
  const banned = [['signIn', 'WithOtp'].join(''), ['verify', 'Otp'].join('')];
  const hits = files(srcDir)
    .filter((f) => /\.(ts|tsx)$/.test(f) && f !== fileURLToPath(import.meta.url))
    .filter((f) => banned.some((b) => readFileSync(f, 'utf8').includes(b)));
  expect(hits).toEqual([]);
});
