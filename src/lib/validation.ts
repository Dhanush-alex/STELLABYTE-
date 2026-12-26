/**
 * Validation constants synchronized verbatim with firebase-blueprint.json
 * and firestore.rules.
 */
export const ID_PATTERN = '^[a-zA-Z0-9_\\-]+$';
export const ID_REGEX = new RegExp(ID_PATTERN);

export const VALIDATION_LIMITS = {
  ID_MAX: 128,
  DISPLAY_NAME_MAX: 120,
  PHOTO_URL_MAX: 2048,
  PROMPT_NAME_MAX: 80,
  PROMPT_DESCRIPTION_MAX: 240,
  SYSTEM_PROMPT_MAX: 8000,
  CONVERSATION_TITLE_MAX: 120,
  MESSAGE_PREVIEW_MAX: 240,
  MESSAGE_CONTENT_MAX: 32000,
  MAX_HISTORY_MESSAGES_PER_REQUEST: 60,
} as const;

export const ALLOWED_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const;
export const ALLOWED_THEMES = ['light', 'dark'] as const;
export const ALLOWED_ROLES = ['user', 'assistant'] as const;

export type ThinkingLevel = (typeof ALLOWED_THINKING_LEVELS)[number];
export type ThemeMode = (typeof ALLOWED_THEMES)[number];
export type MessageRole = (typeof ALLOWED_ROLES)[number];

export function clampString(value: string, maxLength: number): string {
  const normalized = value.trim();
  return normalized.length > maxLength ? normalized.slice(0, maxLength) : normalized;
}

export function clampRawString(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

export function isValidEntityId(id: string): boolean {
  return id.length > 0 && id.length <= VALIDATION_LIMITS.ID_MAX && ID_REGEX.test(id);
}

export function generateSafeId(prefix = 'id'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${random}`.slice(0, VALIDATION_LIMITS.ID_MAX);
}
