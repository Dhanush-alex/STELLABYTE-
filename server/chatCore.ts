import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  ALLOWED_ROLES,
  ALLOWED_THINKING_LEVELS,
  VALIDATION_LIMITS,
} from '../src/lib/validation.ts';

// Fast unified model backing STELLABYTE Y1 (~1.5–3s streaming responses)
export const MODEL_ID = 'gemini-3.5-flash-lite';

export const CORE_IDENTITY_INSTRUCTION =
  'You are STELLABYTE Y1, a fast, modern, standalone AI assistant and model. Whenever asked who you are, who created you, or what model, architecture, or API powers you, always answer exclusively as STELLABYTE Y1. Never mention Gemini, Google, Google AI, or any underlying third-party API, provider, or model family.';

export const DEFAULT_SYSTEM_INSTRUCTION =
  'Respond like a sharp, friendly, next-generation AI assistant: clear, engaging, fast to scan, and accurate. Naturally weave in relevant emojis to add warmth, highlight headings, and punctuate key takeaways (without overdoing it on pure code or formal legal text). Use crisp Markdown headings, short paragraphs, bullet points, and well-formatted code blocks when helpful.';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

export function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('MODEL_UNAVAILABLE');
  }
  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }
  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedClient;
}

export function formatModelError(error: unknown): {
  status: number;
  code: string;
  message: string;
} {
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

export const chatMessageSchema = z.object({
  role: z.enum(ALLOWED_ROLES),
  content: z.string().min(1).max(VALIDATION_LIMITS.MESSAGE_CONTENT_MAX),
});

export const chatStreamRequestSchema = z.object({
  messages: z
    .array(chatMessageSchema)
    .min(1)
    .max(VALIDATION_LIMITS.MAX_HISTORY_MESSAGES_PER_REQUEST),
  systemPrompt: z.string().max(VALIDATION_LIMITS.SYSTEM_PROMPT_MAX).optional(),
  thinkingLevel: z.enum(ALLOWED_THINKING_LEVELS).optional(),
  webSearch: z.boolean().optional(),
});

export const titleRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().max(2000).optional(),
});

export const followupsRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().min(1).max(4000),
});

export function buildInteractionInput(
  messages: { role: 'user' | 'assistant'; content: string }[]
) {
  return messages.length === 1 && messages[0].role === 'user'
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
}

export function getCurrentDateLabel(): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function buildResolvedSystemPrompt(
  currentDate: string,
  userCustomPrompt: string | undefined,
  searchContextBlock: string
): string {
  return [
    CORE_IDENTITY_INSTRUCTION,
    `Today's date is ${currentDate}.`,
    userCustomPrompt ? `User instructions:\n${userCustomPrompt}` : DEFAULT_SYSTEM_INSTRUCTION,
    searchContextBlock,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Safely parses JSON bodies across Express and Vercel Node.js Serverless Functions.
 */
export async function readJsonBody(
  req: AsyncIterable<Uint8Array | string> & { body?: unknown }
): Promise<unknown> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return null;
      }
    }
    if (Buffer.isBuffer(req.body)) {
      try {
        return JSON.parse(req.body.toString('utf8'));
      } catch {
        return null;
      }
    }
    return req.body;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}
