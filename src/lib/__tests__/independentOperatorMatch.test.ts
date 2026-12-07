import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { matchIndependentOperator } from '../independentOperatorMatch';

const operators = [
  { name: 'XTO ENERGY INC' },
  { name: 'EXXONMOBIL OIL CORPORATION' },
  { name: 'MONGOOSE LLC' },
  { name: 'ROS OILFIELD SERVICES' },
  { name: 'ROS TRANSPORT LLC' },
];

test('matches only exact or unambiguous legal-name prefixes', () => {
  assert.equal(matchIndependentOperator(['XTO'], operators), 'XTO ENERGY INC');
  assert.equal(matchIndependentOperator(['ExxonMobil'], operators), 'EXXONMOBIL OIL CORPORATION');
  assert.equal(matchIndependentOperator(['Mongoose Service'], operators), 'MONGOOSE LLC');
  assert.equal(matchIndependentOperator(['Exmo'], operators), '');
});

test('does not auto-select an ambiguous operator alias', () => {
  assert.equal(matchIndependentOperator(['ROS'], operators), '');
  assert.equal(matchIndependentOperator(['Unknown customer'], operators), '');
});
