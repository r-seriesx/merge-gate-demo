import { featureA } from '../features/a.js';
import { featureB } from '../features/b.js';
import { featureC } from '../features/c.js';
export const routes = [
  { method: 'GET', path: '/api/demo-a', handler: featureA },
  { method: 'GET', path: '/api/demo-b', handler: featureB },
  { method: 'GET', path: '/api/demo-c', handler: featureC },
];
