import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createGeminiClient,
  followupsRequestSchema,
  MODEL_ID,
  readJsonBody,
} from '../../server/chatCore.ts';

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
  const parsed = followupsRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { suggestions: [] });
    return;
  }

  try {
    const ai = createGeminiClient();
    const { userMessage, assistantMessage } = parsed.data;
    const context = `User asked:\n${userMessage}\n\nSTELLABYTE Y1 replied:\n${assistantMessage}`;

    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: context,
      system_instruction:
        'Generate exactly 3 short, natural follow-up questions or prompts the user might want to ask next. Each must be under 9 words, plain text, no numbering, no bullets, no quotes, no emojis, one per line. Never mention Gemini or Google.',
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const lines = (interaction.output_text ?? '')
      .split('\n')
      .map((line) =>
        line
          .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
          .replace(/^["'`]+|["'`]+$/g, '')
          .trim()
      )
      .filter((line) => line.length >= 6 && line.length <= 80)
      .slice(0, 3);

    sendJson(res, 200, { suggestions: lines });
  } catch (error) {
    console.error(
      '[STELLABYTE Y1 followups error]:',
      error instanceof Error ? error.message : String(error)
    );
    sendJson(res, 200, { suggestions: [] });
  }
}
