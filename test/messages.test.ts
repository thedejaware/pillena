import { describe, expect, it } from 'vitest';
import { LINKED_PERSON, blockStartText, linkedPersonText, missedAlertText, parseCallback, reminderText, takenEditText } from '../src/domain/messages.js';

describe('her messages: medicine names in bold, safe for Telegram HTML', () => {
  it('bold medicine name in every reminder', () => {
    expect(reminderText('Demo', ['D Vitamin'], 1, 3, true)).toBe("Hi Demo, it's Pillena. Did you take your <b>D Vitamin</b>?");
    expect(reminderText('Demo', ['D Vitamin', 'iron'], 3, 3, true)).toBe(
      'Reminder: did you have a chance to take your <b>D Vitamin</b> and <b>iron</b>? If not, Pillena will call you soon.',
    );
  });
  it('escapes <, > and & in names so the message never breaks', () => {
    expect(reminderText('A&B', ['x<y>'], 1, 3, true)).toBe("Hi A&amp;B, it's Pillena. Did you take your <b>x&lt;y&gt;</b>?");
    expect(takenEditText(['a&b'], new Date('2026-12-07T11:02:00Z'), 'Asia/Dubai')).toBe('✅ Taken at 15:02: <b>a&amp;b</b>.');
    expect(blockStartText('<pill>')).toBe('Tomorrow your <b>&lt;pill&gt;</b> starts again.');
  });
});

describe('parseCallback', () => {
  it('reads taken, later and the consent buttons', () => {
    expect(parseCallback('tk:12')).toEqual({ kind: 'taken', reminderId: 12 });
    expect(parseCallback('lt:12')).toEqual({ kind: 'later', reminderId: 12 });
    expect(parseCallback('cy:abc-1:1700000000')).toEqual({ kind: 'consent_yes', personId: 'abc-1', version: 1700000000 });
    expect(parseCallback('cn:abc-1:1700000000')).toEqual({ kind: 'consent_no', personId: 'abc-1', version: 1700000000 });
    expect(parseCallback('cy:abc-1')).toBeNull();
    expect(parseCallback('garbage')).toBeNull();
  });
});

describe('missedAlertText: why no call', () => {
  const due = new Date('2026-12-07T05:00:00Z');
  it('person has not agreed to calls', () => {
    expect(missedAlertText('Demo', ['vitamin D'], due, 'Asia/Dubai', 'no_call_consent')).toContain(
      'Reason: no answer to the messages; no call: the person has not agreed to calls yet.',
    );
  });
  it('calls are not on for the family', () => {
    expect(missedAlertText('Demo', ['vitamin D'], due, 'Asia/Dubai', 'calls_off')).toContain(
      'Reason: no answer to the messages; no call: calls are not on for this family.',
    );
  });
});

describe('linkedPersonText', () => {
  it('without a call number: the plain linked message', () => {
    expect(linkedPersonText(null, true)).toBe(LINKED_PERSON);
  });

  it('a family without calls: no call line even when a call number is set', () => {
    expect(linkedPersonText('+1 555 010 0000', false)).toBe(LINKED_PERSON);
  });

  it('with a call number: tells which number calls and to save it', () => {
    expect(linkedPersonText('+1 555 010 0000', true)).toBe(
      `${LINKED_PERSON}\n\n` +
        'If you miss a reminder, Pillena may call you from +1 555 010 0000.\n' +
        'Save this number as "Pillena" so you know it\'s us.',
    );
  });
});
