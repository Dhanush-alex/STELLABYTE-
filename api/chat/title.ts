import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createGeminiClient,
  formatModelError,
  MODEL_ID,
  readJsonBody,
  titleRequestSchema,
} from '../../server/chatCore.ts';
import { VALIDATION_LIMITS } from '../../src/lib/validation.ts';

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
  const parsed = titleRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { code: 'INVALID_REQUEST', message: 'Invalid title request.' });
    return;
  }

  try {
    const ai = createGeminiClient();
    const { userMessage, assistantMessage } = parsed.data;
    const context = assistantMessage
      ? `User message:\n${userMessage}\n\nAssistant reply:\n${assistantMessage}`
      : `User message:\n${userMessage}`;

    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: context,
      system_instruction:
        'Generate a concise, plain-text chat title (3 to 6 words, title case, no quotes, no trailing punctuation, no markdown, no emojis).',
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const rawTitle = (interaction.output_text ?? '')
      .replace(/["'`#*_\n\r]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, VALIDATION_LIMITS.CONVERSATION_TITLE_MAX);

    sendJson(res, 200, { title: rawTitle || userMessage.slice(0, 48).trim() });
  } catch (error) {
    const formatted = formatModelError(error);
    sendJson(res, formatted.status, formatted);
  }
}
