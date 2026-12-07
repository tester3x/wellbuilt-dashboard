import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillEmptyDraftField, parseJobRequest } from '../dispatchJobRequestParser';

const catalog = { wells: ['Gunslinger', 'Gunslinger North'], disposals: ['Hydro Clear'], operators: ['Example Energy'] };

test('clear company request suggests exact catalog fields, quantities, and date', () => {
  const result = parseJobRequest('Job: Pad cleanout\nOperator: Example Energy\nPickup: Gunslinger\nSWD: Hydro Clear\nNeed 1,000 BBL, 3 loads, 2 drivers\nDeadline: 2026-12-15\nCall on arrival', catalog);
  assert.equal(result.name, 'Pad cleanout');
  assert.equal(result.operator, 'Example Energy');
  assert.equal(result.pickup, 'Gunslinger');
  assert.equal(result.disposal, 'Hydro Clear');
  assert.equal(result.requiredBarrels, 1000);
  assert.equal(result.plannedLoads, 3);
  assert.equal(result.requestedDrivers, 2);
  assert.equal(result.endDate, '2026-12-15');
  assert.deepEqual(result.unrecognized, ['Call on arrival']);
});

test('ambiguous catalog and conflicting target stay for human review', () => {
  const result = parseJobRequest('Pickup: Gunslinger\nSWD: Hydro Clear\nNeed 200 BBL\nNeed 300 BBL\n2 drivers',
    { ...catalog, wells: ['Gunslinger', 'Gunslinger'] });
  assert.equal(result.pickup, undefined);
  assert.equal(result.requiredBarrels, undefined);
  assert.equal(result.requestedDrivers, 2);
  assert.match(result.review.join(' '), /Conflicting required barrels/);
  assert.match(result.review.join(' '), /no unique exact catalog match/);
});

test('completed haul never becomes required target; invalid date and long text do not apply', () => {
  const result = parseJobRequest('Hauled 175 BBL\nDeadline: Friday\n2 drivers', catalog);
  assert.equal(result.requiredBarrels, undefined);
  assert.equal(result.requestedDrivers, 2);
  assert.match(result.review.join(' '), /Review deadline/);
  assert.deepEqual(parseJobRequest('x'.repeat(4001), catalog).review, ['Message exceeds 4,000 characters; shorten it before parsing.']);
  assert.equal(parseJobRequest('', catalog).requestedDrivers, undefined);
});

test('reparse fills empty fields and preserves manual corrections', () => {
  assert.equal(fillEmptyDraftField('', 2), '2');
  assert.equal(fillEmptyDraftField('3', 2), '3');
  assert.equal(fillEmptyDraftField('Manual customer', 'Example Energy'), 'Manual customer');
});

test('concise single-line request recognizes exact sites in mixed order', () => {
  const result = parseJobRequest('Need 2 drivers at Gunslinger to Hydro Clear, 500 BBL and 3 loads by 12/15/2026.', catalog);
  assert.equal(result.pickup, 'Gunslinger');
  assert.equal(result.disposal, 'Hydro Clear');
  assert.equal(result.requiredBarrels, 500);
  assert.equal(result.requestedDrivers, 2);
  assert.equal(result.plannedLoads, 3);
  assert.equal(result.endDate, '2026-12-15');
});
