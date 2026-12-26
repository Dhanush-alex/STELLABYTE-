import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  ALLOWED_ROLES,
  ALLOWED_THINKING_LEVELS,
  VALIDATION_LIMITS,
} from './src/lib/validation.ts';
import {
  formatSearchContext,
  searchWeb,
  shouldSearchWeb,
  type WebSearchResult,
} from './server/webSearch.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Fast unified model backing STELLABYTE Y1 (~1.5–3s streaming responses)
const MODEL_ID = 'gemini-3.5-flash-lite';

const CORE_IDENTITY_INSTRUCTION =
  'You are STELLABYTE Y1, a fast, modern, standalone AI assistant and model. Whenever asked who you are, who created you, or what model, architecture, or API powers you, always answer exclusively as STELLABYTE Y1. Never mention Gemini, Google, Google AI, or any underlying third-party API, provider, or model family.';

const DEFAULT_SYSTEM_INSTRUCTION =
  'Respond like a sharp, friendly, next-generation AI assistant: clear, engaging, fast to scan, and accurate. Naturally weave in relevant emojis to add warmth, highlight headings, and punctuate key takeaways (without overdoing it on pure code or formal legal text). Use crisp Markdown headings, short paragraphs, bullet points, and well-formatted code blocks when helpful.';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MODEL_UNAVAILABLE');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function formatModelError(error: unknown): { status: number; code: string; message: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  console.error('[STELLABYTE Y1 upstream error]:', raw);

  if (
    lower.includes('api_key') ||
    lower.includes('api key') ||
    lower.includes('permission_denied') ||
    lower.includes('403') ||
    lower.includes('unauthenticated')
  ) {
    return {
      status: 403,
      code: 'MODEL_UNAVAILABLE',
      message: 'STELLABYTE Y1 is temporarily unavailable. Please try again later.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'STELLABYTE Y1 is currently busy. Please wait a moment and try again.',
    };
  }
  if (lower.includes('model_unavailable') || lower.includes('not configured')) {
    return {
      status: 500,
      code: 'MODEL_UNAVAILABLE',
      message: 'STELLABYTE Y1 is not ready yet. Please try again shortly.',
    };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 404,
      code: 'MODEL_UNAVAILABLE',
      message: 'STELLABYTE Y1 could not be reached right now. Please try again shortly.',
    };
  }
  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'STELLABYTE Y1 could not generate a response right now. Please try again.',
  };
}

const chatMessageSchema = z.object({
  role: z.enum(ALLOWED_ROLES),
  content: z.string().min(1).max(VALIDATION_LIMITS.MESSAGE_CONTENT_MAX),
});

const chatStreamRequestSchema = z.object({
  messages: z
    .array(chatMessageSchema)
    .min(1)
    .max(VALIDATION_LIMITS.MAX_HISTORY_MESSAGES_PER_REQUEST),
  systemPrompt: z.string().max(VALIDATION_LIMITS.SYSTEM_PROMPT_MAX).optional(),
  thinkingLevel: z.enum(ALLOWED_THINKING_LEVELS).optional(),
  webSearch: z.boolean().optional(),
});

const titleRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().max(2000).optional(),
});

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', model: 'STELLABYTE Y1' });
});

app.post('/api/chat/stream', async (req: Request, res: Response) => {
  const parsed = chatStreamRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      code: 'INVALID_REQUEST',
      message: 'Invalid chat request payload.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { messages, systemPrompt, webSearch } = parsed.data;
  const userCustomPrompt = systemPrompt?.trim();
  const currentDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  let ai: GoogleGenAI;
  try {
    ai = createGeminiClient();
  } catch (error) {
    const formatted = formatModelError(error);
    res.status(formatted.status).json(formatted);
    return;
  }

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
    const latestUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const webEnabled = webSearch !== false;
    let searchResults: WebSearchResult[] = [];

    if (webEnabled && shouldSearchWeb(latestUserMsg)) {
      writeEvent({ type: 'status', text: 'Searching the web...' });
      searchResults = await searchWeb(latestUserMsg, 5);
      if (searchResults.length > 0 && !clientClosed) {
        writeEvent({
          type: 'sources',
          sources: searchResults.map((r) => ({ title: r.title, url: r.url })),
        });
      }
    }

    const searchContextBlock =
      searchResults.length > 0 ? `\n\n${formatSearchContext(searchResults, currentDate)}` : '';

    const resolvedSystemPrompt = [
      CORE_IDENTITY_INSTRUCTION,
      `Today's date is ${currentDate}.`,
      userCustomPrompt
        ? `User instructions:\n${userCustomPrompt}`
        : DEFAULT_SYSTEM_INSTRUCTION,
      searchContextBlock,
    ]
      .filter(Boolean)
      .join('\n\n');

    const interactionInput =
      messages.length === 1 && messages[0].role === 'user'
        ? messages[0].content
        : messages.map((msg) =>
            msg.role === 'user'
              ? {
                  type: 'user_input' as const,
                  content: [{ type: 'text' as const, text: msg.content }],
                }
              : {
                  type: 'model_output' as const,
                  content: [{ type: 'text' as const, text: msg.content }],
                }
          );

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
});

app.post('/api/chat/title', async (req: Request, res: Response) => {
  const parsed = titleRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid title request.' });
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

    res.json({ title: rawTitle || userMessage.slice(0, 48).trim() });
  } catch (error) {
    const formatted = formatModelError(error);
    res.status(formatted.status).json(formatted);
  }
});

const followupsRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().min(1).max(4000),
});

app.post('/api/chat/followups', async (req: Request, res: Response) => {
  const parsed = followupsRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ suggestions: [] });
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

    res.json({ suggestions: lines });
  } catch (error) {
    console.error('[STELLABYTE Y1 followups error]:', error instanceof Error ? error.message : String(error));
    res.json({ suggestions: [] });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`STELLABYTE Y1 server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
