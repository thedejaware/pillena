import { describe, expect, it } from 'vitest';
import { blockStartText, reminderText, takenEditText } from '../src/domain/messages.js';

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
