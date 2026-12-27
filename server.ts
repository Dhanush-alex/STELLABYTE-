import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildInteractionInput,
  buildResolvedSystemPrompt,
  chatStreamRequestSchema,
  createGeminiClient,
  followupsRequestSchema,
  formatModelError,
  getCurrentDateLabel,
  MODEL_ID,
  titleRequestSchema,
} from './server/chatCore.ts';
import {
  formatSearchContext,
  searchWeb,
  shouldSearchWeb,
  type WebSearchResult,
} from './server/webSearch.ts';
import { VALIDATION_LIMITS } from './src/lib/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    model: 'STELLABYTE Y1',
    configured: Boolean(process.env.GEMINI_API_KEY),
  });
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
  const currentDate = getCurrentDateLabel();

  let ai;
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
      searchContextBlock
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
    console.error(
      '[STELLABYTE Y1 followups error]:',
      error instanceof Error ? error.message : String(error)
    );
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
