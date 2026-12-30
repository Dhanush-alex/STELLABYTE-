import type { IncomingMessage, ServerResponse } from 'node:http';
import { formatModelError, readJsonBody } from '../../server/chatCore.ts';
import {
  companionChatRequestSchema,
  extractCompanionReminder,
  inferCompanionEmotion,
  looksLikeReminderRequest,
  streamNativeVoiceTurn,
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
    sendJson(res, 400, { code: 'INVALID_REQUEST', message: 'Invalid ORBITS request payload.' });
    return;
  }

  const voice = parsed.data.voice ?? 'Zephyr';
  const locale = parsed.data.locale ?? 'en-US';
  const latestUser =
    [...parsed.data.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const initialEmotion = inferCompanionEmotion(latestUser);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  const writeEvent = (payload: Record<string, unknown>) => {
    if (!clientClosed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    // Only invoke reminder extraction when the user actually mentions a reminder/alarm/timer (0ms overhead otherwise)
    const reminderPromise = looksLikeReminderRequest(latestUser)
      ? extractCompanionReminder(
          latestUser,
          parsed.data.clientNowMs,
          parsed.data.clientTzOffsetMin
        ).then((reminder) => {
          if (reminder && !clientClosed) {
            writeEvent({ type: 'reminder', reminder });
          }
          return reminder;
        })
      : Promise.resolve(null);

    writeEvent({ type: 'emotion', emotion: initialEmotion });

    const { transcript, audioChunks } = await streamNativeVoiceTurn(
      {
        messages: parsed.data.messages,
        voice,
        locale,
        clientNowMs: parsed.data.clientNowMs,
        clientTzOffsetMin: parsed.data.clientTzOffsetMin,
      },
      {
        onTranscriptDelta: (text) => writeEvent({ type: 'transcript', text }),
        onAudioChunk: (data) => writeEvent({ type: 'audio', data }),
      },
      () => clientClosed
    );

    await reminderPromise;

    if (!clientClosed) {
      const finalEmotion = inferCompanionEmotion(latestUser, transcript);
      writeEvent({ type: 'emotion', emotion: finalEmotion });
      if (audioChunks === 0) {
        writeEvent({ type: 'audio_unavailable' });
      }
      writeEvent({ type: 'done' });
    }
  } catch (error) {
    if (!clientClosed) {
      const formatted = formatModelError(error);
      writeEvent({
        type: 'error',
        code: formatted.code,
        message: formatted.message,
      });
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
}
