import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import express from 'express';
import type { RequestHandler } from 'express';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Direct runs must not write Brain state into the repository data directory.
if (!process.env.MARINEDRIVE_DATA_DIR) {
  process.env.MARINEDRIVE_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'md-brain-routes-'));
}

import { registerMarineDriveBrainRoutes } from '../server/routes/marineDriveBrainRoutes.js';

const routeSource = fs.readFileSync('server/routes/marineDriveBrainRoutes.ts', 'utf8');
const serverSource = fs.readFileSync('server.ts', 'utf8');

test('Brain route is registered with verified identity and never offers LIVE control', async () => {
  assert.ok(routeSource.includes("app.get('/api/marinedrive/brain', requireTerminalAuth"), 'Brain route must require auth middleware');
  assert.ok(serverSource.includes('registerMarineDriveBrainRoutes(app, requirePrivate);'), 'server.ts must register the Brain route with verified identity (Job 1)');

  const requireTerminalAuth: RequestHandler = (req, res, next) => {
    if (req.headers['x-terminal-token']) return next();
    res.status(401).json({ success: false, message: 'unauthorized' });
  };

  const app = express();
  registerMarineDriveBrainRoutes(app, requireTerminalAuth);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    assert.equal((await fetch(`${url}/api/marinedrive/brain`)).status, 401);
    const ok = await fetch(`${url}/api/marinedrive/brain`, { headers: { 'x-terminal-token': 'test' } });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.success, true);
    assert.equal(body.snapshot.liveAutonomous, false);
    assert.equal(body.snapshot.forbidden.enableLive, false);
    assert.equal(body.snapshot.forbidden.disableStrategies, false);
    assert.equal(body.snapshot.version, 'MD_BRAIN_V1');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
