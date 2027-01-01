/** Marks doses as taken (from a button or a call) and alerts when the dose was already missed. */
import { confirmDose } from './domain/ladder.js';
import type { ConfirmChannel } from './domain/ladder.js';
import { lateTakenAlertText } from './domain/messages.js';
import { linkedContacts, sendAlert, type Alert } from './engine/alerts.js';
import type { Deps, Dose } from './types.js';
import { lateTakenNote } from './whatsapp/messages.js';

/**
 * Idempotent. A dose that is already taken is left alone and not returned.
 * `confirmed` = doses changed by this call. `late` = the part of `confirmed` that was already missed.
 */
export async function confirmDoses(doseIds: string[], via: ConfirmChannel, deps: Deps): Promise<{ confirmed: Dose[]; late: Dose[] }> {
  const { repo, log } = deps;
  const at = deps.now();
  const doses = await repo.getDoses(doseIds);
  const confirmed: Dose[] = [];
  const late: Dose[] = [];

  for (const dose of doses) {
    if (dose.status === 'taken') continue;
    const next = confirmDose(
      {
        status: dose.status,
        dueAt: dose.dueAt,
        stepIndex: dose.stepIndex,
        lastStepAt: dose.lastStepAt,
      },
      via,
      at,
    );
    const updated = await repo.updateDose(dose.id, {
      status: next.status,
      confirmedVia: next.confirmedVia ?? via,
      confirmedAt: next.confirmedAt ?? at,
      late: next.late ?? false,
    });
    if (!updated) continue; // the medicine was deleted at this moment; the others still count
    confirmed.push(updated);
    if (updated.late) late.push(updated);
  }

  if (late.length > 0) await alertLate(late, deps).catch((e: unknown) => log.error('late alert failed', { error: errText(e) }));
  return { confirmed, late };
}

async function alertLate(late: Dose[], deps: Deps): Promise<void> {
  const { repo, log } = deps;
  const byPerson = new Map<string, Dose[]>();
  for (const d of late) byPerson.set(d.personId, [...(byPerson.get(d.personId) ?? []), d]);

  for (const [personId, group] of byPerson) {
    const person = await repo.getPerson(personId);
    if (!person) continue;
    const contacts = await linkedContacts(person.accountId, deps);
    if (contacts.length === 0) continue;
    const nicknames: string[] = [];
    for (const d of group) {
      const m = await repo.getMedicine(d.medicineId);
      if (m) nicknames.push(m.nickname);
    }
    const dueAt = group.reduce((a, d) => (d.dueAt < a ? d.dueAt : a), group[0]!.dueAt);
    const now = deps.now();
    const alert: Alert = {
      kind: 'late_taken',
      accountId: person.accountId,
      personId,
      doseIds: group.map((d) => d.id),
      text: lateTakenAlertText(person.name, nicknames, dueAt, now, person.timezone),
      note: lateTakenNote(person.name, nicknames, dueAt, now, person.timezone),
    };
    for (const { contact: c, channel } of contacts) {
      try {
        await sendAlert(c, channel, alert, deps);
        await repo.addEvent({ accountId: person.accountId, doseId: group[0]!.id, type: 'alert_sent', payload: { kind: 'late_taken', contactId: c.id } });
      } catch (e) {
        log.error('late alert send failed', { contactId: c.id, error: errText(e) });
      }
    }
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
