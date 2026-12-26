import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import { DEFAULT_SYSTEM_PROMPT } from './presets.ts';
import {
  ALLOWED_THINKING_LEVELS,
  clampRawString,
  clampString,
  generateSafeId,
  VALIDATION_LIMITS,
  type ThemeMode,
  type ThinkingLevel,
} from './validation.ts';
import type { ChatMessage, Conversation, PromptPreset, UserProfile } from '../types/chat.ts';

function toMillis(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

function sanitizeThinkingLevel(value: unknown): ThinkingLevel {
  if (typeof value === 'string' && (ALLOWED_THINKING_LEVELS as readonly string[]).includes(value)) {
    return value as ThinkingLevel;
  }
  return 'medium';
}

export async function loadOrCreateUserProfile(
  uid: string,
  displayName: string,
  photoURL: string,
  preferredTheme: ThemeMode
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        ownerId: uid,
        displayName: String(data.displayName ?? displayName),
        photoURL: String(data.photoURL ?? photoURL),
        defaultSystemPrompt: String(data.defaultSystemPrompt ?? DEFAULT_SYSTEM_PROMPT),
        defaultPresetId: String(data.defaultPresetId ?? 'builtin-default'),
        defaultThinkingLevel: sanitizeThinkingLevel(data.defaultThinkingLevel),
        theme: data.theme === 'dark' ? 'dark' : 'light',
      };
    }

    const newProfile: UserProfile = {
      ownerId: uid,
      displayName: clampString(displayName || 'User', VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      photoURL: clampRawString(photoURL || '', VALIDATION_LIMITS.PHOTO_URL_MAX),
      defaultSystemPrompt: clampRawString(DEFAULT_SYSTEM_PROMPT, VALIDATION_LIMITS.SYSTEM_PROMPT_MAX),
      defaultPresetId: 'builtin-default',
      defaultThinkingLevel: 'medium',
      theme: preferredTheme,
    };

    await setDoc(ref, {
      ...newProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<
    Pick<
      UserProfile,
      'displayName' | 'photoURL' | 'defaultSystemPrompt' | 'defaultPresetId' | 'defaultThinkingLevel' | 'theme'
    >
  >
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };

  if (updates.displayName !== undefined) {
    payload.displayName = clampString(updates.displayName, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
  }
  if (updates.photoURL !== undefined) {
    payload.photoURL = clampRawString(updates.photoURL, VALIDATION_LIMITS.PHOTO_URL_MAX);
  }
  if (updates.defaultSystemPrompt !== undefined) {
    payload.defaultSystemPrompt = clampRawString(
      updates.defaultSystemPrompt,
      VALIDATION_LIMITS.SYSTEM_PROMPT_MAX
    );
  }
  if (updates.defaultPresetId !== undefined) {
    payload.defaultPresetId = clampString(updates.defaultPresetId, VALIDATION_LIMITS.ID_MAX);
  }
  if (updates.defaultThinkingLevel !== undefined) {
    payload.defaultThinkingLevel = sanitizeThinkingLevel(updates.defaultThinkingLevel);
  }
  if (updates.theme !== undefined) {
    payload.theme = updates.theme === 'dark' ? 'dark' : 'light';
  }

  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchPromptPresets(uid: string): Promise<PromptPreset[]> {
  const path = `users/${uid}/prompts`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          name: String(data.name ?? 'Untitled prompt'),
          description: String(data.description ?? ''),
          content: String(data.content ?? ''),
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        };
      })
      .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPromptPreset(
  uid: string,
  input: { name: string; description: string; content: string }
): Promise<PromptPreset> {
  const id = generateSafeId('prm');
  const path = `users/${uid}/prompts/${id}`;
  const safeName = clampString(input.name, VALIDATION_LIMITS.PROMPT_NAME_MAX) || 'Custom prompt';
  const safeDescription = clampString(input.description, VALIDATION_LIMITS.PROMPT_DESCRIPTION_MAX);
  const safeContent = clampRawString(input.content.trim(), VALIDATION_LIMITS.SYSTEM_PROMPT_MAX);

  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name: safeName,
      description: safeDescription,
      content: safeContent,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ownerId: uid, name: safeName, description: safeDescription, content: safeContent };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePromptPreset(
  uid: string,
  presetId: string,
  input: { name: string; description: string; content: string }
): Promise<void> {
  const path = `users/${uid}/prompts/${presetId}`;
  const safeName = clampString(input.name, VALIDATION_LIMITS.PROMPT_NAME_MAX) || 'Custom prompt';
  const safeDescription = clampString(input.description, VALIDATION_LIMITS.PROMPT_DESCRIPTION_MAX);
  const safeContent = clampRawString(input.content.trim(), VALIDATION_LIMITS.SYSTEM_PROMPT_MAX);

  try {
    await updateDoc(doc(db, path), {
      name: safeName,
      description: safeDescription,
      content: safeContent,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePromptPreset(uid: string, presetId: string): Promise<void> {
  const path = `users/${uid}/prompts/${presetId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchConversations(uid: string): Promise<Conversation[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          title: String(data.title ?? 'New chat'),
          systemPrompt: String(data.systemPrompt ?? ''),
          thinkingLevel: sanitizeThinkingLevel(data.thinkingLevel),
          messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
          lastMessagePreview: String(data.lastMessagePreview ?? ''),
          pinned: Boolean(data.pinned),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createConversation(
  uid: string,
  input: {
    id?: string;
    title: string;
    systemPrompt: string;
    thinkingLevel: ThinkingLevel;
  }
): Promise<Conversation> {
  const id = input.id ?? generateSafeId('conv');
  const path = `users/${uid}/conversations/${id}`;
  const safeTitle = clampString(input.title || 'New chat', VALIDATION_LIMITS.CONVERSATION_TITLE_MAX) || 'New chat';
  const safePrompt = clampRawString(input.systemPrompt, VALIDATION_LIMITS.SYSTEM_PROMPT_MAX);
  const safeLevel = sanitizeThinkingLevel(input.thinkingLevel);
  const now = Date.now();

  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      title: safeTitle,
      systemPrompt: safePrompt,
      thinkingLevel: safeLevel,
      messageCount: 0,
      lastMessagePreview: '',
      pinned: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      ownerId: uid,
      title: safeTitle,
      systemPrompt: safePrompt,
      thinkingLevel: safeLevel,
      messageCount: 0,
      lastMessagePreview: '',
      pinned: false,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateConversation(
  uid: string,
  conversationId: string,
  updates: Partial<{
    title: string;
    pinned: boolean;
    systemPrompt: string;
    thinkingLevel: ThinkingLevel;
    messageCount: number;
    lastMessagePreview: string;
  }>
): Promise<void> {
  const path = `users/${uid}/conversations/${conversationId}`;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };

  if (updates.title !== undefined) {
    payload.title = clampString(updates.title, VALIDATION_LIMITS.CONVERSATION_TITLE_MAX) || 'New chat';
  }
  if (updates.pinned !== undefined) {
    payload.pinned = Boolean(updates.pinned);
  }
  if (updates.systemPrompt !== undefined) {
    payload.systemPrompt = clampRawString(updates.systemPrompt, VALIDATION_LIMITS.SYSTEM_PROMPT_MAX);
  }
  if (updates.thinkingLevel !== undefined) {
    payload.thinkingLevel = sanitizeThinkingLevel(updates.thinkingLevel);
  }
  if (updates.messageCount !== undefined) {
    payload.messageCount = Math.max(0, Math.min(10000, Math.floor(updates.messageCount)));
  }
  if (updates.lastMessagePreview !== undefined) {
    payload.lastMessagePreview = clampString(
      updates.lastMessagePreview,
      VALIDATION_LIMITS.MESSAGE_PREVIEW_MAX
    );
  }

  try {
    await updateDoc(doc(db, path), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteConversationWithMessages(
  uid: string,
  conversationId: string
): Promise<void> {
  const convPath = `users/${uid}/conversations/${conversationId}`;
  const msgsPath = `${convPath}/messages`;
  try {
    const msgsSnap = await getDocs(
      query(collection(db, msgsPath), where('ownerId', '==', uid), limit(250))
    );
    const batch = writeBatch(db);
    msgsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, convPath));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}

export async function fetchMessages(uid: string, conversationId: string): Promise<ChatMessage[]> {
  const path = `users/${uid}/conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d): ChatMessage => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          conversationId: String(data.conversationId ?? conversationId),
          role: data.role === 'assistant' ? 'assistant' : 'user',
          content: String(data.content ?? ''),
          createdAtMs: toMillis(data.createdAt),
        };
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveMessageAndTouchConversation(
  uid: string,
  conversationId: string,
  message: { id?: string; role: 'user' | 'assistant'; content: string },
  conversationUpdates: {
    title?: string;
    messageCount: number;
    lastMessagePreview: string;
    systemPrompt?: string;
    thinkingLevel?: ThinkingLevel;
  }
): Promise<ChatMessage> {
  const messageId = message.id ?? generateSafeId('msg');
  const convPath = `users/${uid}/conversations/${conversationId}`;
  const msgPath = `${convPath}/messages/${messageId}`;
  const safeContent = clampRawString(message.content, VALIDATION_LIMITS.MESSAGE_CONTENT_MAX);
  const safePreview = clampString(
    conversationUpdates.lastMessagePreview.replace(/\s+/g, ' '),
    VALIDATION_LIMITS.MESSAGE_PREVIEW_MAX
  );

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, msgPath), {
      ownerId: uid,
      conversationId,
      role: message.role,
      content: safeContent,
      createdAt: serverTimestamp(),
    });

    const convPayload: Record<string, unknown> = {
      messageCount: Math.max(0, Math.min(10000, Math.floor(conversationUpdates.messageCount))),
      lastMessagePreview: safePreview,
      updatedAt: serverTimestamp(),
    };
    if (conversationUpdates.title !== undefined) {
      convPayload.title =
        clampString(conversationUpdates.title, VALIDATION_LIMITS.CONVERSATION_TITLE_MAX) || 'New chat';
    }
    if (conversationUpdates.systemPrompt !== undefined) {
      convPayload.systemPrompt = clampRawString(
        conversationUpdates.systemPrompt,
        VALIDATION_LIMITS.SYSTEM_PROMPT_MAX
      );
    }
    if (conversationUpdates.thinkingLevel !== undefined) {
      convPayload.thinkingLevel = sanitizeThinkingLevel(conversationUpdates.thinkingLevel);
    }

    batch.update(doc(db, convPath), convPayload);
    await batch.commit();

    return {
      id: messageId,
      ownerId: uid,
      conversationId,
      role: message.role,
      content: safeContent,
      createdAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, msgPath);
  }
}

export async function updateMessageContent(
  uid: string,
  conversationId: string,
  messageId: string,
  content: string
): Promise<void> {
  const path = `users/${uid}/conversations/${conversationId}/messages/${messageId}`;
  const safeContent = clampRawString(content, VALIDATION_LIMITS.MESSAGE_CONTENT_MAX);
  try {
    await updateDoc(doc(db, path), { content: safeContent });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMessageDoc(
  uid: string,
  conversationId: string,
  messageId: string
): Promise<void> {
  const path = `users/${uid}/conversations/${conversationId}/messages/${messageId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
