import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimAccountInitialPrint } from './accountInitialPrint.mjs';

test('recovery cannot dispatch the same order or invoice initial print twice', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.equal(claimAccountInitialPrint({ type: 'pedido', id: 915001, storage }), true);
  assert.equal(claimAccountInitialPrint({ type: 'pedido', id: 915001, storage }), false);
  assert.equal(claimAccountInitialPrint({ type: 'pedido', id: 915002, storage }), true);
  assert.equal(claimAccountInitialPrint({ type: 'factura', id: 915001, storage }), true);
  assert.equal(claimAccountInitialPrint({ type: 'factura', id: 915001, storage }), false);
  assert.equal(values.size, 3);
});

test('an unconfirmed result cannot claim a print', () => {
  assert.equal(claimAccountInitialPrint({ type: 'factura', id: null, storage: null }), false);
});
