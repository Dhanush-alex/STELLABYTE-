import {
  Check,
  LogIn,
  LogOut,
  Moon,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { BrandMark } from './BrandMark.tsx';
import type { Conversation, PromptPreset } from '../types/chat.ts';
import type { ThemeMode } from '../lib/validation.ts';

interface SidebarProps {
  open: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  presets: PromptPreset[];
  onApplyPresetToNewChat: (preset: PromptPreset) => void;
  onOpenPromptStudio: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  user: User | null;
  authReady: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  signingIn: boolean;
}

interface ConversationGroup {
  label: string;
  items: Conversation[];
}

function groupConversations(conversations: Conversation[]): ConversationGroup[] {
  const pinned: Conversation[] = [];
  const today: Conversation[] = [];
  const yesterday: Conversation[] = [];
  const week: Conversation[] = [];
  const older: Conversation[] = [];

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;

  const sorted = [...conversations].sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  for (const conv of sorted) {
    if (conv.pinned) {
      pinned.push(conv);
    } else if (conv.updatedAtMs >= startOfToday) {
      today.push(conv);
    } else if (conv.updatedAtMs >= startOfYesterday) {
      yesterday.push(conv);
    } else if (conv.updatedAtMs >= startOfWeek) {
      week.push(conv);
    } else {
      older.push(conv);
    }
  }

  return [
    { label: 'Pinned', items: pinned },
    { label: 'Today', items: today },
    { label: 'Yesterday', items: yesterday },
    { label: 'Previous 7 days', items: week },
    { label: 'Older', items: older },
  ].filter((group) => group.items.length > 0);
}

export function Sidebar({
  open,
  mobileOpen,
  onCloseMobile,
  onCollapseDesktop,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onTogglePin,
  onDeleteConversation,
  presets,
  onApplyPresetToNewChat,
  onOpenPromptStudio,
  theme,
  onToggleTheme,
  user,
  authReady,
  onSignIn,
  onSignOut,
  signingIn,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'chats' | 'prompts'>('chats');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q)
    );
  }, [conversations, searchQuery]);

  const groups = useMemo(() => groupConversations(filteredConversations), [filteredConversations]);

  const startRename = (conv: Conversation) => {
    setEditingId(conv.id);
    setEditTitle(conv.title);
  };

  const commitRename = (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      onRenameConversation(id, trimmed);
    }
    setEditingId(null);
  };

  const sidebarContent = (
    <div className="flex h-full w-[274px] flex-col bg-[var(--sb-sidebar)] border-r border-[var(--sb-border)]">
      {/* Brand header */}
      <div className="flex h-14 shrink-0 items-center justify-between px-3.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 min-w-0 rounded-lg p-1 hover:bg-[var(--sb-surface-hover)] transition-colors"
        >
          <BrandMark size={26} />
          <span className="font-display text-[15px] font-bold tracking-tight text-[var(--sb-ink)] whitespace-nowrap truncate">
            STELLABYTE Y1
          </span>
        </button>

        <button
          type="button"
          onClick={onCollapseDesktop}
          className="hidden lg:flex h-8 w-8 items-center justify-center rounded-lg text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
          aria-label="Close sidebar"
          title="Close sidebar"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="flex lg:hidden h-8 w-8 items-center justify-center rounded-lg text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)]"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary action in signature starlight brass */}
      <div className="px-3 pb-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--sb-accent)] px-3 py-2.5 text-sm font-semibold text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] transition-colors whitespace-nowrap"
        >
          <Plus className="h-4 w-4 stroke-[2.2]" />
          <span>New chat</span>
        </button>
      </div>

      {/* Segmented switch: History / Prompts */}
      <div className="px-3 pb-2.5">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--sb-surface)]/75 border border-[var(--sb-border)] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('chats')}
            className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'chats'
                ? 'bg-[var(--sb-surface-active)] text-[var(--sb-ink)]'
                : 'text-[var(--sb-ink-muted)] hover:text-[var(--sb-ink)]'
            }`}
          >
            History
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('prompts')}
            className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'prompts'
                ? 'bg-[var(--sb-surface-active)] text-[var(--sb-ink)]'
                : 'text-[var(--sb-ink-muted)] hover:text-[var(--sb-ink)]'
            }`}
          >
            Prompts
          </button>
        </div>
      </div>

      {activeTab === 'chats' ? (
        <>
          {/* Search filter */}
          <div className="px-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--sb-ink-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                className="w-full rounded-xl border border-[var(--sb-border)] bg-[var(--sb-surface)] py-1.5 pl-8 pr-7 text-xs text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:border-[var(--sb-accent)]/70 focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--sb-ink-muted)] hover:text-[var(--sb-ink)]"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          {/* Scrollable chat groups */}
          <nav className="custom-scrollbar flex-1 overflow-y-auto px-2 pb-4" aria-label="Chat history">
            {groups.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs leading-relaxed text-[var(--sb-ink-muted)]">
                {searchQuery
                  ? 'No matching chats found.'
                  : 'Your conversations will appear here once you send a message.'}
              </div>
            ) : (
              groups.map((group) => (
                <div key={group.label} className="mt-3 first:mt-1">
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--sb-ink-muted)]">
                    {group.label}
                  </div>
                  <ul className="space-y-0.5">
                    {group.items.map((conv) => {
                      const isActive = conv.id === activeConversationId;
                      const isEditing = editingId === conv.id;

                      return (
                        <li key={conv.id} className="group relative">
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                commitRename(conv.id);
                              }}
                              className="flex items-center gap-1 rounded-xl bg-[var(--sb-surface)] px-2 py-1 border border-[var(--sb-accent)]"
                            >
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                autoFocus
                                onBlur={() => commitRename(conv.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                                maxLength={120}
                                className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--sb-ink)] focus:outline-none"
                              />
                              <button
                                type="submit"
                                onMouseDown={(e) => e.preventDefault()}
                                className="p-0.5 text-[var(--sb-accent)]"
                                aria-label="Save title"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                            </form>
                          ) : (
                            <div
                              className={`flex items-center rounded-xl transition-colors ${
                                isActive
                                  ? 'bg-[var(--sb-surface-active)] text-[var(--sb-ink)] border border-[var(--sb-border-strong)]'
                                  : 'border border-transparent text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectConversation(conv.id);
                                  onCloseMobile();
                                }}
                                className="flex min-w-0 flex-1 items-center gap-1.5 px-2.5 py-2 text-left text-[13px] font-medium"
                              >
                                {conv.pinned ? (
                                  <Pin className="h-3 w-3 shrink-0 text-[var(--sb-accent)]" />
                                ) : null}
                                <span className="truncate">{conv.title}</span>
                              </button>

                              <div
                                className={`flex items-center gap-0.5 pr-1.5 ${
                                  isActive
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                                } transition-opacity`}
                              >
                                <button
                                  type="button"
                                  onClick={() => onTogglePin(conv.id)}
                                  className="rounded p-1 text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface)] hover:text-[var(--sb-ink)]"
                                  title={conv.pinned ? 'Unpin' : 'Pin'}
                                  aria-label={conv.pinned ? 'Unpin chat' : 'Pin chat'}
                                >
                                  {conv.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startRename(conv)}
                                  className="rounded p-1 text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface)] hover:text-[var(--sb-ink)]"
                                  title="Rename"
                                  aria-label="Rename chat"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteConversation(conv.id)}
                                  className="rounded p-1 text-[var(--sb-ink-muted)] hover:bg-red-500/15 hover:text-red-500 dark:hover:text-red-300"
                                  title="Delete"
                                  aria-label="Delete chat"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </nav>
        </>
      ) : (
        <div className="custom-scrollbar flex-1 overflow-y-auto px-3 pb-4">
          <div className="flex items-center justify-between py-2">
            <span className="text-[11px] font-medium text-[var(--sb-ink-muted)]">
              System prompt library
            </span>
            <button
              type="button"
              onClick={() => {
                onOpenPromptStudio();
                onCloseMobile();
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--sb-accent)] hover:underline whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>Manage</span>
            </button>
          </div>
          <ul className="space-y-1.5">
            {presets.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  onClick={() => {
                    onApplyPresetToNewChat(preset);
                    onCloseMobile();
                  }}
                  className="w-full rounded-xl border border-[var(--sb-border)] bg-[var(--sb-surface)] p-3 text-left hover:border-[var(--sb-accent)]/60 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-medium text-[var(--sb-ink)]">
                      {preset.name}
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--sb-ink-muted)]">
                      {preset.isBuiltIn ? 'Core' : 'Saved'}
                    </span>
                  </div>
                  {preset.description ? (
                    <p className="mt-1 line-clamp-2 text-xs text-[var(--sb-ink-muted)]">
                      {preset.description}
                    </p>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Footer: theme & account */}
      <div className="shrink-0 border-t border-[var(--sb-border)] p-3 space-y-2">
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
        >
          <span className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 text-[var(--sb-accent)]" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-[var(--sb-teal)]" />
            )}
            <span>{theme === 'dark' ? 'Sea-Glass mode' : 'Observatory mode'}</span>
          </span>
          <span className="text-[11px] text-[var(--sb-ink-muted)]">
            {theme === 'dark' ? 'Switch' : 'Switch'}
          </span>
        </button>

        {authReady ? (
          user ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--sb-surface)] border border-[var(--sb-border)] px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Account avatar'}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-[var(--sb-accent)]/40"
                  />
                ) : (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--sb-accent)] text-xs font-semibold text-[var(--sb-accent-ink)]">
                    {(user.displayName || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[var(--sb-ink)]">
                    {user.displayName || 'Signed in'}
                  </div>
                  <div className="truncate text-[11px] text-[var(--sb-ink-muted)]">
                    Synced to cloud
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="rounded-lg p-1.5 text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] px-3 py-2 text-xs font-medium text-[var(--sb-ink)] hover:bg-[var(--sb-surface-hover)] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>{signingIn ? 'Signing in...' : 'Sign in to sync history'}</span>
            </button>
          )
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      {open ? <aside className="hidden lg:flex h-full shrink-0">{sidebarContent}</aside> : null}

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#040B0E]/55 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full">{sidebarContent}</aside>
        </div>
      ) : null}
    </>
  );
}
