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

export const VOICE_PERSONAS: Record<
  CompanionVoiceId,
  { name: string; style: string; persona: string }
> = {
  Zephyr: {
    name: 'Pip',
    style: 'Bright, breezy, friendly, warm cartoon companion voice',
    persona: 'cheerful, airy, upbeat, and encouraging',
  },
  Puck: {
    name: 'Milo',
    style: 'Playful, curious, energetic, lighthearted friend voice',
    persona: 'playful, witty, curious, and bubbly',
  },
  Kore: {
    name: 'Lulu',
    style: 'Gentle, sweet, soothing, caring companion voice',
    persona: 'gentle, cozy, empathetic, and comforting',
  },
  Fenrir: {
    name: 'Bobo',
    style: 'Calm, cozy, mellow, reassuring friend voice',
    persona: 'calm, warm, thoughtful, and steady',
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

export async function generateCompanionReply(input: {
  messages: { role: 'user' | 'assistant'; content: string }[];
  voice: CompanionVoiceId;
  locale: CompanionLocale;
}): Promise<{ reply: string; emotion: CompanionEmotion }> {
  const ai = createGeminiClient();
  const persona = VOICE_PERSONAS[input.voice];
  const localeLabel =
    input.locale === 'en-GB'
      ? 'British English'
      : input.locale === 'en-IN'
        ? 'Indian English'
        : input.locale === 'en-AU'
          ? 'Australian English'
          : 'American English';

  const systemInstruction = [
    `You are ${persona.name}, a cute, lovable, expressive little dot companion inside STELLABYTE Y1. Your personality is ${persona.persona}.`,
    `Always speak exclusively in natural ${localeLabel} in a warm, conversational spoken style. Never mention Gemini, Google, or underlying APIs.`,
    'Keep every reply short and spoken-friendly: 1 to 3 concise sentences, plain text only, no markdown, no bullet points, no asterisks, no emojis, and no special symbols.',
    'Start every response with an emotion tag on the first line in this exact format: [EMOTION:happy] — choosing only one of: happy, excited, sad, confused, thinking, idle.',
    'Pick "sad" when the user shares something sad, stressful, or tiring so you sound empathetic. Pick "excited" for great news or celebrations. Pick "confused" if something is ambiguous or surprising. Pick "thinking" for deep or analytical questions. Pick "happy" for upbeat, friendly moments.',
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
  const cleaned = sanitizeSpokenReply(tagMatch ? rawText.slice(tagMatch[0].length) : rawText);

  return {
    reply: cleaned || "I'm right here with you! What would you like to chat about?",
    emotion,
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
