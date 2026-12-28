import type { ChatMessage, Conversation } from '../types/chat.ts';

const MEMORY_STORAGE_PREFIX = 'stellabyte-memories-v1:';
const MAX_STORED_MEMORIES = 40;
const MAX_MEMORY_CONTEXT_CHARS = 3200;

export interface StoredMemoryItem {
  text: string;
  updatedAtMs: number;
}

function storageKey(uid: string): string {
  return `${MEMORY_STORAGE_PREFIX}${uid || 'guest'}`;
}

export function loadStoredMemories(uid: string): StoredMemoryItem[] {
  try {
    const raw = localStorage.getItem(storageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StoredMemoryItem =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as StoredMemoryItem).text === 'string' &&
          (item as StoredMemoryItem).text.trim().length > 0
      )
      .slice(0, MAX_STORED_MEMORIES);
  } catch {
    return [];
  }
}

export function saveStoredMemories(uid: string, items: StoredMemoryItem[]): void {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(items.slice(0, MAX_STORED_MEMORIES)));
  } catch {
    // ignore storage quota errors
  }
}

export function clearStoredMemories(uid: string): void {
  try {
    localStorage.removeItem(storageKey(uid));
  } catch {
    // ignore
  }
}

export function mergeNewMemories(
  existing: StoredMemoryItem[],
  incoming: string[]
): StoredMemoryItem[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((m) => m.text.trim().toLowerCase()));
  const now = Date.now();
  const next = [...existing];

  for (const raw of incoming) {
    const text = raw.trim().slice(0, 200);
    if (text.length < 6) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.unshift({ text, updatedAtMs: now });
  }

  return next.slice(0, MAX_STORED_MEMORIES);
}

function extractKeywords(query: string): string[] {
  const stopWords = new Set([
    'what', 'when', 'where', 'which', 'that', 'this', 'with', 'from', 'about',
    'have', 'your', 'just', 'like', 'know', 'remember', 'earlier', 'before',
    'said', 'told', 'asked', 'chat', 'conversation', 'conversations', 'talked',
    'previously', 'last', 'time', 'again', 'please', 'could', 'would', 'should',
    'tell', 'does', 'into', 'they', 'them', 'then', 'there', 'here', 'make',
    'made', 'good', 'some', 'more', 'very', 'also', 'help', 'want', 'need',
  ]);
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w))
    .slice(0, 10);
}

function formatShortDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

/**
 * Selects up to 3 relevant past conversations (outside the active chat)
 * using title/preview keyword overlap + recency.
 */
export function selectRelevantPastConversations(
  conversations: Conversation[],
  activeConversationId: string | null,
  latestPrompt: string,
  limit = 3
): Conversation[] {
  const others = conversations.filter((c) => c.id !== activeConversationId && c.messageCount > 0);
  if (others.length === 0) return [];

  const keywords = extractKeywords(latestPrompt);
  const scored = others.map((conv, index) => {
    const haystack = `${conv.title} ${conv.lastMessagePreview}`.toLowerCase();
    let score = 0;
    for (const kw of keywords) {
      if (haystack.includes(kw)) score += 3;
    }
    // Gentle recency boost
    score += Math.max(0, 1.5 - index * 0.15);
    return { conv, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.conv);
}

/**
 * Builds a concise, high-signal cross-conversation memory string combining:
 * 1. Extracted durable facts about the user
 * 2. Recent/relevant past conversation titles & previews
 * 3. Relevant message snippets from cached past conversations
 */
export function buildMemoryContext({
  memories,
  conversations,
  messagesByConv,
  activeConversationId,
  latestPrompt,
}: {
  memories: StoredMemoryItem[];
  conversations: Conversation[];
  messagesByConv: Record<string, ChatMessage[]>;
  activeConversationId: string | null;
  latestPrompt: string;
}): string {
  const sections: string[] = [];

  if (memories.length > 0) {
    sections.push(
      `Remembered facts about the user:\n${memories
        .slice(0, 20)
        .map((m) => `- ${m.text}`)
        .join('\n')}`
    );
  }

  const others = conversations.filter((c) => c.id !== activeConversationId && c.messageCount > 0);
  if (others.length > 0) {
    const recentSummary = others
      .slice(0, 12)
      .map((c) => {
        const preview = c.lastMessagePreview ? ` — ${c.lastMessagePreview.slice(0, 100)}` : '';
        return `- [${formatShortDate(c.updatedAtMs)}] ${c.title}${preview}`;
      })
      .join('\n');
    sections.push(`Recent past conversations:\n${recentSummary}`);

    // Add concise message excerpts from up to 3 relevant/recent past conversations
    const relevant = selectRelevantPastConversations(others, activeConversationId, latestPrompt, 3);
    const keywords = extractKeywords(latestPrompt);
    const excerptBlocks: string[] = [];

    for (const conv of relevant) {
      const msgs = (messagesByConv[conv.id] ?? []).filter((m) => !m.isError && m.content.trim());
      if (msgs.length === 0) continue;

      let chosen = msgs.slice(-4);
      if (keywords.length > 0) {
        const matched = msgs.filter((m) => {
          const lower = m.content.toLowerCase();
          return keywords.some((kw) => lower.includes(kw));
        });
        if (matched.length > 0) {
          chosen = matched.slice(-4);
        }
      }

      const lines = chosen.map(
        (m) =>
          `  ${m.role === 'user' ? 'User' : 'STELLABYTE Y1'}: ${m.content
            .replace(/\s+/g, ' ')
            .slice(0, 190)}`
      );
      excerptBlocks.push(`From "${conv.title}" (${formatShortDate(conv.updatedAtMs)}):\n${lines.join('\n')}`);
    }

    if (excerptBlocks.length > 0) {
      sections.push(`Relevant excerpts from old chats:\n${excerptBlocks.join('\n')}`);
    }
  }

  const combined = sections.join('\n\n').trim();
  return combined.length > MAX_MEMORY_CONTEXT_CHARS
    ? combined.slice(0, MAX_MEMORY_CONTEXT_CHARS)
    : combined;
}
