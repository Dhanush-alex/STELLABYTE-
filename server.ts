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
  memoryExtractRequestSchema,
  MODEL_ID,
  titleRequestSchema,
} from './server/chatCore.ts';
import {
  formatSearchContext,
  searchWeb,
  shouldSearchWeb,
  type WebSearchResult,
} from './server/webSearch.ts';
import {
  companionChatRequestSchema,
  companionSpeakRequestSchema,
  companionVoiceTurnRequestSchema,
  extractCompanionReminder,
  generateCompanionReply,
  inferCompanionEmotion,
  looksLikeReminderRequest,
  streamNativeAudioToVoiceTurn,
  streamNativeVoiceTurn,
  synthesizeCompanionSpeech,
} from './server/companionCore.ts';
import {
  cancelPushReminder,
  cancelPushRequestSchema,
  getVapidPublicKey,
  isVapidFromEnv,
  pushSubscriptionSchema,
  schedulePushReminder,
  schedulePushRequestSchema,
  sendImmediatePush,
  startPushScheduler,
  testPushRequestSchema,
  upsertSubscription,
} from './server/pushCore.ts';
import { VALIDATION_LIMITS } from './src/lib/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '12mb' }));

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

  const { messages, systemPrompt, webSearch, memoryContext } = parsed.data;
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

app.post('/api/chat/memory', async (req: Request, res: Response) => {
  const parsed = memoryExtractRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ memories: [] });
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
      res.json({ memories: [] });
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

    res.json({ memories });
  } catch (error) {
    console.error(
      '[STELLABYTE Y1 memory extract error]:',
      error instanceof Error ? error.message : String(error)
    );
    res.json({ memories: [] });
  }
});

app.post('/api/companion/chat', async (req: Request, res: Response) => {
  const parsed = companionChatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid voice chat payload.' });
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
    res.json(result);
  } catch (error) {
    const formatted = formatModelError(error);
    res.status(formatted.status).json(formatted);
  }
});

app.post('/api/companion/speak', async (req: Request, res: Response) => {
  const parsed = companionSpeakRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid speech synthesis payload.' });
    return;
  }

  try {
    const result = await synthesizeCompanionSpeech({
      text: parsed.data.text,
      voice: parsed.data.voice ?? 'Zephyr',
      locale: parsed.data.locale ?? 'en-US',
      emotion: parsed.data.emotion ?? 'happy',
    });
    res.json(result);
  } catch (error) {
    console.error(
      '[STELLABYTE Y1 companion speak error]:',
      error instanceof Error ? error.message : String(error)
    );
    res.status(502).json({
      code: 'SPEECH_UNAVAILABLE',
      message: 'Voice audio is temporarily unavailable.',
    });
  }
});

app.post('/api/companion/turn', async (req: Request, res: Response) => {
  const parsed = companionChatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid ORBITS request payload.' });
    return;
  }

  const voice = parsed.data.voice ?? 'Zephyr';
  const locale = parsed.data.locale ?? 'en-US';
  const latestUser =
    [...parsed.data.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const initialEmotion = inferCompanionEmotion(latestUser);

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
});

app.post('/api/companion/voice-turn', async (req: Request, res: Response) => {
  const parsed = companionVoiceTurnRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid ORBITS audio payload.' });
    return;
  }

  const voice = parsed.data.voice ?? 'Zephyr';
  const locale = parsed.data.locale ?? 'en-US';
  const history = parsed.data.messages ?? [];

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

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

  let reminderPromise: Promise<unknown> | null = null;
  let userTranscriptAccum = '';
  let checkedReminder = false;

  const maybeExtractReminder = () => {
    if (checkedReminder) return;
    if (!looksLikeReminderRequest(userTranscriptAccum)) return;
    checkedReminder = true;
    const snapshot = userTranscriptAccum.trim();
    reminderPromise = extractCompanionReminder(
      snapshot,
      parsed.data.clientNowMs,
      parsed.data.clientTzOffsetMin
    ).then((reminder) => {
      if (reminder && !clientClosed) {
        writeEvent({ type: 'reminder', reminder });
      }
      return reminder;
    });
  };

  try {
    const { userTranscript, assistantTranscript, audioChunks } =
      await streamNativeAudioToVoiceTurn(
        {
          audioBase64: parsed.data.audioBase64,
          mimeType: parsed.data.mimeType,
          messages: history,
          voice,
          locale,
          clientNowMs: parsed.data.clientNowMs,
          clientTzOffsetMin: parsed.data.clientTzOffsetMin,
        },
        {
          onUserTranscriptDelta: (text) => {
            userTranscriptAccum += text;
            writeEvent({ type: 'user_transcript', text });
          },
          onUserTranscriptComplete: (full) => {
            userTranscriptAccum = full;
            maybeExtractReminder();
            const emotion = inferCompanionEmotion(full);
            writeEvent({ type: 'emotion', emotion });
          },
          onTranscriptDelta: (text) => writeEvent({ type: 'transcript', text }),
          onAudioChunk: (data) => writeEvent({ type: 'audio', data }),
        },
        () => clientClosed
      );

    maybeExtractReminder();
    if (reminderPromise) {
      await reminderPromise;
    }

    if (!clientClosed) {
      const finalEmotion = inferCompanionEmotion(userTranscript, assistantTranscript);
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
});

app.get('/api/push/config', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    enabled: true,
    publicKey: getVapidPublicKey(),
    persistent: isVapidFromEnv(),
  });
});

app.post('/api/push/subscribe', (req: Request, res: Response) => {
  const parsed = pushSubscriptionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid push subscription.' });
    return;
  }
  upsertSubscription(parsed.data);
  res.json({ ok: true });
});

app.post('/api/push/schedule', (req: Request, res: Response) => {
  const parsed = schedulePushRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid scheduled push payload.' });
    return;
  }
  schedulePushReminder(parsed.data.subscription, parsed.data.reminder);
  res.json({ ok: true });
});

app.post('/api/push/cancel', (req: Request, res: Response) => {
  const parsed = cancelPushRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid reminder id.' });
    return;
  }
  cancelPushReminder(parsed.data.id);
  res.json({ ok: true });
});

app.post('/api/push/test', async (req: Request, res: Response) => {
  const parsed = testPushRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: 'Invalid push test payload.' });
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
    res.status(result.statusCode === 410 || result.statusCode === 404 ? 410 : 502).json({
      ok: false,
      code: 'PUSH_FAILED',
      message: result.error,
    });
    return;
  }
  res.json({ ok: true });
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
    startPushScheduler();
    console.log(`STELLABYTE Y1 server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
