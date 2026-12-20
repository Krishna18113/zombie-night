const { test } = require('node:test');
const assert = require('node:assert/strict');

const timezone = process.env.TZ === 'Asia/Kolkata';
const locale = new Intl.DateTimeFormat().resolvedOptions().locale === 'de-DE';

test('disposable timezone defect', () => {
  assert.equal(timezone, false, 'disposable timezone assumption');
});
test('disposable locale defect', () => {
  assert.equal(locale, false, 'disposable locale assumption');
});
test('disposable interaction defect', () => {
  assert.equal(timezone && locale, false, 'disposable combined assumption');
});
