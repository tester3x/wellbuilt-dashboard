import { DEFAULT_TICKET_CORRECTION_POLICY, parseTicketCorrectionPolicy } from '../ticketCorrectionPolicy';

test('legacy absence retains 24 hours, while explicit modes are bounded', () => {
  expect(DEFAULT_TICKET_CORRECTION_POLICY).toEqual({ mode: 'hours', hours: 24 });
  expect(parseTicketCorrectionPolicy({ mode: 'hours', hours: 1 })).toEqual({ mode: 'hours', hours: 1 });
  expect(parseTicketCorrectionPolicy({ mode: 'hours', hours: 168 })).toEqual({ mode: 'hours', hours: 168 });
  expect(parseTicketCorrectionPolicy({ mode: 'off', hours: 1000 })).toEqual({ mode: 'off', hours: 24 });
  expect(parseTicketCorrectionPolicy({ mode: 'end_of_shift', hours: 1000 })).toEqual({ mode: 'end_of_shift', hours: 24 });
  for (const hours of [0, 169, 1.5, '24', null]) {
    expect(parseTicketCorrectionPolicy({ mode: 'hours', hours })).toBeNull();
  }
});
