import { GoogleGenAI, Modality, ThinkingLevel, type LiveServerMessage } from '@google/genai';
import { z } from 'zod';
import { createGeminiClient, MODEL_ID } from './chatCore.ts';

export const COMPANION_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const COMPANION_LIVE_MODEL = 'gemini-4-live';

export const COMPANION_EMOTIONS = [
  'happy',
  'excited',
  'sad',
  'confused',
  'thinking',
  'idle',
] as const;

export type CompanionEmotion = (typeof COMPANION_EMOTIONS)[number];

export const COMPANION_VOICES = ['Zephyr', 'Puck', 'Kore', 'Fenrir'] as const;
export type CompanionVoiceId = (typeof COMPANION_VOICES)[number];

export const COMPANION_LOCALES = ['en-US', 'en-GB', 'en-IN', 'en-AU'] as const;
export type CompanionLocale = (typeof COMPANION_LOCALES)[number];

export interface CompanionReminderPayload {
  title: string;
  dueAtMs: number;
}

export const VOICE_PERSONAS: Record<
  CompanionVoiceId,
  { label: string; style: string; persona: string }
> = {
  Zephyr: {
    label: 'Bright',
    style: 'Bright, breezy, friendly, crisp conversational voice',
    persona: 'upbeat, sharp, warm, and encouraging',
  },
  Puck: {
    label: 'Playful',
    style: 'Playful, lively, witty, natural friend voice',
    persona: 'playful, clever, curious, and spirited',
  },
  Kore: {
    label: 'Warm',
    style: 'Gentle, warm, caring, reassuring conversational voice',
    persona: 'gentle, thoughtful, empathetic, and soothing',
  },
  Fenrir: {
    label: 'Calm',
    style: 'Calm, grounded, mellow, articulate voice',
    persona: 'calm, steady, insightful, and cozy',
  },
};

export const EMOTION_SPEECH_STYLES: Record<CompanionEmotion, string> = {
  happy: 'smiling, warm, cheerful',
  excited: 'enthusiastic, bright, delighted',
  sad: 'soft, gentle, deeply empathetic',
  confused: 'curious, lightly puzzled, friendly',
  thinking: 'thoughtful, calm, reflective',
  idle: 'natural, friendly, relaxed',
};

let cachedAudioClient: GoogleGenAI | null = null;
let cachedAudioKey: string | null = null;

export function createAudioClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('MODEL_UNAVAILABLE');
  }
  if (cachedAudioClient && cachedAudioKey === apiKey) {
    return cachedAudioClient;
  }
  cachedAudioKey = apiKey;
  cachedAudioClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedAudioClient;
}

export const companionChatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(2000),
      })
    )
    .min(1)
    .max(24),
  voice: z.enum(COMPANION_VOICES).optional(),
  locale: z.enum(COMPANION_LOCALES).optional(),
  clientNowMs: z.number().finite().optional(),
  clientTzOffsetMin: z.number().finite().min(-840).max(840).optional(),
});

export const companionSpeakRequestSchema = z.object({
  text: z.string().min(1).max(700),
  voice: z.enum(COMPANION_VOICES).optional(),
  locale: z.enum(COMPANION_LOCALES).optional(),
  emotion: z.enum(COMPANION_EMOTIONS).optional(),
});

export const companionVoiceTurnRequestSchema = z.object({
  audioBase64: z.string().min(128).max(4_000_000),
  mimeType: z.string().min(5).max(80).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(2000),
      })
    )
    .max(24)
    .optional(),
  voice: z.enum(COMPANION_VOICES).optional(),
  locale: z.enum(COMPANION_LOCALES).optional(),
  clientNowMs: z.number().finite().optional(),
  clientTzOffsetMin: z.number().finite().min(-840).max(840).optional(),
});

