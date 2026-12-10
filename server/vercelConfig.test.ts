import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveDataDir } from './db';
import { resolvePrivateStorageRoot } from './storage';

test('vercel.json configures Vite build output, serverless migrations bundle, and API/SPA rewrites', () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
  const config = JSON.parse(raw) as {
    framework?: string;
    buildCommand?: string;
    outputDirectory?: string;
    functions?: Record<string, { maxDuration?: number; includeFiles?: string }>;
    rewrites?: Array<{ source: string; destination: string }>;
  };

  assert.equal(config.framework, 'vite');
  assert.equal(config.buildCommand, 'npm run build');
  assert.equal(config.outputDirectory, 'dist');
  assert.equal(config.functions?.['api/index.ts']?.includeFiles, 'server/migrations/**');
  assert.ok(Array.isArray(config.rewrites));
  assert.deepEqual(config.rewrites?.[0], { source: '/api/(.*)', destination: '/api/index' });
  assert.deepEqual(config.rewrites?.[1], { source: '/((?!api/).*)', destination: '/index.html' });
});

test('server storage and SQLite path resolvers use os.tmpdir() on Vercel and explicit overrides locally', () => {
  const vercelEnv = { VERCEL: '1' } as NodeJS.ProcessEnv;
  assert.equal(resolveDataDir(vercelEnv), path.join(os.tmpdir(), 'project-market-data'));
  assert.equal(
    resolvePrivateStorageRoot(vercelEnv),
    path.join(os.tmpdir(), 'project-market-storage'),
  );

  const customEnv = {
    VERCEL: '1',
    DATA_DIR: '/custom/sqlite-dir',
    STORAGE_DIR: '/custom/storage-dir',
  } as NodeJS.ProcessEnv;
  assert.equal(resolveDataDir(customEnv), path.resolve('/custom/sqlite-dir'));
  assert.equal(resolvePrivateStorageRoot(customEnv), path.resolve('/custom/storage-dir'));

  const localEnv = {} as NodeJS.ProcessEnv;
  assert.equal(resolveDataDir(localEnv), path.resolve(process.cwd(), 'data'));
  assert.equal(
    resolvePrivateStorageRoot(localEnv),
    path.resolve(process.cwd(), 'storage_private'),
  );
});

test('Vercel serverless entrypoint exports default handler and serves /api/health', async () => {
  const mod = await import('../api/index');
  assert.equal(typeof mod.default, 'function');
  const app = mod.getVercelApp();

  await new Promise<void>((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      try {
        const addr = server.address();
        assert.ok(addr && typeof addr === 'object');
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as { status: string; service: string; currency: string };
        assert.equal(body.status, 'ok');
        assert.equal(body.service, 'project-market');
        assert.equal(body.currency, 'INR');
        resolve();
      } catch (err) {
        reject(err);
      } finally {
        server.close();
      }
    });
  });
});
