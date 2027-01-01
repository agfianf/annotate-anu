import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bucketFinding, shortCount } from './finding.ts';

const say = (share: string, bucket: string) => `${share} images are ${bucket}`;

test('a chart says what its longest bar is', () => {
  assert.equal(bucketFinding([{ bucket: 'small', count: 1 }, { bucket: 'large', count: 3 }], say), '75% of the images are large');
  assert.equal(bucketFinding([{ bucket: 'small', count: 0 }, { bucket: 'large', count: 3 }], say), 'All images are large');
  assert.equal(bucketFinding([{ bucket: 'small', count: 1 }, { bucket: 'large', count: 999 }], say), '99% of the images are large');
  assert.equal(bucketFinding([{ bucket: 'small', count: 0 }], say), undefined);
  assert.equal(bucketFinding([], say), undefined);
});

test('the number of a bar gets shorter where it has no room', () => {
  assert.equal(shortCount(999, 3), '999');
  assert.equal(shortCount(1234, 4), '1.2K');
  assert.equal(shortCount(12345, 4), '12K');
  assert.equal(shortCount(1234, 1), undefined);
});
