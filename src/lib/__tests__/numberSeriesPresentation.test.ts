import test from 'node:test';
import assert from 'node:assert/strict';
import { builderSeriesOverrides, normalizeSeriesSuffix, presentedSeries, seriesExample } from '../numberSeriesPresentation';
import type { NumberSeriesRow } from '../numberSeries';

const ticket = (id: string, prefix: string, suffix = '', active = true): NumberSeriesRow => ({
  id, companyId: 'company-a', kind: 'ticket', prefix, suffix, active, start: 1, lastReservedEnd: null,
});

test('per-job override is absent from quick, crew and non-builder creates', () => {
  const selected = {actionScope: 'assign-modal', useBuilderSeries: true, ticketId: 'white', invoiceId: 'gold'};
  assert.deepEqual(builderSeriesOverrides(selected), {ticketSeriesId: 'white', invoiceSeriesId: 'gold'});
  assert.deepEqual(builderSeriesOverrides({...selected, useBuilderSeries: false}), {});
  assert.deepEqual(builderSeriesOverrides({...selected, actionScope: 'active-crew'}), {});
});
const rows = [ticket('company', 'LG'), ticket('customer', 'TJ'), ticket('job', 'XTO', 'ND')];

test('full ID preview retains blank suffix and expands naturally past six digits', () => {
  assert.equal(seriesExample(rows[0]), 'LG000001');
  assert.equal(seriesExample({...rows[2], lastReservedEnd: 999999}), 'XTO1000000ND');
  assert.equal(seriesExample(ticket('blank', '')), '000001');
  assert.equal(normalizeSeriesSuffix(' nd '), 'ND');
  assert.equal(normalizeSeriesSuffix('2'), null);
});

test('job, customer, company precedence follows server birth decision without rewriting existing IDs', () => {
  const input = {companyId: 'company-a', kind: 'ticket' as const, operator: ' Slawson   Exploration ',
    companyDefaultId: 'company', customerDefaults: {hash: {operator: 'SLAWSON EXPLORATION', ticket: 'customer'}}, rows};
  assert.deepEqual(presentedSeries(input), {row: rows[1], source: 'customer', selectedId: 'customer'});
  assert.deepEqual(presentedSeries({...input, overrideId: 'job'}), {row: rows[2], source: 'job', selectedId: 'job'});
  assert.deepEqual(presentedSeries({...input, operator: 'Other'}), {row: rows[0], source: 'company', selectedId: 'company'});
  assert.equal(presentedSeries({...input, overrideId: 'retired', rows: [...rows, ticket('retired', 'CH', '', false)]}).row, null);
  assert.equal(presentedSeries({...input, companyId: 'other-company', overrideId: 'job'}).row, null);
  assert.equal(rows[0].id, 'company');
});
