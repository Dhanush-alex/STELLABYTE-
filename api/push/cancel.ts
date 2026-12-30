import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody } from '../../server/chatCore.ts';
import { cancelPushReminder, cancelPushRequestSchema } from '../../server/pushCore.ts';

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED', message: 'Only POST requests are allowed.' });
    return;
  }

  const body = await readJsonBody(req);
  const parsed = cancelPushRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { code: 'INVALID_REQUEST', message: 'Invalid reminder id.' });
    return;
  }

  cancelPushReminder(parsed.data.id);
  sendJson(res, 200, { ok: true });
}
