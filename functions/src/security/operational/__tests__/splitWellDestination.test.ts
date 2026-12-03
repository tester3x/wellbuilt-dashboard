import {approvedSplitDestination} from '../splitStopCatalog';

function fixture(wells: any[], operators: string[] = ['SLAWSON']) {
  const query = (collection: string): any => ({collection,
    where(field: string, op: string, value: any) {return {...this, field, op, value};},
    limit(cap: number) {return {...this, cap};},
    doc(id: string) {return {id, collection: (child: string) => query(`${collection}/${id}/${child}`)};},
  });
  const db = {collection: query};
  const queries: any[] = [];
  const tx = {get: async (q: any) => {
    queries.push(q);
    if (q.id) return {exists: true, get: () => operators};
    const rows = q.collection === 'wells' ? wells : [];
    return {docs: rows.filter(r => q.op === '==' ? r[q.field] === q.value : q.value.includes(r[q.field]))
      .slice(0, q.cap).map(r => ({data: () => r}))};
  }};
  return {tx: tx as any, db: db as any, queries};
}

test('split delivery accepts an exact company-authorized reference well without monitoring it', async () => {
  const f = fixture([{well_name: 'Delivery well', operator: 'SLAWSON', status: 'A'}]);
  expect(await approvedSplitDestination(f.tx, f.db, 'hauler', {wellName: 'Delivery well', ndicWellName: 'Delivery well', operator: 'Invented'})).toBe(true);
  expect(f.queries.filter(q => !q.id).every(q => q.field && q.cap <= 8)).toBe(true);
});

test('missing, duplicate, foreign, inactive and unassigned delivery wells remain refused', async () => {
  const well = {well_name: 'Delivery well', operator: 'SLAWSON', status: 'A'};
  for (const rows of [[], [well, well], [{...well, companyId: 'other'}], [{...well, operator: 'OTHER'}], [{...well, status: 'IA'}], [{...well, isBlacklisted: true}]]) {
    const f = fixture(rows);
    expect(await approvedSplitDestination(f.tx, f.db, 'hauler', {wellName: 'Delivery well'})).toBe(false);
  }
  const f = fixture([well]);
  expect(await approvedSplitDestination(f.tx, f.db, 'hauler', {wellName: 'Delivery well', ndicWellName: 'Different'})).toBe(false);
});
