import type { IncomingMessage, ServerResponse } from 'node:http';
import { getVapidPublicKey, isVapidFromEnv } from '../../server/pushCore.ts';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ code: 'METHOD_NOT_ALLOWED', message: 'Only GET requests are allowed.' }));
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      enabled: true,
      publicKey: getVapidPublicKey(),
      persistent: isVapidFromEnv(),
    })
  );
}
