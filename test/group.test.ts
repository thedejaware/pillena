import { describe, expect, it } from 'vitest';
import { groupDueWork } from '../src/domain/group.js';

describe('groupDueWork', () => {
  it('puts the same step for the same person into one message', () => {
    const groups = groupDueWork([
      { doseId: 'd1', personId: 'wife', action: { type: 'send_telegram', attempt: 1 } },
      { doseId: 'd2', personId: 'wife', action: { type: 'send_telegram', attempt: 1 } },
      { doseId: 'd3', personId: 'wife', action: { type: 'call' } },
      { doseId: 'd4', personId: 'mum', action: { type: 'send_telegram', attempt: 2 } },
    ]);
    expect(groups).toEqual([
      { personId: 'wife', kind: 'send_telegram', doseIds: ['d1', 'd2'] },
      { personId: 'wife', kind: 'call', doseIds: ['d3'] },
      { personId: 'mum', kind: 'send_telegram', doseIds: ['d4'] },
    ]);
  });

  it('ignores wait and none', () => {
    expect(
      groupDueWork([
        { doseId: 'd1', personId: 'wife', action: { type: 'wait' } },
        { doseId: 'd2', personId: 'wife', action: { type: 'none' } },
      ]),
    ).toEqual([]);
  });

  it('keeps missed doses as one alert per person', () => {
    const groups = groupDueWork([
      { doseId: 'd1', personId: 'wife', action: { type: 'mark_missed', reason: 'no_answer' } },
      { doseId: 'd2', personId: 'wife', action: { type: 'mark_missed', reason: 'no_call_minutes' } },
    ]);
    expect(groups).toEqual([{ personId: 'wife', kind: 'mark_missed', doseIds: ['d1', 'd2'] }]);
  });
});
