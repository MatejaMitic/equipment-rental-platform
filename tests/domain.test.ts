import test from 'node:test';
import assert from 'node:assert/strict';
import { amountForSeconds } from '../server/domain.ts';

test('obračun koristi stvarne sekunde i zaokruživanje polovine pare naviše', () => {
  const rate = 12_000;
  assert.equal(amountForSeconds(rate, 0), 0);
  assert.equal(amountForSeconds(rate, 1), 3);
  assert.equal(amountForSeconds(rate, 3_599), 11_997);
  assert.equal(amountForSeconds(rate, 3_600), 12_000);
  assert.equal(amountForSeconds(rate, 3_601), 12_003);
  assert.equal(amountForSeconds(1_800, 1), 1);
});

test('obračun odbija neispravne ili prevelike vrednosti', () => {
  assert.throws(() => amountForSeconds(0, 1), /Neispravni podaci/);
  assert.throws(() => amountForSeconds(100, -1), /Neispravni podaci/);
  assert.throws(() => amountForSeconds(100, 1.5), /Neispravni podaci/);
});
