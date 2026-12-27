import type { MessageRole, ThemeMode, ThinkingLevel } from '../lib/validation.ts';

export interface UserProfile {
  ownerId: string;
  displayName: string;
  photoURL: string;
  defaultSystemPrompt: string;
  defaultPresetId: string;
  defaultThinkingLevel: ThinkingLevel;
  theme: ThemeMode;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PromptPreset {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  content: string;
  isBuiltIn?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  systemPrompt: string;
  thinkingLevel: ThinkingLevel;
  messageCount: number;
  lastMessagePreview: string;
  pinned: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WebSource {
  title: string;
  url: string;
  source?: string;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  createdAtMs: number;
  isStreaming?: boolean;
  isError?: boolean;
  statusText?: string;
  sources?: WebSource[];
  followUps?: string[];
}

export interface AttachedFile {
  id: string;
  name: string;
  size: number;
  content: string;
}

