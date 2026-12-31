import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeMailHtml, textFromMailHtml } from '../src/mail-content.js';

test('sanitizes active and tracking content while preserving email formatting', () => {
  const clean = sanitizeMailHtml('<p onclick="steal()">Hello <strong>team</strong></p><script>steal()</script><img src="https://tracker.test/pixel"><a href="javascript:steal()">bad</a><a href="https://example.test">safe</a>');
  assert.match(clean, /<strong>team<\/strong>/);
  assert.match(clean, /href="https:\/\/example\.test"/);
  assert.match(clean, /noopener noreferrer/);
  assert.doesNotMatch(clean, /script|onclick|img|javascript/i);
});

test('creates a readable plain-text fallback from HTML', () => {
  assert.equal(textFromMailHtml('<p>Hello &amp; welcome</p><ul><li>First</li><li>Second</li></ul>'), 'Hello & welcome\n\nFirst\nSecond');
});

test('preserves safe compose formatting and removes unsafe CSS', () => {
  const clean = sanitizeMailHtml('<h2 style="text-align:center;color:#345c9c;background-image:url(https://tracker.test/x)">Title</h2><font face="Georgia" size="5" color="#ff0000">Important</font><div style="position:fixed;margin-left:40px">Indented</div>');
  assert.match(clean, /text-align:center/);
  assert.match(clean, /color:#345c9c/);
  assert.match(clean, /<font face="Georgia" size="5" color="#ff0000">Important<\/font>/);
  assert.match(clean, /margin-left:40px/);
  assert.doesNotMatch(clean, /background-image|tracker|position:fixed/);
});
