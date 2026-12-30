import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody } from '../../server/chatCore.ts';
import {
  companionSpeakRequestSchema,
  synthesizeCompanionSpeech,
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
  const parsed = companionSpeakRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { code: 'INVALID_REQUEST', message: 'Invalid speech synthesis payload.' });
    return;
  }

  try {
    const result = await synthesizeCompanionSpeech({
      text: parsed.data.text,
      voice: parsed.data.voice ?? 'Zephyr',
      locale: parsed.data.locale ?? 'en-US',
      emotion: parsed.data.emotion ?? 'happy',
    });
    sendJson(res, 200, result);
  } catch (error) {
    console.error(
      '[STELLABYTE Y1 companion speak error]:',
      error instanceof Error ? error.message : String(error)
    );
    sendJson(res, 502, {
      code: 'SPEECH_UNAVAILABLE',
      message: 'Voice audio is temporarily unavailable.',
    });
  }
}
