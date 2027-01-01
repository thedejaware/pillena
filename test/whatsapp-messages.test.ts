import { describe, expect, it } from 'vitest';
import {
  TEMPLATES,
  asNormalMessage,
  asTemplate,
  cycleEndNote,
  cycleStartNote,
  lateTakenNote,
  missedNote,
  newAccountNote,
  noteText,
  reminderNote,
  testNote,
} from '../src/whatsapp/messages.js';

const DUE = new Date('2026-12-05T05:00:00Z'); // 09:00 in Dubai
const TZ = 'Asia/Dubai';

const all = () => [
  reminderNote('Mum', ['morning pill'], 1, 7),
  reminderNote('Mum', ['morning pill', 'heart pill'], 2, 7),
  missedNote('Mum', ['morning pill'], DUE, TZ, 'no_answer', 'not_called'),
  lateTakenNote('Mum', ['morning pill'], DUE, new Date('2026-12-05T07:30:00Z'), TZ),
  cycleStartNote('vitamin D'),
  cycleEndNote('vitamin D', '2026-12-26', 7),
  testNote(),
  newAccountNote('google'),
];

describe('WhatsApp messages', () => {
  it('says what each message should say', () => {
    expect(all().map(noteText)).toEqual([
      "Hi Mum, it's Pillena. Did you take your morning pill? Please tap a button.",
      'Reminder from Pillena: did you have a chance to take your morning pill and heart pill? Please tap a button.',
      'Missed dose alert from Pillena: Mum has not confirmed morning pill (due 09:00). Reason: no answer to the messages. Please check on them.',
      'Good news from Pillena: Mum took morning pill after all (due 09:00, confirmed at 11:30). No action is needed.',
      'Note from Pillena: tomorrow your vitamin D starts again.',
      'Note from Pillena: today was the last day of your vitamin D block. The next block starts on Sat 26/12, after a 7-day break.',
      'This is a test message from Pillena. Alerts on WhatsApp work.',
      'A new account was created in your Pillena service (sign-in: Google). No action is needed.',
    ]);
  });

  it('every template has a message that uses it, with the right number of values', () => {
    expect(new Set(all().map((n) => n.template))).toEqual(new Set(Object.keys(TEMPLATES)));
    for (const note of all()) {
      const used = new Set([...TEMPLATES[note.template].body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
      expect([...used].sort(), note.template).toEqual(note.params.map((_, i) => i + 1));
      expect(noteText(note)).not.toContain('{{');
    }
  });

  it("follows Meta's rules: lower-case name, no value at the start or end, enough words around the values, short button texts without emoji", () => {
    for (const [name, t] of Object.entries(TEMPLATES)) {
      expect(name).toMatch(/^pillena_[a-z0-9_]+$/);
      expect(t.body).not.toMatch(/^\W*\{\{|\}\}\W*$/);
      const values = t.body.match(/\{\{\d+\}\}/g)?.length ?? 0;
      expect(t.body.split(/\s+/).length, name).toBeGreaterThan(values * 3);
      expect((t.footer ?? '').length).toBeLessThanOrEqual(60);
      for (const b of t.buttons ?? []) expect(b).toMatch(/^[A-Za-z ]{1,20}$/);
    }
  });

  it('only the two reminders have buttons, and the buttons carry the reminder id', () => {
    const withButtons = Object.entries(TEMPLATES).filter(([, t]) => t.buttons).map(([name]) => name);
    expect(withButtons).toEqual(['pillena_reminder_first', 'pillena_reminder_again']);
    const note = reminderNote('Mum', ['pill'], 1, 7);
    expect(asNormalMessage(note)).toEqual({ kind: 'buttons', body: noteText(note), buttons: [{ id: 'tk:7', title: 'Taken' }, { id: 'lt:7', title: 'Later' }] });
    expect(asTemplate(note)).toEqual({ kind: 'template', name: 'pillena_reminder_first', params: ['Mum', 'pill'], buttonIds: ['tk:7', 'lt:7'] });
    expect(asNormalMessage(testNote())).toEqual({ kind: 'text', body: noteText(testNote()) });
  });

  it('never speaks about a call in a reminder', () => {
    for (const n of [1, 2, 3]) expect(noteText(reminderNote('Mum', ['pill'], n, 7))).not.toMatch(/call/i);
  });

  it('cleans values WhatsApp refuses (line breaks, tabs, many spaces) and keeps the whole text under 1024 characters', () => {
    expect(reminderNote('Mum\n', ['a\t\tb      c'], 1, 7).params).toEqual(['Mum', 'a b c']);
    const many = Array.from({ length: 10 }, () => '💊'.repeat(100));
    for (const note of [reminderNote('x'.repeat(100), many, 1, 7), missedNote('x'.repeat(100), many, DUE, TZ, 'no_call_consent', 'not_called')]) {
      expect(noteText(note).length).toBeLessThanOrEqual(1024);
      // Throws on half an emoji.
      expect(() => encodeURIComponent(noteText(note))).not.toThrow();
    }
  });

  it('a name with {{1}} or $& in it is shown as it is', () => {
    expect(noteText(reminderNote('{{2}} $&', ['pill'], 1, 7))).toBe("Hi {{2}} $&, it's Pillena. Did you take your pill? Please tap a button.");
  });

  it("the new-account note never holds the customer's email", () => {
    expect(noteText(newAccountNote('email'))).not.toContain('@');
  });
});
