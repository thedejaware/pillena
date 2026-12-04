import type { Action } from './ladder.js';

export interface DueWork {
  doseId: string;
  personId: string;
  action: Action;
}

export type WorkKind = 'send_telegram' | 'call' | 'mark_missed';

export interface WorkGroup {
  personId: string;
  kind: WorkKind;
  doseIds: string[];
}

/**
 * Doses for the same person that need the same step now go out together:
 * one Telegram message, one call, or one alert. Order of first appearance is kept.
 */
export function groupDueWork(items: DueWork[]): WorkGroup[] {
  const groups = new Map<string, WorkGroup>();
  for (const { doseId, personId, action } of items) {
    if (action.type === 'wait' || action.type === 'none') continue;
    const key = `${personId}|${action.type}`;
    const g = groups.get(key) ?? { personId, kind: action.type, doseIds: [] };
    g.doseIds.push(doseId);
    groups.set(key, g);
  }
  return [...groups.values()];
}
