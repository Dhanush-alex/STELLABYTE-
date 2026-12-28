import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildInteractionInput,
  buildResolvedSystemPrompt,
  chatStreamRequestSchema,
  createGeminiClient,
  formatModelError,
  getCurrentDateLabel,
  MODEL_ID,
  readJsonBody,
} from '../../server/chatCore.ts';
import {
  formatSearchContext,
  searchWeb,
  shouldSearchWeb,
  type WebSearchResult,
} from '../../server/webSearch.ts';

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
  const parsed = chatStreamRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      code: 'INVALID_REQUEST',
      message: 'Invalid chat request payload.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { messages, systemPrompt, webSearch, memoryContext } = parsed.data;
  const userCustomPrompt = systemPrompt?.trim();
  const currentDate = getCurrentDateLabel();

  let ai;
  try {
    ai = createGeminiClient();
  } catch (error) {
    const formatted = formatModelError(error);
    sendJson(res, formatted.status, formatted);
    return;
  }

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

  res.write(': connected\n\n');
  const keepaliveTimer = setInterval(() => {
    if (!clientClosed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 10000);

  const writeEvent = (payload: Record<string, unknown>) => {
    if (!clientClosed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    const latestUserEntry = [...messages].reverse().find((m) => m.role === 'user');
    const latestUserMsg = latestUserEntry?.content ?? '';
    const latestUserHasImages = Boolean(latestUserEntry?.images && latestUserEntry.images.length > 0);
    const webEnabled = webSearch !== false;
    let searchResults: WebSearchResult[] = [];

    if (webEnabled && !latestUserHasImages && shouldSearchWeb(latestUserMsg)) {
      writeEvent({ type: 'status', text: 'Fetching live updates...' });
      searchResults = await searchWeb(latestUserMsg, 6);
      if (searchResults.length > 0 && !clientClosed) {
        writeEvent({
          type: 'sources',
          sources: searchResults.map((r) => ({
            title: r.title,
            url: r.url,
            ...(r.source ? { source: r.source } : {}),
          })),
        });
      }
    }

    const searchContextBlock =
      searchResults.length > 0 ? `\n\n${formatSearchContext(searchResults, currentDate)}` : '';

    const resolvedSystemPrompt = buildResolvedSystemPrompt(
      currentDate,
      userCustomPrompt,
      searchContextBlock,
      memoryContext
    );

    const interactionInput = buildInteractionInput(messages);

    const stream = await ai.interactions.create({
      model: MODEL_ID,
      input: interactionInput,
      system_instruction: resolvedSystemPrompt,
      generation_config: { thinking_level: 'minimal' },
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (clientClosed) {
        break;
      }
      if (
        event.event_type === 'step.delta' &&
        event.delta &&
        event.delta.type === 'text' &&
        event.delta.text
      ) {
        writeEvent({ type: 'delta', text: event.delta.text });
      }
    }

    if (!clientClosed) {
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
    clearInterval(keepaliveTimer);
    if (!res.writableEnded) {
      res.end();
    }
  }
}
