import test from 'node:test';
import assert from 'node:assert/strict';
import { featureA } from '../src/features/a.js';
import { routes } from '../src/routes/index.js';
import { page } from '../src/ui/page.js';

test('@F-101 featureA, route and button', () => {
  assert.equal(featureA(), 'A');
  assert.ok(routes.some((r) => r.path === '/api/demo-a'));
  assert.ok(page.includes('data-testid="btn-demo-a"'));
});
