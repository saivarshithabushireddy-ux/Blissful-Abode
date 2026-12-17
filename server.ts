import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { env } from './server/config/env.ts';
import { createExpressApp } from './server/app.ts';

async function bootstrap() {
  const app = createExpressApp();

  if (env.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`Blissful Abodes server running at http://0.0.0.0:${env.port} (${env.nodeEnv})`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Blissful Abodes server:', err);
  process.exit(1);
});
