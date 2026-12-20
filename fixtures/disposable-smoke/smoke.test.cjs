const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('container receives the requested Node environment and a fresh writable copy', () => {
  const observed = new Intl.DateTimeFormat().resolvedOptions();
  const canonical = (timeZone) =>
    new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  assert.equal(observed.timeZone, canonical(process.env.TZ));
  assert.equal(
    observed.locale,
    process.env.LANG.split('.')[0].replace('_', '-'),
  );
  assert.equal(process.env.GEMINI_API_KEY, undefined);
  fs.writeFileSync('fixture-write-marker', 'disposable', { flag: 'wx' });
});
