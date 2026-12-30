import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody } from '../../server/chatCore.ts';
import { sendImmediatePush, testPushRequestSchema } from '../../server/pushCore.ts';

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
  const parsed = testPushRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { code: 'INVALID_REQUEST', message: 'Invalid push test payload.' });
    return;
  }

  const result = await sendImmediatePush(parsed.data.subscription, {
    id: `test-${Date.now()}`,
    title: parsed.data.title || 'Take a quick breath & sip some water!',
    toneName: parsed.data.toneName || 'Bright',
    voiceId: parsed.data.voiceId || 'Zephyr',
    dueAtMs: Date.now(),
  });

  if (!result.ok) {
    sendJson(res, result.statusCode === 410 || result.statusCode === 404 ? 410 : 502, {
      ok: false,
      code: 'PUSH_FAILED',
      message: result.error,
    });
    return;
  }

  sendJson(res, 200, { ok: true });
}
