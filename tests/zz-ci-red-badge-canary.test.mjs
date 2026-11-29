// Temporary canary: proves the CI badge turns RED on test failure.
// Remove after verification.
import {test} from 'node:test';
import assert from 'node:assert';
test('deliberate failure - CI must show red', () => {
  assert.ok(false, 'canary failure');
});
