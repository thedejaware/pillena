/** docs/WHATSAPP.md is what gets copied into Meta. Its template texts must be the words the code sends. */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { TEMPLATES } from '../src/whatsapp/messages.js';

const doc = readFileSync(new URL('../docs/WHATSAPP.md', import.meta.url), 'utf8');

/** Every "### `name`" part: the text block, the footer, the buttons and the number of sample values. */
function templatesInDoc() {
  const parts = doc.split(/^### `(?=pillena_)/m).slice(1);
  return Object.fromEntries(
    parts.map((part) => {
      const line = (label: string) => new RegExp(`^- ${label}: (.+)$`, 'm').exec(part)?.[1];
      const code = (text?: string) => [...(text ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
      return [
        part.slice(0, part.indexOf('`')),
        {
          body: /```text\n([\s\S]*?)\n```/.exec(part)?.[1],
          footer: code(line('Footer'))[0],
          buttons: code(line('Quick reply buttons')),
          samples: code(line('Sample values')).length,
        },
      ];
    }),
  );
}

test('the guide has exactly the templates of the code, word for word', () => {
  const expected = Object.fromEntries(
    Object.entries(TEMPLATES).map(([name, t]) => [
      name,
      { body: t.body, footer: t.footer, buttons: t.buttons ?? [], samples: new Set(t.body.match(/\{\{\d+\}\}/g)).size },
    ]),
  );
  expect(templatesInDoc()).toEqual(expected);
});

test('the guide and the example settings file name every WhatsApp setting, with no value', () => {
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  for (const name of ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_NUMBER', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN']) {
    expect(doc).toContain(`\`${name}\``);
    expect(example).toMatch(new RegExp(`^# ${name}=\\s*(#.*)?$`, 'm'));
  }
});
