import type { Express } from 'express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createExpressApp } from '../server/app';

let cachedApp: Express | null = null;

export function getVercelApp(): Express {
  if (!cachedApp) {
    cachedApp = createExpressApp();
  }
  return cachedApp;
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const app = getVercelApp();
  app(req as any, res as any);
}
