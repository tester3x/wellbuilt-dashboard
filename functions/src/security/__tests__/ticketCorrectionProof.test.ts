import { hasGovernedTicketRevision } from '../ticketCorrectionProof';

const time = (value: number) => ({ isEqual: (other: any) => other?.value === value, value });

test('original submit and exact same-commit governed correction pass', () => {
  expect(hasGovernedTicketRevision({ createTime: time(1), updateTime: time(1) },
    { createTime: time(1), updateTime: time(1) }, {})).toBe(true);
  expect(hasGovernedTicketRevision({ createTime: time(1), updateTime: time(2) },
    { createTime: time(1), updateTime: time(2) }, { correctionVersion: 1 })).toBe(true);
});

test('direct, concurrent, or replayed ticket edits cannot borrow an older proof', () => {
  for (const proofTime of [1, 2]) {
    expect(hasGovernedTicketRevision({ createTime: time(1), updateTime: time(3) },
      { createTime: time(1), updateTime: time(proofTime) }, { correctionVersion: 1 })).toBe(false);
  }
  expect(hasGovernedTicketRevision({ createTime: time(1), updateTime: time(2) },
    { createTime: time(1), updateTime: time(2) }, {})).toBe(false);
  expect(hasGovernedTicketRevision({ createTime: time(1), updateTime: time(2) },
    { createTime: time(0), updateTime: time(2) }, { correctionVersion: 1 })).toBe(false);
});
