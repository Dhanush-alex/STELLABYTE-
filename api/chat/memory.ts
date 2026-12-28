import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createGeminiClient,
  memoryExtractRequestSchema,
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
  const parsed = memoryExtractRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, { memories: [] });
    return;
  }

  try {
    const ai = createGeminiClient();
    const { userMessage, assistantMessage, existingMemories = [] } = parsed.data;
    const context = [
      existingMemories.length > 0
        ? `Already remembered facts:\n${existingMemories.map((m) => `- ${m}`).join('\n')}`
        : 'Already remembered facts: (none)',
      `Latest user message:\n${userMessage}`,
      assistantMessage ? `Latest assistant reply:\n${assistantMessage.slice(0, 800)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: context,
      system_instruction:
        'Extract only durable, useful facts worth remembering about the user across future conversations (e.g., name, role, preferences, ongoing projects, goals, location, tech stack, favorite topics). Do NOT repeat facts already remembered. Do NOT save temporary greetings, trivia, passwords, or secrets. Output 0 to 3 short third-person facts, one per line, plain text, no bullets, no numbering, no quotes. If nothing new is worth remembering, output EXACTLY NONE.',
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const raw = (interaction.output_text ?? '').trim();
    if (!raw || raw.toUpperCase() === 'NONE') {
      sendJson(res, 200, { memories: [] });
      return;
    }

    const memories = raw
      .split('\n')
      .map((line) =>
        line
          .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
          .replace(/^["'`]+|["'`]+$/g, '')
          .trim()
      )
      .filter((line) => line.length >= 6 && line.length <= 200 && line.toUpperCase() !== 'NONE')
      .slice(0, 3);

    sendJson(res, 200, { memories });
  } catch (error) {
    console.error(
      '[STELLABYTE Y1 memory extract error]:',
      error instanceof Error ? error.message : String(error)
    );
    sendJson(res, 200, { memories: [] });
  }
}
