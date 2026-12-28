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
  'Respond like a sharp, friendly, next-generation AI assistant: clear, engaging, fast to scan, and accurate. Naturally weave in relevant emojis to add warmth, highlight headings, and punctuate key takeaways (without overdoing it on pure code or formal legal text). Use crisp Markdown headings, short paragraphs, bullet points, and well-formatted code blocks when helpful. Format mathematical formulas cleanly using standard LaTeX delimiters ($...$ for inline math and $$...$$ for display equations) so they render as readable equations—never output raw binary codes, hex dumps, base64 strings, or garbled escape codes unless the user explicitly asks for binary/hex conversion. When the user attaches an image or photo, carefully inspect and recognize what is inside it (objects, text, handwriting, math problems, diagrams, screenshots) and answer directly and helpfully.';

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

export const chatImageSchema = z.object({
  name: z.string().max(160).optional(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  data: z.string().min(16).max(4_500_000),
});

export const chatMessageSchema = z.object({
  role: z.enum(ALLOWED_ROLES),
  content: z.string().min(1).max(VALIDATION_LIMITS.MESSAGE_CONTENT_MAX),
  images: z.array(chatImageSchema).max(3).optional(),
});

export const chatStreamRequestSchema = z.object({
  messages: z
    .array(chatMessageSchema)
    .min(1)
    .max(VALIDATION_LIMITS.MAX_HISTORY_MESSAGES_PER_REQUEST),
  systemPrompt: z.string().max(VALIDATION_LIMITS.SYSTEM_PROMPT_MAX).optional(),
  thinkingLevel: z.enum(ALLOWED_THINKING_LEVELS).optional(),
  webSearch: z.boolean().optional(),
  memoryContext: z.string().max(3500).optional(),
});

export const titleRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().max(2000).optional(),
});

export const followupsRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().min(1).max(4000),
});

export const memoryExtractRequestSchema = z.object({
  userMessage: z.string().min(1).max(2000),
  assistantMessage: z.string().max(2000).optional(),
  existingMemories: z.array(z.string().max(240)).max(30).optional(),
});

export type ChatInputMessage = {
  role: 'user' | 'assistant';
  content: string;
  images?: { name?: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string }[];
};

export function buildInteractionInput(messages: ChatInputMessage[]) {
  const hasImages = messages.some((m) => m.images && m.images.length > 0);
  if (!hasImages && messages.length === 1 && messages[0].role === 'user') {
    return messages[0].content;
  }

  return messages.map((msg) => {
    if (msg.role === 'user') {
      const contentParts: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; data: string; mime_type: string }
      > = [];
      if (msg.images && msg.images.length > 0) {
        for (const img of msg.images) {
          contentParts.push({
            type: 'image',
            data: img.data,
            mime_type: img.mimeType,
          });
        }
      }
      contentParts.push({ type: 'text', text: msg.content });
      return {
        type: 'user_input' as const,
        content: contentParts,
      };
    }
    return {
      type: 'model_output' as const,
      content: [{ type: 'text' as const, text: msg.content }],
    };
  });
}

export function getCurrentDateLabel(): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export const FORMATTING_AND_VISION_INSTRUCTION =
  'Formatting rules: Format mathematical equations and formulas using standard LaTeX delimiters ($...$ for inline math, $$...$$ for display equations) so they render cleanly as readable equations. Never output raw binary codes, hex dumps, base64 strings, or garbled Unicode control/escape sequences unless the user explicitly asks for binary or hex conversion. When the user attaches an image or photo, carefully examine what is visually shown (objects, scenes, printed or handwritten text, math problems, diagrams, screenshots) and answer directly, accurately, and naturally without describing raw file bytes or encoding.';

export function buildResolvedSystemPrompt(
  currentDate: string,
  userCustomPrompt: string | undefined,
  searchContextBlock: string,
  memoryContext?: string
): string {
  const memoryBlock = memoryContext?.trim()
    ? `Long-term memory & past conversations with this user:\n${memoryContext.trim()}\n\nUse this context naturally to remember the user's preferences, details, and earlier conversations whenever relevant. If the user asks about a past chat or fact listed above, answer directly from it. Do not awkwardly mention having a memory database unless asked.`
    : '';

  return [
    CORE_IDENTITY_INSTRUCTION,
    `Today's date is ${currentDate}.`,
    FORMATTING_AND_VISION_INSTRUCTION,
    userCustomPrompt ? `User instructions:\n${userCustomPrompt}` : DEFAULT_SYSTEM_INSTRUCTION,
    memoryBlock,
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
