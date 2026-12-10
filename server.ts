import express, { type Express } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createExpressApp } from './server/app';
import { sanitizeErrorForLog } from './server/security';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer(): Promise<Express> {
  const app = createExpressApp();

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output missing. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Project Market listening on http://0.0.0.0:${PORT}`);
  });

  return app;
}

startServer().catch((err) => {
  console.error('Failed to start Project Market server:', sanitizeErrorForLog(err));
  process.exit(1);
});
