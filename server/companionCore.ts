import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createGeminiClient, MODEL_ID } from './chatCore.ts';

export const COMPANION_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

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

function sanitizeSpokenReply(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_~`#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatLocalReference(clientNowMs: number, tzOffsetMin: number): string {
  // tzOffsetMin mirrors JS Date.getTimezoneOffset() (UTC - local, in minutes)
  const localMs = clientNowMs - tzOffsetMin * 60_000;
  const d = new Date(localMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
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

  const localeLabel =
    input.locale === 'en-GB'
      ? 'British English'
      : input.locale === 'en-IN'
        ? 'Indian English'
        : input.locale === 'en-AU'
          ? 'Australian English'
          : 'American English';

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
    '- Choose "sad" for stressful/hard/sad topics so you sound empathetic, "excited" for celebrations/big wins, "confused" when something is unclear or surprising, "thinking" for tricky/analytical questions, and "happy" for upbeat everyday chat.',
    '- REMINDERS: If the user asks to set a reminder (e.g., "remind me to drink water in 2 minutes", "set a reminder for 6:30 pm to call Alex", "remind me tomorrow at 9am to send the email"), include a second tag immediately after the emotion tag in EXACTLY ONE of these two JSON forms:',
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

/**
 * Streams raw 24kHz 16-bit LE PCM audio chunks from TTS for ultra-low-latency playback.
 */
export async function streamCompanionSpeech(
  input: {
    text: string;
    voice: CompanionVoiceId;
    locale: CompanionLocale;
    emotion: CompanionEmotion;
  },
  onChunk: (base64Pcm: string) => void,
  isClosed: () => boolean
): Promise<boolean> {
  const audioAi = createAudioClient();
  const voiceMeta = VOICE_PERSONAS[input.voice];
  const emotionStyle = EMOTION_SPEECH_STYLES[input.emotion];
  const style = `${voiceMeta.style}; tone is ${emotionStyle}`;

  const stream = await audioAi.interactions.create({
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
    stream: true,
  });

  let emittedAny = false;
  for await (const event of stream) {
    if (isClosed()) break;
    if (
      event.event_type === 'step.delta' &&
      event.delta &&
      event.delta.type === 'audio' &&
      event.delta.data
    ) {
      emittedAny = true;
      onChunk(event.delta.data);
    }
  }
  return emittedAny;
}
