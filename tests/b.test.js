import test from 'node:test';
import assert from 'node:assert/strict';
import { featureB } from '../src/features/b.js';
import { routes } from '../src/routes/index.js';
import { page } from '../src/ui/page.js';

test('@F-102 featureB, route and button', () => {
  assert.equal(featureB(), 'B');
  assert.ok(routes.some((r) => r.path === '/api/demo-b'));
  assert.ok(page.includes('data-testid="btn-demo-b"'));
});
