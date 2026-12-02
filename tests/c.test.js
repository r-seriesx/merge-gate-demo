import test from 'node:test';
import assert from 'node:assert/strict';
import { featureC } from '../src/features/c.js';
import { routes } from '../src/routes/index.js';
import { page } from '../src/ui/page.js';

test('@F-103 featureC, route and button', () => {
  assert.equal(featureC(), 'C');
  assert.ok(routes.some((r) => r.path === '/api/demo-c'));
  assert.ok(page.includes('data-testid="btn-demo-c"'));
});
