const { test } = require('node:test');
const assert = require('node:assert/strict');
const { businessDay } = require('./business-date.cjs');

test('business day uses UTC', () => {
  assert.equal(
    businessDay('2025-01-02T00:30:00Z'),
    2,
    'business day must use the UTC date',
  );
});
