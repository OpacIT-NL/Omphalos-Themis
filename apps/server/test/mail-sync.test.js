import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchMessagesByUid } from '../src/mail.js';

test('incremental mail synchronization interprets its range as IMAP UIDs', () => {
  let invocation;
  const expected = {};
  const client = {
    fetch(range, query, options) {
      invocation = { range, query, options };
      return expected;
    }
  };
  const query = { uid: true, source: true, flags: true, internalDate: true };

  const result = fetchMessagesByUid(client, '408:*', query);

  assert.equal(result, expected);
  assert.deepEqual(invocation, {
    range: '408:*',
    query,
    options: { uid: true }
  });
});