function sanitizeSpokenReply(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_~`#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getLocaleLabel(locale: CompanionLocale): string {
  if (locale === 'en-GB') return 'British English';
  if (locale === 'en-IN') return 'Indian English';
  if (locale === 'en-AU') return 'Australian English';
  return 'American English';
}

function formatLocalReference(clientNowMs: number, tzOffsetMin: number): string {
  const localMs = clientNowMs - tzOffsetMin * 60_000;
  const d = new Date(localMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function looksLikeReminderRequest(text: string): boolean {
  return /\b(remind|reminder|reminders|alarm|timer|notify|nudge|ping me|wake me|don't let me forget|dont let me forget)\b/i.test(
    text
  );
}

/**
 * Zero-latency emotion detector so native audio models never speak bracketed emotion tags aloud.
 */
export function inferCompanionEmotion(userText: string, replyText = ''): CompanionEmotion {
  const combined = `${userText} ${replyText}`.toLowerCase();
  if (
    /\b(sad|sorry|tired|exhausted|stressed|anxious|worried|lonely|rough day|bad day|heartbroken|depressed|cry|hurt|unfortunately|hard time|overwhelmed|rest easy)\b/.test(
      combined
    )
  ) {
    return 'sad';
  }
  if (
    /\b(awesome|amazing|congrat|congrats|dream job|yay|woohoo|celebrat|incredible|fantastic|won |passed |promoted|so happy|excited|thrilled|huge news|reminder set|got it)\b/.test(
      combined
    ) ||
    /!/.test(replyText.slice(0, 60))
  ) {
    return 'excited';
  }
  if (
    /\b(confused|not sure|unclear|huh|wait what|weird|strange|don't understand|dont understand|puzzling|hmm|curious|could you clarify)\b/.test(
      combined
    )
  ) {
    return 'confused';
  }
  if (
    /\b(why |how does|how do|explain|science|quantum|math|calculate|think|philosophy|compare|because|actually|molecules|gravity|history)\b/.test(
      combined
    )
  ) {
    return 'thinking';
  }
  return 'happy';
}

function parseReminderTag(
  rawText: string,
  nowMs: number,
  tzOffsetMin: number
): { reminder: CompanionReminderPayload | null; strippedText: string } {
  const match = /\[REMINDER:(\{[^\]\r\n]{2,400}\})\]\s*/i.exec(rawText);
  if (!match) {
    return { reminder: null, strippedText: rawText };
  }

  const strippedText = rawText.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1]) as {
      title?: unknown;
      delaySeconds?: unknown;
      localTime?: unknown;
    };
    const title =
      typeof parsed.title === 'string' ? parsed.title.replace(/\s+/g, ' ').trim().slice(0, 140) : '';
    if (!title) {
      return { reminder: null, strippedText };
    }

    let dueAtMs: number | null = null;

    if (typeof parsed.delaySeconds === 'number' && Number.isFinite(parsed.delaySeconds)) {
      const clampedDelay = Math.max(5, Math.min(365 * 24 * 3600, Math.round(parsed.delaySeconds)));
      dueAtMs = nowMs + clampedDelay * 1000;
    } else if (typeof parsed.localTime === 'string') {
      const m = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
        parsed.localTime.trim()
      );
      if (m) {
        const utcFromLocal = Date.UTC(
          Number(m[1]),
          Number(m[2]) - 1,
          Number(m[3]),
          Number(m[4]),
          Number(m[5]),
          Number(m[6] ?? '0')
        );
        const candidate = utcFromLocal + tzOffsetMin * 60_000;
        if (Number.isFinite(candidate) && candidate > nowMs - 10_000) {
          dueAtMs = Math.max(nowMs + 5_000, candidate);
        }
      }
    }

    if (!dueAtMs) {
      return { reminder: null, strippedText };
    }

    return {
      reminder: { title, dueAtMs },
      strippedText,
    };
  } catch {
    return { reminder: null, strippedText };
  }
}

/**
 * Extracts a structured reminder in parallel when the user mentions setting a reminder/alarm/timer.
 */
export async function extractCompanionReminder(
  userText: string,
  clientNowMs?: number,
  clientTzOffsetMin?: number
): Promise<CompanionReminderPayload | null> {
  if (!looksLikeReminderRequest(userText)) return null;

  const nowMs =
    typeof clientNowMs === 'number' && Number.isFinite(clientNowMs) ? clientNowMs : Date.now();
  const tzOffsetMin =
    typeof clientTzOffsetMin === 'number' && Number.isFinite(clientTzOffsetMin)
      ? clientTzOffsetMin
      : 0;
  const localRef = formatLocalReference(nowMs, tzOffsetMin);

  try {
    const ai = createGeminiClient();
    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: `Current local time: ${localRef}\nUser message: ${userText}`,
      system_instruction: [
        'Extract a reminder ONLY if the user is asking to set a reminder, timer, or alarm.',
        'If yes, output EXACTLY one JSON object with NO other text:',
        'For relative durations (e.g., "in 2 minutes", "in 30 seconds", "in 1 hour"): {"title":"Short task","delaySeconds":120}',
        'For specific clock times (e.g., "at 6:30 pm", "tomorrow at 9am"): {"title":"Short task","localTime":"YYYY-MM-DD HH:MM:00"}',
        'If NOT a reminder request, output EXACTLY: NONE',
      ].join('\n'),
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const raw = (interaction.output_text ?? '').trim();
    if (!raw || raw.toUpperCase() === 'NONE') return null;

    const jsonMatch = /\{[\s\S]*\}/.exec(raw);
    if (!jsonMatch) return null;
    const { reminder } = parseReminderTag(`[REMINDER:${jsonMatch[0]}]`, nowMs, tzOffsetMin);
    return reminder;
  } catch {
    return null;
  }
}

/**
 * Streams real native-audio voice responses directly from gemini-4-live (~0.7s to first sound!).
 * Opens a short-lived turn session inside the request so it works cleanly on both Express and Vercel.
 */
export async function streamNativeVoiceTurn(
  input: {
    messages: { role: 'user' | 'assistant'; content: string }[];
    voice: CompanionVoiceId;
    locale: CompanionLocale;
    clientNowMs?: number;
    clientTzOffsetMin?: number;
  },
  handlers: {
    onTranscriptDelta: (text: string) => void;
    onAudioChunk: (base64Pcm: string) => void;
  },
  isClosed: () => boolean
): Promise<{ transcript: string; audioChunks: number }> {
  const liveAi = createAudioClient();
  const persona = VOICE_PERSONAS[input.voice];
  const localeLabel = getLocaleLabel(input.locale);
  const nowMs =
    typeof input.clientNowMs === 'number' && Number.isFinite(input.clientNowMs)
      ? input.clientNowMs
      : Date.now();
  const tzOffsetMin =
    typeof input.clientTzOffsetMin === 'number' && Number.isFinite(input.clientTzOffsetMin)
      ? input.clientTzOffsetMin
      : 0;
  const localRef = formatLocalReference(nowMs, tzOffsetMin);

  const systemInstruction = [
    `You are ORBITS, a fast, smart, warm AI voice companion inside STELLABYTE Y1. Your tone is ${persona.persona}.`,
    `Speak naturally in ${localeLabel}. Current local date and time: ${localRef}.`,
    'Never mention Gemini, Google, or underlying APIs.',
    'Keep every answer crisp, genuinely helpful, and natural to hear aloud: 1 to 2 short sentences unless asked for more detail.',
    'Do not read out tags, brackets, markdown, or emojis. Avoid cheesy filler about your own dots or screen.',
    'If the user asks to set a reminder, warmly confirm you have set it for that time.',
  ].join(' ');

  let transcript = '';
  let audioChunks = 0;
  let resolveDone: (() => void) | null = null;
  let rejectDone: ((err: unknown) => void) | null = null;
  let settled = false;

  const done = new Promise<void>((resolve, reject) => {
    resolveDone = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    rejectDone = (err: unknown) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
  });

  let connectTimedOut = false;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;

  const connectPromise = liveAi.live.connect({
    model: COMPANION_LIVE_MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: input.voice },
        },
      },
      systemInstruction,
    },
    callbacks: {
      onmessage: (msg: LiveServerMessage) => {
        if (isClosed() || connectTimedOut) {
          resolveDone?.();
          return;
        }
        const sc = msg.serverContent;
        if (sc?.outputTranscription?.text) {
          transcript += sc.outputTranscription.text;
          handlers.onTranscriptDelta(sc.outputTranscription.text);
        }
        for (const part of sc?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            audioChunks++;
            handlers.onAudioChunk(part.inlineData.data);
          }
        }
        if (sc?.turnComplete) {
          resolveDone?.();
        }
      },
      onerror: (err: unknown) => {
        rejectDone?.(err instanceof Error ? err : new Error(String(err)));
      },
      onclose: () => {
        resolveDone?.();
      },
    },
  });

  connectPromise
    .then((lateSession) => {
      if (connectTimedOut) {
        try {
          lateSession.close();
        } catch {
          // already closed
        }
      }
    })
    .catch(() => {
      // handled by Promise.race below
    });

  let session: Awaited<typeof connectPromise>;
  try {
    session = await Promise.race([
      connectPromise,
      new Promise<never>((_, reject) => {
        connectTimer = setTimeout(() => {
          connectTimedOut = true;
          reject(new Error('VOICE_CONNECT_TIMEOUT'));
        }, 8_000);
      }),
    ]);
  } finally {
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
  }

  const timeout = setTimeout(() => {
    resolveDone?.();
  }, 22_000);

  // Close live socket promptly if client aborts/interrupts
  const closePoll = setInterval(() => {
    if (isClosed()) {
      resolveDone?.();
    }
  }, 120);

  try {
    const turns = input.messages.slice(-12).map((msg) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    }));
    session.sendClientContent({
      turns,
      turnComplete: true,
    });
    await done;
  } finally {
    clearTimeout(timeout);
    clearInterval(closePoll);
    try {
      session.close();
    } catch {
      // already closed
    }
  }

  return {
    transcript: sanitizeSpokenReply(transcript),
    audioChunks,
  };
}

/**
 * Direct audio-in -> audio-out live voice turn using gemini-4-live.
 * Accepts raw 16kHz mono 16-bit LE PCM from ANY browser/phone mic (no flaky browser SpeechRecognition!).
 */
export async function streamNativeAudioToVoiceTurn(
  input: {
    audioBase64: string;
    mimeType?: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    voice: CompanionVoiceId;
    locale: CompanionLocale;
    clientNowMs?: number;
    clientTzOffsetMin?: number;
  },
  handlers: {
    onUserTranscriptDelta: (text: string) => void;
    onUserTranscriptComplete: (fullText: string) => void;
    onTranscriptDelta: (text: string) => void;
    onAudioChunk: (base64Pcm: string) => void;
  },
  isClosed: () => boolean
): Promise<{ userTranscript: string; assistantTranscript: string; audioChunks: number }> {
  const liveAi = createAudioClient();
  const persona = VOICE_PERSONAS[input.voice];
  const localeLabel = getLocaleLabel(input.locale);
  const nowMs =
    typeof input.clientNowMs === 'number' && Number.isFinite(input.clientNowMs)
      ? input.clientNowMs
      : Date.now();
  const tzOffsetMin =
    typeof input.clientTzOffsetMin === 'number' && Number.isFinite(input.clientTzOffsetMin)
      ? input.clientTzOffsetMin
      : 0;
  const localRef = formatLocalReference(nowMs, tzOffsetMin);

  const systemInstruction = [
    `You are ORBITS, a fast, smart, warm AI voice companion inside STELLABYTE Y1. Your tone is ${persona.persona}.`,
    `Speak naturally in ${localeLabel}. Current local date and time: ${localRef}.`,
    'Never mention Gemini, Google, or underlying APIs.',
    'Listen carefully to what the user actually said and answer directly, warmly, and naturally in 1 to 2 short sentences unless asked for more detail.',
    'Do not read out tags, brackets, markdown, or emojis. Avoid cheesy filler about your own dots or screen.',
    'If the user asks to set a reminder, warmly confirm you have set it for that time.',
  ].join(' ');

  let userTranscript = '';
  let userTranscriptFinished = false;
  let assistantTranscript = '';
  let audioChunks = 0;
  let resolveDone: (() => void) | null = null;
  let rejectDone: ((err: unknown) => void) | null = null;
  let settled = false;

  const done = new Promise<void>((resolve, reject) => {
    resolveDone = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    rejectDone = (err: unknown) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
  });

  const finalizeUserTranscript = () => {
    if (userTranscriptFinished) return;
    userTranscriptFinished = true;
    const clean = userTranscript.replace(/\s+/g, ' ').trim();
    if (clean) {
      handlers.onUserTranscriptComplete(clean);
    }
  };

  let connectTimedOut = false;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;

  const connectPromise = liveAi.live.connect({
    model: COMPANION_LIVE_MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: input.voice },
        },
      },
      systemInstruction,
    },
    callbacks: {
      onmessage: (msg: LiveServerMessage) => {
        if (isClosed() || connectTimedOut) {
          resolveDone?.();
          return;
        }
        const sc = msg.serverContent;
        if (sc?.inputTranscription?.text) {
          userTranscript += sc.inputTranscription.text;
          handlers.onUserTranscriptDelta(sc.inputTranscription.text);
        }
        if (sc?.outputTranscription?.text) {
          finalizeUserTranscript();
          assistantTranscript += sc.outputTranscription.text;
          handlers.onTranscriptDelta(sc.outputTranscription.text);
        }
        for (const part of sc?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            finalizeUserTranscript();
            audioChunks++;
            handlers.onAudioChunk(part.inlineData.data);
          }
        }
        if (sc?.turnComplete) {
          finalizeUserTranscript();
          resolveDone?.();
        }
      },
      onerror: (err: unknown) => {
        rejectDone?.(err instanceof Error ? err : new Error(String(err)));
      },
      onclose: () => {
        finalizeUserTranscript();
        resolveDone?.();
      },
    },
  });

  connectPromise
    .then((lateSession) => {
      if (connectTimedOut) {
        try {
          lateSession.close();
        } catch {
          // already closed
        }
      }
    })
    .catch(() => {
      // handled below
    });

  let session: Awaited<typeof connectPromise>;
  try {
    session = await Promise.race([
      connectPromise,
      new Promise<never>((_, reject) => {
        connectTimer = setTimeout(() => {
          connectTimedOut = true;
          reject(new Error('VOICE_CONNECT_TIMEOUT'));
        }, 8_000);
      }),
    ]);
  } finally {
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
  }

  const timeout = setTimeout(() => {
    finalizeUserTranscript();
    resolveDone?.();
  }, 24_000);

  const closePoll = setInterval(() => {
    if (isClosed()) {
      resolveDone?.();
    }
  }, 120);

  try {
    if (input.messages.length > 0) {
      const turns = input.messages.slice(-10).map((msg) => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      }));
      session.sendClientContent({
        turns,
        turnComplete: false,
      });
    }

    const rawPcm = Buffer.from(input.audioBase64, 'base64');
    // Normalize quiet microphone recordings gently so soft words are understood clearly
    let peak = 0;
    for (let i = 0; i + 1 < rawPcm.length; i += 2) {
      const a = Math.abs(rawPcm.readInt16LE(i));
      if (a > peak) peak = a;
    }
    let pcm = rawPcm;
    if (peak > 40 && peak < 14000) {
      const gain = Math.min(8, 22000 / peak);
      pcm = Buffer.alloc(rawPcm.length);
      for (let i = 0; i + 1 < rawPcm.length; i += 2) {
        const scaled = Math.max(-32768, Math.min(32767, Math.round(rawPcm.readInt16LE(i) * gain)));
        pcm.writeInt16LE(scaled, i);
      }
    }

    const mimeType =
      input.mimeType && input.mimeType.startsWith('audio/pcm')
        ? input.mimeType
        : 'audio/pcm;rate=16000';

    // Stream user audio in 500ms (16000-byte) slices for low framing overhead and crisp timing
    const chunkSize = 16000;
    for (let off = 0; off < pcm.length; off += chunkSize) {
      if (isClosed()) break;
      const slice = pcm.subarray(off, Math.min(off + chunkSize, pcm.length));
      session.sendRealtimeInput({
        audio: {
          data: slice.toString('base64'),
          mimeType,
        },
      });
    }
    if (!isClosed()) {
      session.sendRealtimeInput({ audioStreamEnd: true });
    }
    await done;
  } finally {
    clearTimeout(timeout);
    clearInterval(closePoll);
    try {
      session.close();
    } catch {
      // already closed
    }
  }

  return {
    userTranscript: userTranscript.replace(/\s+/g, ' ').trim(),
    assistantTranscript: sanitizeSpokenReply(assistantTranscript),
    audioChunks,
  };
}

export async function generateCompanionReply(input: {
  messages: { role: 'user' | 'assistant'; content: string }[];
  voice: CompanionVoiceId;
  locale: CompanionLocale;
  clientNowMs?: number;
  clientTzOffsetMin?: number;
}): Promise<{
  reply: string;
  emotion: CompanionEmotion;
  reminder?: CompanionReminderPayload;
}> {
  const ai = createGeminiClient();
  const persona = VOICE_PERSONAS[input.voice];
  const nowMs =
    typeof input.clientNowMs === 'number' && Number.isFinite(input.clientNowMs)
      ? input.clientNowMs
      : Date.now();
  const tzOffsetMin =
    typeof input.clientTzOffsetMin === 'number' && Number.isFinite(input.clientTzOffsetMin)
      ? input.clientTzOffsetMin
      : 0;
  const localRef = formatLocalReference(nowMs, tzOffsetMin);
  const localeLabel = getLocaleLabel(input.locale);

  const systemInstruction = [
    `You are ORBITS, a smart, warm, lovable AI voice companion inside STELLABYTE Y1. Your tone is ${persona.persona}.`,
    `Always respond in natural ${localeLabel}. Never mention Gemini, Google, or underlying APIs.`,
    `User's current local date and time: ${localRef} (24-hour format).`,
    'Voice conversation quality rules:',
    '- Answer directly, accurately, and naturally like a really sharp, caring friend talking aloud.',
    '- Keep every reply crisp and fast to speak: 1 to 2 natural sentences (around 12 to 32 words), unless the user explicitly asks for more detail.',
    '- Avoid cheesy filler or repeatedly describing your own animations/dots. Focus on a genuinely helpful, human-sounding reply.',
    '- Plain spoken text only: no markdown, no bullets, no asterisks, no emojis, and no special symbols.',
    '- Start every response with a single emotion tag in this exact format: [EMOTION:happy] choosing only one of: happy, excited, sad, confused, thinking, idle.',
    '- REMINDERS: If the user asks to set a reminder, include a second tag immediately after the emotion tag in EXACTLY ONE of these two JSON forms:',
    '  Relative time: [REMINDER:{"title":"Drink water","delaySeconds":120}]',
    '  Specific clock time: [REMINDER:{"title":"Call Alex","localTime":"YYYY-MM-DD HH:MM:00"}]',
    '  Then warmly confirm the reminder in your spoken reply (and never read the tag aloud). Only output [REMINDER:...] when the user is actually setting a reminder.',
  ].join('\n');

  const interactionInput =
    input.messages.length === 1 && input.messages[0].role === 'user'
      ? input.messages[0].content
      : input.messages.map((msg) =>
          msg.role === 'user'
            ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: msg.content }] }
            : { type: 'model_output' as const, content: [{ type: 'text' as const, text: msg.content }] }
        );

  const interaction = await ai.interactions.create({
    model: MODEL_ID,
    input: interactionInput,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: 'minimal' },
    store: false,
  });

  const rawText = (interaction.output_text ?? '').trim();
  const tagMatch = /^\[EMOTION:(happy|excited|sad|confused|thinking|idle)\]\s*/i.exec(rawText);
  const emotion = (tagMatch?.[1]?.toLowerCase() as CompanionEmotion | undefined) ?? 'happy';
  const afterEmotion = tagMatch ? rawText.slice(tagMatch[0].length) : rawText;
  const { reminder, strippedText } = parseReminderTag(afterEmotion, nowMs, tzOffsetMin);
  const cleaned = sanitizeSpokenReply(strippedText);

  return {
    reply: cleaned || (reminder ? `Got it! I'll remind you to ${reminder.title}.` : "I'm right here with you. What's on your mind?"),
    emotion,
    ...(reminder ? { reminder } : {}),
  };
}

export async function synthesizeCompanionSpeech(input: {
  text: string;
  voice: CompanionVoiceId;
  locale: CompanionLocale;
  emotion: CompanionEmotion;
}): Promise<{ audio: string; mimeType: string }> {
  const audioAi = createAudioClient();
  const voiceMeta = VOICE_PERSONAS[input.voice];
  const emotionStyle = EMOTION_SPEECH_STYLES[input.emotion];
  const style = `${voiceMeta.style}; tone is ${emotionStyle}`;

  const interaction = await audioAi.interactions.create({
    model: COMPANION_TTS_MODEL,
    input: [
      {
        type: 'text',
        text: input.text,
        annotations: [
          {
            type: 'speech_metadata',
            style,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: input.locale,
          voice: input.voice,
        },
      ],
    },
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('SPEECH_UNAVAILABLE');
  }
  return {
    audio: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
  };
}
