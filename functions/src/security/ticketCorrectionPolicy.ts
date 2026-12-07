export type TicketCorrectionPolicy =
  | { mode: 'off'; hours: 24 }
  | { mode: 'hours'; hours: number }
  | { mode: 'end_of_shift'; hours: 24 };

export const DEFAULT_TICKET_CORRECTION_POLICY: TicketCorrectionPolicy = { mode: 'hours', hours: 24 };

export function parseTicketCorrectionPolicy(raw: unknown): TicketCorrectionPolicy | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.mode === 'off') return { mode: 'off', hours: 24 };
  if (value.mode === 'end_of_shift') return { mode: 'end_of_shift', hours: 24 };
  if (value.mode === 'hours' && typeof value.hours === 'number' &&
      Number.isInteger(value.hours) && value.hours >= 1 && value.hours <= 168) {
    return { mode: 'hours', hours: value.hours };
  }
  return null;
}
