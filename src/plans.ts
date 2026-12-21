/** The four plans seeded in the database (spec "Plans for AI calls — database only"). The memory repo uses these rows too. */
import type { Plan } from './types.js';

export const SEED_PLANS: Plan[] = [
  { id: 'free', name: 'Free', callsEnabled: false, callMinutesPerMonth: 0, maxPeople: 5, priceCents: 0, currency: 'USD', isPublic: true },
  { id: 'calls_5', name: 'AI calls, up to 5 people', callsEnabled: true, callMinutesPerMonth: 30, maxPeople: 5, priceCents: 500, currency: 'USD', isPublic: true },
  { id: 'calls_10', name: 'AI calls, up to 10 people', callsEnabled: true, callMinutesPerMonth: 60, maxPeople: 10, priceCents: 1000, currency: 'USD', isPublic: true },
  { id: 'super_admin', name: 'Super admin', callsEnabled: true, callMinutesPerMonth: 15, maxPeople: 5, priceCents: 0, currency: 'USD', isPublic: false },
];
