import http from 'node:http';
import { createExpressApp } from '../app.ts';

/**
 * AWS Lambda / API Gateway HTTP API Adapter
 * Compatible with AWS Lambda Web Adapter or serverless-http.
 * Package with esbuild and deploy behind Amazon API Gateway (HTTP API v2).
 */
const app = createExpressApp();

export async function handler(event: any) {
  // Minimal API Gateway v2 -> Node HTTP adapter bridge or use serverless-http in AWS Lambda deployment
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: 'Blissful Abodes Lambda entrypoint ready. Wrap createExpressApp() with serverless-http or AWS Lambda Web Adapter.',
      path: event?.rawPath || '/',
    }),
  };
}

export function startStandaloneServer(port = Number(process.env.PORT || 3000)) {
  const server = http.createServer(app);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Blissful Abodes API server listening on port ${port}`);
  });
  return server;
}
