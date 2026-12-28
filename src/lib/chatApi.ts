import type { WebSource } from '../types/chat.ts';
import type { ThinkingLevel } from './validation.ts';

export interface StreamChatImage {
  name?: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  data: string;
}

export interface StreamChatOptions {
  messages: { role: 'user' | 'assistant'; content: string; images?: StreamChatImage[] }[];
  systemPrompt: string;
  thinkingLevel: ThinkingLevel;
  webSearch: boolean;
  memoryContext?: string;
  signal: AbortSignal;
  onDelta: (chunk: string) => void;
  onStatus?: (status: string) => void;
  onSources?: (sources: WebSource[]) => void;
}

export async function streamChatResponse({
  messages,
  systemPrompt,
  thinkingLevel,
  webSearch,
  memoryContext,
  signal,
  onDelta,
  onStatus,
  onSources,
}: StreamChatOptions): Promise<void> {
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      systemPrompt,
      thinkingLevel,
      webSearch,
      ...(memoryContext ? { memoryContext } : {}),
    }),
    signal,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const errJson = (await response.json()) as { message?: string };
      if (errJson?.message) {
        message = errJson.message;
      }
    } catch {
      // keep fallback error message
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error('No response stream received from server.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';

      for (const part of parts) {
        const line = part
          .split('\n')
          .find((entry) => entry.startsWith('data:'));
        if (!line) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        let parsed: {
          type?: string;
          text?: string;
          message?: string;
          sources?: WebSource[];
        };
        try {
          parsed = JSON.parse(jsonStr);
        } catch {
          continue;
        }

        if (parsed.type === 'delta' && parsed.text) {
          onDelta(parsed.text);
        } else if (parsed.type === 'status' && parsed.text) {
          onStatus?.(parsed.text);
        } else if (parsed.type === 'sources' && Array.isArray(parsed.sources)) {
          onSources?.(parsed.sources);
        } else if (parsed.type === 'error') {
          throw new Error(parsed.message || 'STELLABYTE Y1 returned an error.');
        } else if (parsed.type === 'done') {
          return;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function generateChatTitle(
  userMessage: string,
  assistantMessage: string
): Promise<string | null> {
  try {
    const response = await fetch('/api/chat/title', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userMessage: userMessage.slice(0, 1200),
        assistantMessage: assistantMessage.slice(0, 1200),
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { title?: string };
    return data.title?.trim() || null;
  } catch {
    return null;
  }
}

export async function generateFollowUps(
  userMessage: string,
  assistantMessage: string
): Promise<string[]> {
  try {
    const response = await fetch('/api/chat/followups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userMessage: userMessage.slice(0, 1200),
        assistantMessage: assistantMessage.slice(0, 2400),
      }),
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { suggestions?: unknown };
    if (!Array.isArray(data.suggestions)) return [];
    return data.suggestions
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 3);
  } catch {
    return [];
  }
}

export async function extractMemories(
  userMessage: string,
  assistantMessage: string,
  existingMemories: string[]
): Promise<string[]> {
  try {
    const response = await fetch('/api/chat/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userMessage: userMessage.slice(0, 1500),
        assistantMessage: assistantMessage.slice(0, 1200),
        existingMemories: existingMemories.slice(0, 30),
      }),
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { memories?: unknown };
    if (!Array.isArray(data.memories)) return [];
    return data.memories
      .filter((m): m is string => typeof m === 'string' && m.trim().length >= 6)
      .slice(0, 3);
  } catch {
    return [];
  }
}


