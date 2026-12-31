import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Menu,
  PanelLeftOpen,
  Pencil,
  RotateCcw,
  Search,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from './components/BrandMark.tsx';
import { ChatComposer } from './components/ChatComposer.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { MarkdownMessage } from './components/MarkdownMessage.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { OrbitNotificationBanner } from './features/companion/OrbitNotificationBanner.tsx';
import { VoiceCompanion } from './features/companion/VoiceCompanion.tsx';
import {
  cancelServerPushReminder,
  createOrbitReminder,
  loadOrbitReminders,
  playReminderChime,
  saveOrbitReminders,
  scheduleServerPushReminder,
  sendBrowserPushNotification,
  sendPhoneNotificationWithStatus,
  syncRemindersWithServiceWorker,
  type OrbitReminder,
  type PhonePushStatus,
} from './features/companion/reminderStore.ts';
import type { CompanionVoiceId } from './features/companion/companionTypes.ts';
import {
  extractMemories,
  generateChatTitle,
  generateFollowUps,
  streamChatResponse,
} from './lib/chatApi.ts';
import {
  buildMemoryContext,
  clearStoredMemories,
  loadStoredMemories,
  mergeNewMemories,
  saveStoredMemories,
  type StoredMemoryItem,
} from './lib/memory.ts';
import { auth, googleProvider } from './lib/firebase.ts';
import {
  createConversation,
  createPromptPreset,
  deleteConversationWithMessages,
  deleteMessageDoc,
  deletePromptPreset,
  fetchConversations,
  fetchMessages,
  fetchPromptPresets,
  loadOrCreateUserProfile,
  saveMessageAndTouchConversation,
  updateConversation,
  updateMessageContent,
  updatePromptPreset,
  updateUserPreferences,
} from './lib/firestoreStore.ts';
import {
  BUILT_IN_PRESETS,
  DEFAULT_SYSTEM_PROMPT,
  STARTER_PROMPTS,
} from './lib/presets.ts';
import { isSpeechSynthesisSupported, stripMarkdownForSpeech } from './lib/speech.ts';
import {
  clampString,
  generateSafeId,
  VALIDATION_LIMITS,
  type ThemeMode,
  type ThinkingLevel,
} from './lib/validation.ts';
import type { AttachedFile, ChatMessage, Conversation, MessageImage, PromptPreset } from './types/chat.ts';

const GUEST_STORAGE_KEY = 'stellabye-guest-state-v1';

interface GuestState {
  conversations: Conversation[];
  messagesByConv: Record<string, ChatMessage[]>;
  savedPresets: PromptPreset[];
  defaultSystemPrompt: string;
  defaultThinkingLevel: ThinkingLevel;
}

function loadGuestState(): GuestState {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) {
      return {
        conversations: [],
        messagesByConv: {},
        savedPresets: [],
        defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
        defaultThinkingLevel: 'medium',
      };
    }
    const parsed = JSON.parse(raw) as Partial<GuestState>;
    return {
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      messagesByConv:
        parsed.messagesByConv && typeof parsed.messagesByConv === 'object'
          ? parsed.messagesByConv
          : {},
      savedPresets: Array.isArray(parsed.savedPresets) ? parsed.savedPresets : [],
      defaultSystemPrompt:
        typeof parsed.defaultSystemPrompt === 'string' && parsed.defaultSystemPrompt.trim()
          ? parsed.defaultSystemPrompt
          : DEFAULT_SYSTEM_PROMPT,
      defaultThinkingLevel: parsed.defaultThinkingLevel ?? 'medium',
    };
  } catch {
    return {
      conversations: [],
      messagesByConv: {},
      savedPresets: [],
      defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
      defaultThinkingLevel: 'medium',
    };
  }
}

function formatMessageTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export default function App() {
  // Theme
  const [theme, setTheme] = useState<ThemeMode>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );

  // Auth
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  // Layout drawers
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [promptDrawerOpen, setPromptDrawerOpen] = useState(false);

  // Workspace data
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>({});
  const [memories, setMemories] = useState<StoredMemoryItem[]>([]);
  const [savedPresets, setSavedPresets] = useState<PromptPreset[]>([]);
  const [defaultSystemPrompt, setDefaultSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [draftSystemPrompt, setDraftSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [draftThinkingLevel, setDraftThinkingLevel] = useState<ThinkingLevel>('medium');
  const [dataLoading, setDataLoading] = useState(false);

  // Composer & stream state
  const [composerValue, setComposerValue] = useState('');
  const [attachments, setAttachments] = useState<AttachedFile[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState('');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [editingHeaderTitle, setEditingHeaderTitle] = useState(false);
  const [headerTitleDraft, setHeaderTitleDraft] = useState('');
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [companionOpen, setCompanionOpen] = useState(false);
  const [orbitReminders, setOrbitReminders] = useState<OrbitReminder[]>(() => loadOrbitReminders());
  const [activeOrbitAlerts, setActiveOrbitAlerts] = useState<OrbitReminder[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const promptSyncTimerRef = useRef<number | null>(null);
  const memoriesRef = useRef<StoredMemoryItem[]>([]);
  memoriesRef.current = memories;

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const activeMessages = useMemo(
    () => (activeConversationId ? messagesByConv[activeConversationId] ?? [] : []),
    [activeConversationId, messagesByConv]
  );

  const allPresets = useMemo(
    () => [...savedPresets, ...BUILT_IN_PRESETS],
    [savedPresets]
  );

  const activeSystemPrompt = activeConversation
    ? activeConversation.systemPrompt
    : draftSystemPrompt;

  const activeThinkingLevel = activeConversation
    ? activeConversation.thinkingLevel
    : draftThinkingLevel;

  const activePromptLabel = useMemo(() => {
    const trimmed = activeSystemPrompt.trim();
    const match = allPresets.find((p) => p.content.trim() === trimmed);
    if (match) return match.name;
    return trimmed ? 'Custom prompt' : 'STELLABYTE Y1';
  }, [activeSystemPrompt, allPresets]);

  // Apply theme class to document root
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('stellabye-theme', theme);
    } catch {
      // ignore storage failure
    }
  }, [theme]);

  // Stop speech synthesis on unmount
  useEffect(() => {
    return () => {
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Global ORBITS reminder scheduler (fires fancy notifications even outside ORBITS)
  const orbitRemindersRef = useRef<OrbitReminder[]>(orbitReminders);
  orbitRemindersRef.current = orbitReminders;

  useEffect(() => {
    saveOrbitReminders(orbitReminders);
    syncRemindersWithServiceWorker(orbitReminders);
  }, [orbitReminders]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type?: string; action?: string; id?: string; dueAtMs?: number }
        | undefined;
      if (!msg || msg.type !== 'ORBIT_REMINDER_ACTION' || !msg.id) return;

      if (msg.action === 'snooze' && typeof msg.dueAtMs === 'number') {
        const nextDue = msg.dueAtMs;
        setActiveOrbitAlerts((prev) => prev.filter((a) => a.id !== msg.id));
        setOrbitReminders((prev) =>
          prev.map((r) => (r.id === msg.id ? { ...r, dueAtMs: nextDue, fired: false } : r))
        );
      } else if (msg.action === 'done') {
        setActiveOrbitAlerts((prev) => prev.filter((a) => a.id !== msg.id));
        setOrbitReminders((prev) =>
          prev.map((r) => (r.id === msg.id ? { ...r, fired: true } : r))
        );
      } else if (msg.action === 'fired') {
        const matched = orbitRemindersRef.current.find((r) => r.id === msg.id);
        setOrbitReminders((prev) =>
          prev.map((r) => (r.id === msg.id ? { ...r, fired: true } : r))
        );
        if (matched) {
          setActiveOrbitAlerts((alerts) =>
            alerts.some((a) => a.id === matched.id) ? alerts : [matched, ...alerts].slice(0, 4)
          );
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      const due = orbitRemindersRef.current.filter((r) => !r.fired && r.dueAtMs <= now);
      if (due.length === 0) return;

      const dueIds = new Set(due.map((d) => d.id));
      due.forEach((rem) => {
        playReminderChime();
        sendBrowserPushNotification(rem);
      });
      setOrbitReminders((prev) =>
        prev.map((r) => (dueIds.has(r.id) ? { ...r, fired: true } : r))
      );
      setActiveOrbitAlerts((alerts) => {
        const existingIds = new Set(alerts.map((a) => a.id));
        return [...due.filter((d) => !existingIds.has(d.id)), ...alerts].slice(0, 4);
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleAddOrbitReminder = useCallback(
    (title: string, dueAtMs: number, voiceId: CompanionVoiceId) => {
      const next = createOrbitReminder({ title, dueAtMs, voiceId });
      setOrbitReminders((prev) => [next, ...prev].slice(0, 50));
      scheduleServerPushReminder(next);
    },
    []
  );

  const handleDeleteOrbitReminder = useCallback((id: string) => {
    cancelServerPushReminder(id);
    setOrbitReminders((prev) => prev.filter((r) => r.id !== id));
    setActiveOrbitAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const handleSnoozeOrbitAlert = useCallback((id: string, minutes: number) => {
    const newDue = Date.now() + minutes * 60_000;
    const matched = orbitRemindersRef.current.find((r) => r.id === id);
    if (matched) {
      scheduleServerPushReminder({ ...matched, dueAtMs: newDue, fired: false });
    }
    setActiveOrbitAlerts((prev) => prev.filter((a) => a.id !== id));
    setOrbitReminders((prev) =>
      prev.map((r) => (r.id === id ? { ...r, dueAtMs: newDue, fired: false } : r))
    );
  }, []);

  const handlePreviewOrbitNotification = useCallback(
    async (voiceId: CompanionVoiceId): Promise<PhonePushStatus> => {
      const sample = createOrbitReminder({
        title: 'Take a quick breath & sip some water!',
        dueAtMs: Date.now(),
        voiceId,
      });
      playReminderChime();
      setActiveOrbitAlerts((prev) => [sample, ...prev].slice(0, 4));
      return sendPhoneNotificationWithStatus(sample, {
        preferServerPush: true,
        requestPermission: true,
      });
    },
    []
  );

  // Global keyboard shortcuts (Cmd/Ctrl+K command palette, Cmd/Ctrl+Shift+O new chat)
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Escape' && lightboxImage) {
        setLightboxImage(null);
        return;
      }
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setActiveConversationId(null);
        setDraftSystemPrompt(defaultSystemPrompt);
        setAttachments([]);
        setEditingMsgId(null);
        setErrorBanner(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, defaultSystemPrompt, lightboxImage]);

  // Persist guest state to localStorage when signed out
  useEffect(() => {
    if (!authReady || user) return;
    try {
      const payload: GuestState = {
        conversations: conversations.slice(0, 50),
        messagesByConv,
        savedPresets: savedPresets.slice(0, 50),
        defaultSystemPrompt,
        defaultThinkingLevel: draftThinkingLevel,
      };
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }, [authReady, user, conversations, messagesByConv, savedPresets, defaultSystemPrompt, draftThinkingLevel]);

  // Auth lifecycle & initial data load
  useEffect(() => {
    let activeUid: string | null = null;
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      activeUid = nextUser?.uid ?? null;
      setUser(nextUser);
      setSigningIn(false);
      setErrorBanner(null);
      setAuthReady(true);

      if (nextUser) {
        const uid = nextUser.uid;
        setMessagesByConv({});
        setActiveConversationId(null);
        setMemories(loadStoredMemories(uid));

        // Load profile, conversations, and saved prompts in parallel without blocking the UI
        void Promise.all([
          loadOrCreateUserProfile(
            uid,
            nextUser.displayName ?? 'User',
            nextUser.photoURL ?? '',
            theme
          ),
          fetchConversations(uid),
          fetchPromptPresets(uid),
        ])
          .then(([profile, cloudConvs, cloudPresets]) => {
            if (activeUid !== uid) return;
            setDefaultSystemPrompt(profile.defaultSystemPrompt || DEFAULT_SYSTEM_PROMPT);
            setDraftSystemPrompt(profile.defaultSystemPrompt || DEFAULT_SYSTEM_PROMPT);
            setDraftThinkingLevel(profile.defaultThinkingLevel);
            setTheme(profile.theme);
            setConversations(cloudConvs);
            setSavedPresets(cloudPresets);

            // Quietly pre-warm recent past chat messages for cross-conversation memory recall
            const recentToWarm = cloudConvs.filter((c) => c.messageCount > 0).slice(0, 3);
            for (const conv of recentToWarm) {
              void fetchMessages(uid, conv.id)
                .then((loaded) => {
                  if (activeUid !== uid || loaded.length === 0) return;
                  setMessagesByConv((prev) => (prev[conv.id] ? prev : { ...prev, [conv.id]: loaded }));
                })
                .catch(() => {
                  // ignore background warm-up errors
                });
            }
          })
          .catch((err) => {
            if (activeUid !== uid) return;
            console.error('Background workspace load failed:', err);
          })
          .finally(() => {
            if (activeUid === uid) {
              setDataLoading(false);
            }
          });
      } else {
        setDataLoading(false);
        const guest = loadGuestState();
        setConversations(guest.conversations);
        setMessagesByConv(guest.messagesByConv);
        setMemories(loadStoredMemories('guest'));
        setSavedPresets(guest.savedPresets);
        setDefaultSystemPrompt(guest.defaultSystemPrompt);
        setDraftSystemPrompt(guest.defaultSystemPrompt);
        setDraftThinkingLevel(guest.defaultThinkingLevel);
        setActiveConversationId(null);
      }
    });

    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load messages when selecting a synced conversation
  useEffect(() => {
    if (!user || !activeConversationId) return;
    if (messagesByConv[activeConversationId]) return;

    let cancelled = false;
    fetchMessages(user.uid, activeConversationId)
      .then((loaded) => {
        if (!cancelled) {
          setMessagesByConv((prev) => ({
            ...prev,
            [activeConversationId]: loaded,
          }));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorBanner(
            err instanceof Error ? err.message : 'Failed to load messages for this chat.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, activeConversationId, messagesByConv]);

  // Smart scroll handling
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 120;
    isNearBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && activeMessages.length > 0);
  }, [activeMessages.length]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom(isStreaming ? 'auto' : 'smooth');
    }
  }, [activeMessages, isStreaming, scrollToBottom]);

  // Auth actions
  const handleSignIn = async () => {
    setSigningIn(true);
    setErrorBanner(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      if (code === 'auth/popup-blocked') {
        setErrorBanner('Your browser blocked the sign-in popup. Please allow popups and try again.');
        return;
      }
      if (code === 'auth/unauthorized-domain') {
        setErrorBanner('This domain is not authorized for Google Sign-In yet.');
        return;
      }
      const message = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      setErrorBanner(message);
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    abortControllerRef.current?.abort();
    await signOut(auth);
  };

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user) {
      void updateUserPreferences(user.uid, { theme: next });
    }
  };

  // New chat
  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    setActiveConversationId(null);
    setDraftSystemPrompt(defaultSystemPrompt);
    setComposerValue('');
    setErrorBanner(null);
    setEditingHeaderTitle(false);
  }, [defaultSystemPrompt, isStreaming]);

  // Debounced Firestore sync for per-chat system prompt / thinking level
  const scheduleConversationSync = (
    convId: string,
    updates: { systemPrompt?: string; thinkingLevel?: ThinkingLevel }
  ) => {
    if (!user) return;
    if (promptSyncTimerRef.current) {
      window.clearTimeout(promptSyncTimerRef.current);
    }
    promptSyncTimerRef.current = window.setTimeout(() => {
      void updateConversation(user.uid, convId, updates);
    }, 650);
  };

  const handleChangeSystemPrompt = (nextPrompt: string) => {
    if (activeConversationId) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversationId
            ? { ...c, systemPrompt: nextPrompt, updatedAtMs: Date.now() }
            : c
        )
      );
      scheduleConversationSync(activeConversationId, { systemPrompt: nextPrompt });
    } else {
      setDraftSystemPrompt(nextPrompt);
    }
  };

  const handleSetDefaultPrompt = (content: string, presetId?: string) => {
    const safe = content.trim() || DEFAULT_SYSTEM_PROMPT;
    setDefaultSystemPrompt(safe);
    if (!activeConversationId) {
      setDraftSystemPrompt(safe);
    }
    if (user) {
      void updateUserPreferences(user.uid, {
        defaultSystemPrompt: safe,
        ...(presetId ? { defaultPresetId: presetId } : {}),
      });
    }
  };

  const handleApplyPresetToNewChat = (preset: PromptPreset) => {
    handleNewChat();
    setDraftSystemPrompt(preset.content);
    setPromptDrawerOpen(false);
  };

  // Preset CRUD
  const handleCreatePreset = async (input: {
    name: string;
    description: string;
    content: string;
  }) => {
    if (user) {
      const created = await createPromptPreset(user.uid, input);
      setSavedPresets((prev) => [created, ...prev]);
    } else {
      const localPreset: PromptPreset = {
        id: generateSafeId('prm'),
        ownerId: 'guest',
        name: clampString(input.name, VALIDATION_LIMITS.PROMPT_NAME_MAX) || 'Custom prompt',
        description: clampString(input.description, VALIDATION_LIMITS.PROMPT_DESCRIPTION_MAX),
        content: input.content.slice(0, VALIDATION_LIMITS.SYSTEM_PROMPT_MAX),
      };
      setSavedPresets((prev) => [localPreset, ...prev]);
    }
  };

  const handleUpdatePreset = async (
    id: string,
    input: { name: string; description: string; content: string }
  ) => {
    if (user) {
      await updatePromptPreset(user.uid, id, input);
    }
    setSavedPresets((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...input } : p))
    );
  };

  const handleDeletePreset = async (id: string) => {
    if (user) {
      await deletePromptPreset(user.uid, id);
    }
    setSavedPresets((prev) => prev.filter((p) => p.id !== id));
  };

  // Conversation management
  const handleRenameConversation = (id: string, title: string) => {
    const safeTitle = clampString(title, VALIDATION_LIMITS.CONVERSATION_TITLE_MAX) || 'New chat';
    setConversations((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, title: safeTitle, updatedAtMs: Date.now() } : c
      )
    );
    if (user) {
      void updateConversation(user.uid, id, { title: safeTitle });
    }
  };

  const handleTogglePin = (id: string) => {
    const target = conversations.find((c) => c.id === id);
    if (!target) return;
    const nextPinned = !target.pinned;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, pinned: nextPinned, updatedAtMs: Date.now() } : c
      )
    );
    if (user) {
      void updateConversation(user.uid, id, { pinned: nextPinned });
    }
  };

  const handleDeleteConversation = (id: string) => {
    if (activeConversationId === id && isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    setConversations((prev) => prev.filter((c) => c.id !== id));
    setMessagesByConv((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (activeConversationId === id) {
      setActiveConversationId(null);
      setDraftSystemPrompt(defaultSystemPrompt);
    }
    if (user) {
      void deleteConversationWithMessages(user.uid, id);
    }
  };

  // Core send + stream function
  const sendPrompt = async (
    rawPrompt: string,
    options?: {
      regenerateMessageId?: string;
      baseHistory?: ChatMessage[];
      reuseUserMessageId?: string;
      attachedFiles?: AttachedFile[];
      reusedImages?: MessageImage[];
    }
  ) => {
    const filesToAttach = options?.attachedFiles ?? [];
    const textAttachments = filesToAttach.filter(
      (f): f is Extract<AttachedFile, { kind: 'text' }> => f.kind === 'text'
    );
    const imageAttachments = filesToAttach.filter(
      (f): f is Extract<AttachedFile, { kind: 'image' }> => f.kind === 'image'
    );
    const messageImages: MessageImage[] = options?.reusedImages?.length
      ? options.reusedImages
      : imageAttachments.map((img) => ({
          name: img.name,
          mimeType: img.mimeType,
          data: img.base64,
          dataUrl: img.dataUrl,
        }));

    const attachmentBlock = textAttachments.length
      ? textAttachments
          .map((f) => `\n\n--- Attached file: ${f.name} ---\n\`\`\`\n${f.content}\n\`\`\``)
          .join('')
      : '';
    const trimmedPrompt = rawPrompt.trim();
    const defaultPromptForAttachments =
      messageImages.length > 0
        ? messageImages.length === 1
          ? 'What is in this image? Please analyze it clearly.'
          : 'Please analyze these images clearly.'
        : textAttachments.length > 0
          ? 'Please analyze the attached file(s).'
          : '';
    const promptText = `${trimmedPrompt || defaultPromptForAttachments}${attachmentBlock}`.slice(
      0,
      VALIDATION_LIMITS.MESSAGE_CONTENT_MAX
    );
    if (!promptText.trim() || isStreaming) return;

    setErrorBanner(null);
    isNearBottomRef.current = true;
    if (filesToAttach.length > 0) {
      setAttachments([]);
    }

    let targetConvId = activeConversationId;
    let currentPrompt = activeSystemPrompt;
    let currentLevel = activeThinkingLevel;
    let isFirstTurn = false;
    let pendingSetupPromise: Promise<void> = Promise.resolve();

    if (!targetConvId) {
      isFirstTurn = true;
      const initialTitle = clampString(promptText.replace(/\s+/g, ' '), 48) || 'New chat';
      const newConvId = generateSafeId('conv');
      const now = Date.now();
      const optimisticConv: Conversation = {
        id: newConvId,
        ownerId: user?.uid ?? 'guest',
        title: initialTitle,
        systemPrompt: currentPrompt,
        thinkingLevel: currentLevel,
        messageCount: 0,
        lastMessagePreview: '',
        pinned: false,
        createdAtMs: now,
        updatedAtMs: now,
      };
      setConversations((prev) => [optimisticConv, ...prev]);
      targetConvId = newConvId;
      setActiveConversationId(newConvId);

      if (user) {
        pendingSetupPromise = createConversation(user.uid, {
          id: newConvId,
          title: initialTitle,
          systemPrompt: currentPrompt,
          thinkingLevel: currentLevel,
        })
          .then(() => undefined)
          .catch((err) => {
            setErrorBanner(err instanceof Error ? err.message : 'Could not create conversation.');
          });
      }
    }

    const existingList = options?.baseHistory ?? messagesByConv[targetConvId] ?? [];
    const ownerId = user?.uid ?? 'guest';

    const skipUserSave = Boolean(options?.regenerateMessageId || options?.reuseUserMessageId);
    const userMessageId = skipUserSave ? '' : generateSafeId('msg');
    const assistantMessageId = options?.regenerateMessageId ?? generateSafeId('msg');
    const HISTORY_WINDOW = 40;
    const selectWindow = (list: ChatMessage[]) => {
      const windowed =
        list.length <= HISTORY_WINDOW
          ? list
          : [...list.slice(0, 2), ...list.slice(-(HISTORY_WINDOW - 2))];

      // Keep full image data for the latest 3 image-bearing user messages so follow-up questions work without huge payloads
      const imageMsgIndices: number[] = [];
      windowed.forEach((m, i) => {
        if (m.role === 'user' && m.images && m.images.length > 0) {
          imageMsgIndices.push(i);
        }
      });
      const keepImageSet = new Set(imageMsgIndices.slice(-3));

      return windowed.map((m, i) => ({
        role: m.role,
        content: m.content,
        ...(keepImageSet.has(i) && m.images && m.images.length > 0
          ? {
              images: m.images.map((img) => ({
                name: img.name,
                mimeType: img.mimeType,
                data: img.data,
              })),
            }
          : {}),
      }));
    };

    let historyForApi: {
      role: 'user' | 'assistant';
      content: string;
      images?: { name?: string; mimeType: MessageImage['mimeType']; data: string }[];
    }[] = [];
    let updatedCount = existingList.length;

    if (options?.regenerateMessageId) {
      historyForApi = selectWindow(
        existingList.filter((m) => m.id !== options.regenerateMessageId && !m.isError)
      );

      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
          m.id === assistantMessageId
            ? { ...m, content: '', isStreaming: true, isError: false, followUps: undefined }
            : m
        ),
      }));
    } else if (options?.reuseUserMessageId) {
      const assistantPlaceholder: ChatMessage = {
        id: assistantMessageId,
        ownerId,
        conversationId: targetConvId,
        role: 'assistant',
        content: '',
        createdAtMs: Date.now(),
        isStreaming: true,
      };
      updatedCount = existingList.length;
      historyForApi = selectWindow(existingList.filter((m) => !m.isError));

      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: [...existingList, assistantPlaceholder],
      }));
    } else {
      const userMsg: ChatMessage = {
        id: userMessageId,
        ownerId,
        conversationId: targetConvId,
        role: 'user',
        content: promptText,
        createdAtMs: Date.now(),
        ...(messageImages.length > 0 ? { images: messageImages } : {}),
      };
      const assistantPlaceholder: ChatMessage = {
        id: assistantMessageId,
        ownerId,
        conversationId: targetConvId,
        role: 'assistant',
        content: '',
        createdAtMs: Date.now(),
        isStreaming: true,
      };

      updatedCount = existingList.length + 1;
      historyForApi = selectWindow([...existingList.filter((m) => !m.isError), userMsg]);

      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: [...(prev[targetConvId] ?? []), userMsg, assistantPlaceholder],
      }));
      setComposerValue('');

      if (user) {
        const uid = user.uid;
        const convIdSnapshot = targetConvId;
        pendingSetupPromise = pendingSetupPromise
          .then(() =>
            saveMessageAndTouchConversation(
              uid,
              convIdSnapshot,
              { id: userMessageId, role: 'user', content: promptText },
              {
                messageCount: updatedCount,
                lastMessagePreview: promptText,
                systemPrompt: currentPrompt,
                thinkingLevel: currentLevel,
              }
            )
          )
          .then(() => undefined)
          .catch((err) => {
            setErrorBanner(err instanceof Error ? err.message : 'Failed to save your message.');
          });
      }
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);

    let fullText = '';
    let streamFailed = false;
    let rafId: number | null = null;

    const flushStreamingText = () => {
      rafId = null;
      const snapshot = fullText;
      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
          m.id === assistantMessageId
            ? { ...m, content: snapshot, statusText: undefined }
            : m
        ),
      }));
    };

    const memoryContext = buildMemoryContext({
      memories: memoriesRef.current,
      conversations,
      messagesByConv,
      activeConversationId: targetConvId,
      latestPrompt: promptText,
    });

    try {
      await streamChatResponse({
        messages: historyForApi,
        systemPrompt: currentPrompt,
        thinkingLevel: currentLevel,
        webSearch: webSearchEnabled,
        memoryContext,
        signal: controller.signal,
        onStatus: (statusText) => {
          setMessagesByConv((prev) => ({
            ...prev,
            [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
              m.id === assistantMessageId ? { ...m, statusText } : m
            ),
          }));
        },
        onSources: (sources) => {
          setMessagesByConv((prev) => ({
            ...prev,
            [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
              m.id === assistantMessageId ? { ...m, sources } : m
            ),
          }));
        },
        onDelta: (chunk) => {
          fullText += chunk;
          if (rafId === null) {
            rafId = window.requestAnimationFrame(flushStreamingText);
          }
        },
      });
    } catch (err) {
      if (controller.signal.aborted) {
        // User intentionally stopped generation
      } else {
        streamFailed = true;
        const message =
          err instanceof Error
            ? err.message
            : 'STELLABYTE Y1 could not complete the response.';
        setErrorBanner(message);
        if (!fullText) {
          setMessagesByConv((prev) => ({
            ...prev,
            [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
              m.id === assistantMessageId
                ? { ...m, content: message, isStreaming: false, isError: true }
                : m
            ),
          }));
        }
      }
    } finally {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      setIsStreaming(false);
      abortControllerRef.current = null;
    }

    // Finalize assistant message in state & Firestore
    if (fullText.trim()) {
      const finalContent = fullText;
      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
          m.id === assistantMessageId
            ? { ...m, content: finalContent, isStreaming: false, isError: false }
            : m
        ),
      }));

      const finalCount = options?.regenerateMessageId ? existingList.length : updatedCount + 1;

      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                messageCount: finalCount,
                lastMessagePreview: clampString(
                  finalContent.replace(/\s+/g, ' '),
                  VALIDATION_LIMITS.MESSAGE_PREVIEW_MAX
                ),
                updatedAtMs: Date.now(),
              }
            : c
        )
      );

      if (user) {
        const uid = user.uid;
        const convIdSnapshot = targetConvId;
        void pendingSetupPromise
          .then(async () => {
            if (options?.regenerateMessageId) {
              await updateMessageContent(uid, convIdSnapshot, assistantMessageId, finalContent);
              await updateConversation(uid, convIdSnapshot, {
                lastMessagePreview: finalContent.replace(/\s+/g, ' '),
              });
            } else {
              await saveMessageAndTouchConversation(
                uid,
                convIdSnapshot,
                { id: assistantMessageId, role: 'assistant', content: finalContent },
                {
                  messageCount: finalCount,
                  lastMessagePreview: finalContent.replace(/\s+/g, ' '),
                }
              );
            }
          })
          .catch((err) => {
            setErrorBanner(err instanceof Error ? err.message : 'Failed to save assistant reply.');
          });
      }

      // Generate concise AI title after first exchange
      if (isFirstTurn && !streamFailed) {
        void generateChatTitle(promptText, finalContent).then((aiTitle) => {
          if (aiTitle) {
            handleRenameConversation(targetConvId, aiTitle);
          }
        });
      }

      // Generate smart follow-up prompt suggestions asynchronously
      if (!streamFailed) {
        void generateFollowUps(promptText, finalContent).then((suggestions) => {
          if (suggestions.length > 0) {
            setMessagesByConv((prev) => ({
              ...prev,
              [targetConvId]: (prev[targetConvId] ?? []).map((m) =>
                m.id === assistantMessageId ? { ...m, followUps: suggestions } : m
              ),
            }));
          }
        });

        // Memorize durable facts from this exchange asynchronously (0ms latency impact)
        if (!options?.regenerateMessageId) {
          const memoryUid = user?.uid ?? 'guest';
          const existingFactTexts = memoriesRef.current.map((m) => m.text);
          void extractMemories(promptText, finalContent, existingFactTexts).then((newFacts) => {
            if (newFacts.length === 0) return;
            setMemories((prev) => {
              const merged = mergeNewMemories(prev, newFacts);
              saveStoredMemories(memoryUid, merged);
              return merged;
            });
          });
        }
      }
    } else if (!streamFailed) {
      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: (prev[targetConvId] ?? []).filter((m) => m.id !== assistantMessageId),
      }));
    }
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleRegenerate = (assistantMsg: ChatMessage) => {
    if (!activeConversationId || isStreaming) return;
    const list = messagesByConv[activeConversationId] ?? [];
    const idx = list.findIndex((m) => m.id === assistantMsg.id);
    if (idx <= 0) return;
    const precedingUser = [...list.slice(0, idx)].reverse().find((m) => m.role === 'user');
    if (!precedingUser) return;

    void sendPrompt(precedingUser.content, {
      regenerateMessageId: assistantMsg.id,
      baseHistory: list.slice(0, idx + 1),
      reusedImages: precedingUser.images,
    });
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => setCopiedMsgId(null), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  const handleToggleSpeak = (msg: ChatMessage) => {
    if (!isSpeechSynthesisSupported()) {
      setErrorBanner('Read-aloud is not supported in this browser.');
      return;
    }
    if (speakingMsgId === msg.id) {
      window.speechSynthesis.cancel();
      setSpeakingMsgId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const cleanText = stripMarkdownForSpeech(msg.content);
    if (!cleanText) return;
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.rate = 1.04;
    utterance.onend = () => setSpeakingMsgId(null);
    utterance.onerror = () => setSpeakingMsgId(null);
    setSpeakingMsgId(msg.id);
    window.speechSynthesis.speak(utterance);
  };

  const handleSubmitEditedMessage = async (msg: ChatMessage) => {
    const edited = editingMsgDraft.trim();
    if (!edited || !activeConversationId || isStreaming) return;
    const list = messagesByConv[activeConversationId] ?? [];
    const idx = list.findIndex((m) => m.id === msg.id);
    if (idx === -1) return;

    const trailing = list.slice(idx + 1);
    const updatedUserMsg: ChatMessage = { ...msg, content: edited };
    const nextHistory = [...list.slice(0, idx), updatedUserMsg];

    setEditingMsgId(null);
    setEditingMsgDraft('');
    setMessagesByConv((prev) => ({
      ...prev,
      [activeConversationId]: nextHistory,
    }));

    if (user) {
      try {
        await updateMessageContent(user.uid, activeConversationId, msg.id, edited);
        for (const old of trailing) {
          if (!old.isError) {
            await deleteMessageDoc(user.uid, activeConversationId, old.id);
          }
        }
        await updateConversation(user.uid, activeConversationId, {
          messageCount: nextHistory.length,
          lastMessagePreview: edited.replace(/\s+/g, ' '),
        });
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Could not update your message.');
      }
    }

    void sendPrompt(edited, {
      reuseUserMessageId: msg.id,
      baseHistory: nextHistory,
    });
  };

  const handleExportMarkdown = () => {
    if (!activeConversation || activeMessages.length === 0) return;
    const lines = [
      `# ${activeConversation.title}`,
      '',
      `> System prompt: ${activeConversation.systemPrompt || DEFAULT_SYSTEM_PROMPT}`,
      '',
      ...activeMessages.flatMap((m) => [
        `### ${m.role === 'user' ? 'You' : 'STELLABYTE Y1'}`,
        '',
        m.content,
        '',
      ]),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${activeConversation.title.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase() || 'stellabyte-chat'}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const commitHeaderRename = () => {
    if (activeConversationId && headerTitleDraft.trim()) {
      handleRenameConversation(activeConversationId, headerTitleDraft.trim());
    }
    setEditingHeaderTitle(false);
  };

  if (!authReady) {
    return (
      <div className="sb-dome-bg flex min-h-dvh w-full flex-col items-center justify-center gap-3.5 text-[var(--sb-ink)]">
        <div className="relative flex h-20 w-20 items-center justify-center">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-[var(--sb-accent)]/30"
          />
          <BrandMark size={44} className="rounded-xl" />
        </div>
        <p className="text-xs font-medium tracking-wide text-[var(--sb-ink-muted)]">
          Loading STELLABYTE Y1...
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onSignIn={() => void handleSignIn()}
        signingIn={signingIn}
        error={errorBanner}
        onDismissError={() => setErrorBanner(null)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />
    );
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--sb-canvas)] text-[var(--sb-ink)]">
      {/* Left Sidebar */}
      <Sidebar
        open={sidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onCollapseDesktop={() => setSidebarOpen(false)}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={(id) => {
          setActiveConversationId(id);
          setErrorBanner(null);
          isNearBottomRef.current = true;
        }}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onTogglePin={handleTogglePin}
        onDeleteConversation={handleDeleteConversation}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        user={user}
        authReady={authReady}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        signingIn={signingIn}
      />

      {/* Main Column */}
      <div className="sb-dome-bg flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--sb-border)] bg-[var(--sb-sidebar)]/80 backdrop-blur-md px-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {/* Mobile menu toggle */}
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="flex lg:hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Desktop sidebar reopen button */}
            {!sidebarOpen ? (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden lg:flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
                aria-label="Open sidebar"
                title="Open sidebar"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            ) : null}

            {activeConversation ? (
              editingHeaderTitle ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitHeaderRename();
                  }}
                  className="min-w-0"
                >
                  <input
                    type="text"
                    value={headerTitleDraft}
                    onChange={(e) => setHeaderTitleDraft(e.target.value)}
                    onBlur={commitHeaderRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingHeaderTitle(false);
                    }}
                    autoFocus
                    maxLength={VALIDATION_LIMITS.CONVERSATION_TITLE_MAX}
                    className="w-64 max-w-full rounded-lg border border-[var(--sb-accent)] bg-[var(--sb-surface)] px-2.5 py-1 text-sm font-medium text-[var(--sb-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--sb-ring)]"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setHeaderTitleDraft(activeConversation.title);
                    setEditingHeaderTitle(true);
                  }}
                  className="truncate rounded-lg px-2 py-1 text-sm font-semibold text-[var(--sb-ink)] hover:bg-[var(--sb-surface-hover)] transition-colors"
                  title="Click to rename conversation"
                >
                  {activeConversation.title}
                </button>
              )
            ) : (
              <span className="font-display text-sm font-semibold tracking-tight text-[var(--sb-ink)] whitespace-nowrap">
                STELLABYTE Y1
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCompanionOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors whitespace-nowrap"
              title="Open ORBITS"
              aria-label="Open ORBITS"
            >
              <span className="flex items-center gap-0.5" aria-hidden="true">
                <span className="h-1.5 w-1.5 rounded-full bg-[#addaff]" />
                <span className="h-2 w-2 rounded-full bg-[#f8c6e2]" />
                <span className="h-1.5 w-1.5 rounded-full bg-[#b6ebda]" />
              </span>
              <span className="text-[11px] tracking-wide sm:text-xs">ORBITS</span>
            </button>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors whitespace-nowrap"
              title="Quick search & commands (Ctrl/Cmd + K)"
              aria-label="Open command palette"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline font-mono text-[11px] opacity-75">⌘K</span>
            </button>
          </div>
        </header>

        {/* Scrollable Chat Viewport */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="custom-scrollbar relative flex-1 overflow-y-auto"
        >
          {errorBanner ? (
            <div className="mx-auto mt-4 max-w-[780px] px-4 sm:px-6">
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                <p className="min-w-0 flex-1 break-words text-[13px] leading-relaxed">{errorBanner}</p>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="shrink-0 rounded p-0.5 text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 transition-colors"
                  aria-label="Dismiss error"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : null}

          {dataLoading ? (
            <div className="flex h-full items-center justify-center p-8 text-sm text-[var(--sb-ink-muted)]">
              Loading your workspace...
            </div>
          ) : activeMessages.length === 0 ? (
            /* Empty State */
            <div className="mx-auto flex min-h-full max-w-[780px] flex-col items-center justify-center px-4 py-12 sm:px-6">
              <div className="relative mb-6 flex h-24 w-24 items-center justify-center">
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full border border-dashed border-[var(--sb-teal)]/35"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-2 rounded-full border border-[var(--sb-accent)]/35"
                />
                <BrandMark size={58} className="rounded-xl shadow-[var(--sb-shadow)]" />
              </div>
              <h1 className="font-display text-center text-2xl sm:text-[2.1rem] font-semibold tracking-tight text-[var(--sb-ink)] [text-wrap:balance]">
                What can I help with?
              </h1>
              <p className="mt-2.5 text-center text-xs sm:text-sm text-[var(--sb-ink-muted)]">
                <span className="font-medium text-[var(--sb-accent)]">STELLABYTE Y1</span>
              </p>

              <div className="mt-8 grid w-full max-w-[660px] grid-cols-1 gap-2.5 sm:grid-cols-2">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => void sendPrompt(item.prompt)}
                    className="group rounded-xl border border-[var(--sb-border)] bg-[var(--sb-surface)]/85 backdrop-blur-sm p-4 text-left hover:border-[var(--sb-accent)]/60 hover:bg-[var(--sb-surface-hover)] transition-colors"
                  >
                    <div className="text-[13px] font-semibold text-[var(--sb-ink)] group-hover:text-[var(--sb-accent)] transition-colors">
                      {item.title}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--sb-ink-muted)]">
                      {item.prompt}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Message List */
            <div className="mx-auto w-full max-w-[780px] space-y-6 px-4 py-7 sm:px-6">
              {activeMessages.map((msg, msgIndex) => {
                const isLatestAssistant =
                  msg.role === 'assistant' && msgIndex === activeMessages.length - 1;

                if (msg.role === 'user') {
                  const isEditing = editingMsgId === msg.id;
                  return (
                    <div key={msg.id} className="group flex flex-col items-end">
                      {isEditing ? (
                        <div className="w-full max-w-[88%] sm:max-w-[82%] rounded-2xl border border-[var(--sb-accent)] bg-[var(--sb-surface)] p-3 shadow-[var(--sb-shadow)]">
                          <textarea
                            value={editingMsgDraft}
                            onChange={(e) => setEditingMsgDraft(e.target.value)}
                            rows={Math.min(8, Math.max(2, editingMsgDraft.split('\n').length))}
                            autoFocus
                            className="custom-scrollbar w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--sb-ink)] focus:outline-none"
                          />
                          <div className="mt-2.5 flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditingMsgDraft('');
                              }}
                              className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSubmitEditedMessage(msg)}
                              disabled={!editingMsgDraft.trim() || isStreaming}
                              className="rounded-lg bg-[var(--sb-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-40 transition-colors"
                            >
                              Save & resend
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {msg.images && msg.images.length > 0 ? (
                            <div className="mb-2 flex max-w-[85%] sm:max-w-[78%] flex-wrap justify-end gap-2">
                              {msg.images.map((img, imgIdx) => (
                                <button
                                  key={`${msg.id}-img-${imgIdx}`}
                                  type="button"
                                  onClick={() => setLightboxImage({ src: img.dataUrl, alt: img.name })}
                                  className="group/img overflow-hidden rounded-xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] shadow-[var(--sb-shadow)] transition-transform hover:scale-[1.02] focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]"
                                  title="Click to view full image"
                                >
                                  <img
                                    src={img.dataUrl}
                                    alt={img.name}
                                    className="max-h-56 max-w-[260px] object-cover"
                                  />
                                </button>
                              ))}
                            </div>
                          ) : null}
                          <div className="max-w-[85%] sm:max-w-[78%] rounded-2xl border border-[var(--sb-bubble-user-border)] bg-[var(--sb-bubble-user)] px-4 py-3 text-[15px] leading-relaxed text-[var(--sb-ink)] whitespace-pre-wrap break-words">
                            {msg.content}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--sb-ink-muted)] opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                            <span className="font-mono tabular-nums">{formatMessageTime(msg.createdAtMs)}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingMsgDraft(msg.content);
                              }}
                              disabled={isStreaming}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] disabled:opacity-40 transition-colors"
                              aria-label="Edit message"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(msg)}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
                              aria-label="Copy message"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="h-3 w-3 text-[var(--sb-teal)]" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                }

                return (
                  <article key={msg.id} className="flex items-start gap-3.5">
                    <BrandMark size={28} className="mt-0.5 rounded-lg" />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2 text-xs font-medium text-[var(--sb-ink-muted)]">
                        <span className="font-semibold text-[var(--sb-accent)]">STELLABYTE Y1</span>
                        {!msg.isStreaming && !msg.isError ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px] tabular-nums">
                              {formatMessageTime(msg.createdAtMs)}
                            </span>
                          </>
                        ) : null}
                      </div>

                      {msg.isError ? (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-800 dark:text-rose-200">
                          {msg.content}
                        </div>
                      ) : msg.content ? (
                        <>
                          <MarkdownMessage content={msg.content} isStreaming={msg.isStreaming} />
                          {!msg.isStreaming && msg.sources && msg.sources.length > 0 ? (
                            <div className="mt-3 pt-2.5 border-t border-[var(--sb-border)] flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-[var(--sb-ink-muted)]">
                              <span className="inline-flex items-center gap-1 font-medium text-[var(--sb-ink-secondary)]">
                                <Globe className="h-3.5 w-3.5 text-[var(--sb-teal)]" />
                                <span>Sources</span>
                              </span>
                              {msg.sources.slice(0, 5).map((src, i) => {
                                let host = src.source || src.title;
                                if (!src.source) {
                                  try {
                                    host = new URL(src.url).hostname.replace(/^www\./, '');
                                  } catch {
                                    // fallback to title
                                  }
                                }
                                return (
                                  <span key={`${src.url}-${i}`} className="inline-flex items-center gap-2.5">
                                    {i > 0 ? <span aria-hidden="true">·</span> : null}
                                    <a
                                      href={src.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={src.title}
                                      className="inline-flex items-center gap-1 underline decoration-[var(--sb-border-strong)] underline-offset-2 hover:text-[var(--sb-teal)] hover:decoration-[var(--sb-teal)] transition-colors"
                                    >
                                      <span>{host}</span>
                                      <ExternalLink className="h-3 w-3 opacity-65" />
                                    </a>
                                  </span>
                                );
                              })}
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <div className="flex items-center gap-2 py-1 text-sm text-[var(--sb-ink-muted)]">
                          <span className="streaming-cursor" aria-hidden="true" />
                          <span>{msg.statusText || 'Thinking...'}</span>
                        </div>
                      )}

                      {!msg.isStreaming ? (
                        <>
                          <div className="mt-2.5 flex flex-wrap items-center gap-1 text-xs text-[var(--sb-ink-muted)]">
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(msg)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-[var(--sb-teal)]" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                            {isSpeechSynthesisSupported() && !msg.isError ? (
                              <button
                                type="button"
                                onClick={() => handleToggleSpeak(msg)}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors ${
                                  speakingMsgId === msg.id
                                    ? 'bg-[var(--sb-teal-soft)] text-[var(--sb-teal)]'
                                    : 'hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)]'
                                }`}
                              >
                                {speakingMsgId === msg.id ? (
                                  <>
                                    <Square className="h-3 w-3 fill-current" />
                                    <span>Stop</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="h-3.5 w-3.5" />
                                    <span>Listen</span>
                                  </>
                                )}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => handleRegenerate(msg)}
                              disabled={isStreaming}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] disabled:opacity-40 transition-colors"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Regenerate</span>
                            </button>
                            {!msg.isError ? (
                              <span className="ml-2 font-mono text-[11px] tabular-nums opacity-75">
                                {countWords(msg.content).toLocaleString()} words
                              </span>
                            ) : null}
                          </div>

                          {/* Quick Refine & Smart Follow-up Suggestions on latest reply */}
                          {isLatestAssistant && !msg.isError && !isStreaming ? (
                            <div className="mt-3 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--sb-ink-muted)]">
                                <span className="mr-0.5 font-medium text-[var(--sb-ink-secondary)]">
                                  Refine:
                                </span>
                                {(
                                  [
                                    { label: 'Shorter', prompt: 'Make your previous response much shorter and punchier.' },
                                    { label: 'More detail', prompt: 'Expand your previous response with more depth and practical examples.' },
                                    { label: 'Explain simply', prompt: 'Rewrite your previous response in simpler, beginner-friendly language.' },
                                  ] as const
                                ).map((opt) => (
                                  <button
                                    key={opt.label}
                                    type="button"
                                    onClick={() => void sendPrompt(opt.prompt)}
                                    className="rounded-md px-2 py-1 font-medium text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-accent)] transition-colors"
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>

                              {msg.followUps && msg.followUps.length > 0 ? (
                                <div className="flex flex-col gap-1.5 pt-1">
                                  {msg.followUps.map((suggestion) => (
                                    <button
                                      key={suggestion}
                                      type="button"
                                      onClick={() => void sendPrompt(suggestion)}
                                      className="group flex w-fit max-w-full items-center gap-2 rounded-lg border border-[var(--sb-border)] bg-[var(--sb-surface)]/80 px-3 py-1.5 text-left text-xs text-[var(--sb-ink-secondary)] hover:border-[var(--sb-accent)]/60 hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
                                    >
                                      <span className="truncate">{suggestion}</span>
                                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--sb-accent)] opacity-70 group-hover:opacity-100 transition-opacity" />
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </article>
                );
              })}
              <div className="h-2" />
            </div>
          )}

          {/* Jump to bottom floating button */}
          {showScrollBottom ? (
            <button
              type="button"
              onClick={() => scrollToBottom('smooth')}
              className="fixed bottom-[128px] left-1/2 z-20 -translate-x-1/2 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] text-[var(--sb-ink)] shadow-[var(--sb-shadow)] hover:bg-[var(--sb-surface-hover)] hover:border-[var(--sb-accent)]/60 transition-colors"
              aria-label="Scroll to bottom"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Bottom Composer */}
        <ChatComposer
          value={composerValue}
          onChange={setComposerValue}
          attachments={attachments}
          onAddAttachments={(files) => setAttachments((prev) => [...prev, ...files].slice(0, 3))}
          onRemoveAttachment={(id) =>
            setAttachments((prev) => prev.filter((item) => item.id !== id))
          }
          onAttachmentError={(message) => setErrorBanner(message)}
          onSubmit={() => void sendPrompt(composerValue, { attachedFiles: attachments })}
          onStop={handleStop}
          isStreaming={isStreaming}
          webSearchEnabled={webSearchEnabled}
          onToggleWebSearch={() => setWebSearchEnabled((prev) => !prev)}
        />
      </div>

      {/* Quick Command Palette (Cmd/Ctrl + K) */}
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        conversations={conversations}
        activeConversationId={activeConversationId}
        webSearchEnabled={webSearchEnabled}
        theme={theme}
        onNewChat={handleNewChat}
        onSelectConversation={(id) => {
          setActiveConversationId(id);
          setErrorBanner(null);
          isNearBottomRef.current = true;
        }}
        onToggleWebSearch={() => setWebSearchEnabled((prev) => !prev)}
        onToggleTheme={handleToggleTheme}
        memoryCount={memories.length}
        onClearMemories={() => {
          const uid = user?.uid ?? 'guest';
          clearStoredMemories(uid);
          setMemories([]);
        }}
      />

      {/* Full-size Photo Lightbox */}
      {lightboxImage ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors"
            aria-label="Close image preview"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88dvh] max-w-[92vw] rounded-2xl border border-white/15 object-contain shadow-2xl"
          />
        </div>
      ) : null}

      {/* Isolated ORBITS Live Voice Companion */}
      <VoiceCompanion
        open={companionOpen}
        onClose={() => setCompanionOpen(false)}
        reminders={orbitReminders}
        onAddReminder={handleAddOrbitReminder}
        onDeleteReminder={handleDeleteOrbitReminder}
        onPreviewNotification={handlePreviewOrbitNotification}
      />

      {/* Global Fancy ORBITS Push Notification Banner */}
      <OrbitNotificationBanner
        alerts={activeOrbitAlerts}
        onDismiss={(id) => setActiveOrbitAlerts((prev) => prev.filter((a) => a.id !== id))}
        onSnooze={handleSnoozeOrbitAlert}
      />
    </div>
  );
}
