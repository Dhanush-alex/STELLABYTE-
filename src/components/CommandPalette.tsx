import {
  Download,
  Globe,
  MessageSquare,
  Moon,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Conversation } from '../types/chat.ts';
import type { ThemeMode } from '../lib/validation.ts';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  hasActiveMessages: boolean;
  webSearchEnabled: boolean;
  theme: ThemeMode;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onToggleWebSearch: () => void;
  onToggleTheme: () => void;
  onOpenPromptStudio: () => void;
  onExportMarkdown: () => void;
}

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  group: 'Actions' | 'Conversations';
  icon: React.ReactNode;
  onRun: () => void;
}

export function CommandPalette({
  open,
  onClose,
  conversations,
  activeConversationId,
  hasActiveMessages,
  webSearchEnabled,
  theme,
  onNewChat,
  onSelectConversation,
  onToggleWebSearch,
  onToggleTheme,
  onOpenPromptStudio,
  onExportMarkdown,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: 'new-chat',
        label: 'New chat',
        hint: 'Start fresh',
        group: 'Actions',
        icon: <Plus className="h-4 w-4 text-[var(--sb-accent)]" />,
        onRun: () => {
          onNewChat();
          onClose();
        },
      },
      {
        id: 'toggle-web',
        label: webSearchEnabled ? 'Turn off real-time Web search' : 'Turn on real-time Web search',
        hint: webSearchEnabled ? 'On' : 'Off',
        group: 'Actions',
        icon: <Globe className="h-4 w-4 text-[var(--sb-teal)]" />,
        onRun: () => {
          onToggleWebSearch();
          onClose();
        },
      },
      {
        id: 'open-prompt',
        label: 'Edit system prompt',
        hint: 'Customize behavior',
        group: 'Actions',
        icon: <SlidersHorizontal className="h-4 w-4 text-[var(--sb-accent)]" />,
        onRun: () => {
          onOpenPromptStudio();
          onClose();
        },
      },
      {
        id: 'toggle-theme',
        label: theme === 'dark' ? 'Switch to Sea-Glass Daylight' : 'Switch to Deep Observatory',
        hint: theme === 'dark' ? 'Light mode' : 'Dark mode',
        group: 'Actions',
        icon:
          theme === 'dark' ? (
            <Sun className="h-4 w-4 text-[var(--sb-accent)]" />
          ) : (
            <Moon className="h-4 w-4 text-[var(--sb-teal)]" />
          ),
        onRun: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    if (hasActiveMessages) {
      actions.push({
        id: 'export-md',
        label: 'Export current chat as Markdown',
        hint: '.md',
        group: 'Actions',
        icon: <Download className="h-4 w-4 text-[var(--sb-ink-secondary)]" />,
        onRun: () => {
          onExportMarkdown();
          onClose();
        },
      });
    }

    const convItems: PaletteItem[] = conversations
      .slice(0, 30)
      .map((conv) => ({
        id: `conv-${conv.id}`,
        label: conv.title,
        hint: conv.id === activeConversationId ? 'Current' : conv.lastMessagePreview || undefined,
        group: 'Conversations',
        icon: (
          <MessageSquare
            className={`h-4 w-4 ${
              conv.id === activeConversationId
                ? 'text-[var(--sb-accent)]'
                : 'text-[var(--sb-ink-muted)]'
            }`}
          />
        ),
        onRun: () => {
          onSelectConversation(conv.id);
          onClose();
        },
      }));

    const q = query.trim().toLowerCase();
    const combined = [...actions, ...convItems];
    if (!q) return combined;
    return combined.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.hint ? item.hint.toLowerCase().includes(q) : false)
    );
  }, [
    conversations,
    activeConversationId,
    hasActiveMessages,
    webSearchEnabled,
    theme,
    query,
    onNewChat,
    onSelectConversation,
    onToggleWebSearch,
    onToggleTheme,
    onOpenPromptStudio,
    onExportMarkdown,
    onClose,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const actionItems = items.filter((i) => i.group === 'Actions');
  const convItems = items.filter((i) => i.group === 'Conversations');

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[selectedIndex]) {
      e.preventDefault();
      items[selectedIndex].onRun();
    }
  };

  let runningIndex = 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#061015]/60 backdrop-blur-sm px-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Quick command palette"
    >
      <div
        onKeyDown={handleKeyDown}
        className="w-full max-w-[540px] overflow-hidden rounded-2xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] shadow-[var(--sb-shadow)]"
      >
        <div className="flex items-center gap-3 border-b border-[var(--sb-border)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--sb-ink-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a chat or run a command..."
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
            aria-label="Close command palette"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="custom-scrollbar max-h-[55vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-[var(--sb-ink-muted)]">
              No matching chats or commands.
            </p>
          ) : (
            <>
              {actionItems.length > 0 ? (
                <div className="mb-2">
                  <div className="px-2.5 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wider text-[var(--sb-ink-muted)]">
                    Actions
                  </div>
                  {actionItems.map((item) => {
                    const idx = runningIndex++;
                    const active = idx === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={item.onRun}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${
                          active
                            ? 'bg-[var(--sb-surface-hover)] text-[var(--sb-ink)]'
                            : 'text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0">{item.icon}</span>
                          <span className="truncate font-medium">{item.label}</span>
                        </span>
                        {item.hint ? (
                          <span className="shrink-0 text-[11px] text-[var(--sb-ink-muted)]">
                            {item.hint}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {convItems.length > 0 ? (
                <div>
                  <div className="px-2.5 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wider text-[var(--sb-ink-muted)]">
                    Conversations
                  </div>
                  {convItems.map((item) => {
                    const idx = runningIndex++;
                    const active = idx === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={item.onRun}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                          active
                            ? 'bg-[var(--sb-surface-hover)] text-[var(--sb-ink)]'
                            : 'text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0">{item.icon}</span>
                          <span className="truncate font-medium">{item.label}</span>
                        </span>
                        {item.hint ? (
                          <span className="max-w-[160px] shrink-0 truncate text-[11px] text-[var(--sb-ink-muted)]">
                            {item.hint}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
