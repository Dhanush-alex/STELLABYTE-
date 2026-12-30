import type { IncomingMessage, ServerResponse } from 'node:http';
import { formatModelError, readJsonBody } from '../../server/chatCore.ts';
import {
  companionChatRequestSchema,
  generateCompanionReply,
} from '../../server/companionCore.ts';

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
  const parsed = companionChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { code: 'INVALID_REQUEST', message: 'Invalid voice chat payload.' });
    return;
  }

  try {
    const result = await generateCompanionReply({
      messages: parsed.data.messages,
      voice: parsed.data.voice ?? 'Zephyr',
      locale: parsed.data.locale ?? 'en-US',
      clientNowMs: parsed.data.clientNowMs,
      clientTzOffsetMin: parsed.data.clientTzOffsetMin,
    });
    sendJson(res, 200, result);
  } catch (error) {
    const formatted = formatModelError(error);
    sendJson(res, formatted.status, formatted);
  }
}
