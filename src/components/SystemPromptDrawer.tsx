import { BookmarkPlus, Check, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { DEFAULT_SYSTEM_PROMPT } from '../lib/presets.ts';
import { VALIDATION_LIMITS } from '../lib/validation.ts';
import type { PromptPreset } from '../types/chat.ts';

interface SystemPromptDrawerProps {
  open: boolean;
  onClose: () => void;
  systemPrompt: string;
  onChangeSystemPrompt: (value: string) => void;
  savedPresets: PromptPreset[];
  defaultSystemPrompt: string;
  onSetDefaultPrompt: (content: string, presetId?: string) => void;
  onCreatePreset: (input: { name: string; description: string; content: string }) => Promise<void>;
  onUpdatePreset: (id: string, input: { name: string; description: string; content: string }) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  isSignedIn: boolean;
}

export function SystemPromptDrawer({
  open,
  onClose,
  systemPrompt,
  onChangeSystemPrompt,
  savedPresets,
  defaultSystemPrompt,
  onSetDefaultPrompt,
  onCreatePreset,
  onUpdatePreset,
  onDeletePreset,
  isSignedIn,
}: SystemPromptDrawerProps) {
  const [savingOpen, setSavingOpen] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetDescription, setPresetDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!open) return null;

  const isCurrentDefault = systemPrompt.trim() === defaultSystemPrompt.trim();

  const flashFeedback = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2200);
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = systemPrompt.trim();
    if (!content || !presetName.trim()) return;
    setBusy(true);
    try {
      if (editingPresetId) {
        await onUpdatePreset(editingPresetId, {
          name: presetName.trim(),
          description: presetDescription.trim(),
          content,
        });
        flashFeedback('Prompt updated');
      } else {
        await onCreatePreset({
          name: presetName.trim(),
          description: presetDescription.trim(),
          content,
        });
        flashFeedback('Prompt saved');
      }
      setSavingOpen(false);
      setEditingPresetId(null);
      setPresetName('');
      setPresetDescription('');
    } finally {
      setBusy(false);
    }
  };

  const openEditPreset = (preset: PromptPreset) => {
    onChangeSystemPrompt(preset.content);
    setEditingPresetId(preset.id);
    setPresetName(preset.name);
    setPresetDescription(preset.description);
    setSavingOpen(true);
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end lg:static lg:inset-auto lg:z-auto lg:shrink-0">
      <div
        className="fixed inset-0 bg-[#040B0E]/50 backdrop-blur-[2px] lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 flex h-full w-full max-w-[368px] lg:w-[360px] flex-col border-l border-[var(--sb-border)] bg-[var(--sb-sidebar)]">
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--sb-border)] px-5">
          <h2 className="font-display text-[15px] font-semibold text-[var(--sb-ink)]">
            System prompt
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors"
            aria-label="Close system prompt panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="custom-scrollbar flex-1 overflow-y-auto px-5 py-4 space-y-6">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label
                htmlFor="stellabye-system-prompt"
                className="text-xs font-medium text-[var(--sb-ink-secondary)]"
              >
                STELLABYTE Y1 instructions
              </label>
              <span className="font-mono text-[11px] tabular-nums text-[var(--sb-ink-muted)]">
                {systemPrompt.length.toLocaleString()} / {VALIDATION_LIMITS.SYSTEM_PROMPT_MAX.toLocaleString()}
              </span>
            </div>

            <textarea
              id="stellabye-system-prompt"
              value={systemPrompt}
              onChange={(e) =>
                onChangeSystemPrompt(e.target.value.slice(0, VALIDATION_LIMITS.SYSTEM_PROMPT_MAX))
              }
              rows={8}
              placeholder="Write custom instructions for how STELLABYTE Y1 should respond in this chat..."
              className="w-full resize-y rounded-xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:border-[var(--sb-accent)] focus:outline-none"
            />

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingPresetId(null);
                  setPresetName('');
                  setPresetDescription('');
                  setSavingOpen((prev) => !prev);
                }}
                disabled={!systemPrompt.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] px-3 py-1.5 text-xs font-medium text-[var(--sb-ink)] hover:bg-[var(--sb-surface-hover)] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-[var(--sb-accent)]" />
                <span>Save prompt</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSetDefaultPrompt(systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT);
                  flashFeedback('Default updated');
                }}
                disabled={isCurrentDefault}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] px-3 py-1.5 text-xs font-medium text-[var(--sb-ink)] hover:bg-[var(--sb-surface-hover)] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isCurrentDefault ? <Check className="h-3.5 w-3.5 text-[var(--sb-teal)]" /> : null}
                <span>{isCurrentDefault ? 'Default' : 'Set as default'}</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeSystemPrompt(DEFAULT_SYSTEM_PROMPT)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--sb-ink-muted)] hover:text-[var(--sb-ink)] transition-colors whitespace-nowrap"
                title="Reset to default STELLABYTE Y1 prompt"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            </div>

            {feedback ? (
              <p className="mt-2 text-xs font-medium text-[var(--sb-teal)]">
                {feedback}
              </p>
            ) : null}

            {!isSignedIn ? (
              <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--sb-ink-muted)]">
                Changes apply immediately in this session.
              </p>
            ) : null}
          </div>

          {savingOpen ? (
            <form
              onSubmit={handleSavePreset}
              className="rounded-xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--sb-ink)]">
                  {editingPresetId ? 'Edit saved prompt' : 'Save custom prompt'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSavingOpen(false);
                    setEditingPresetId(null);
                  }}
                  className="text-[var(--sb-ink-muted)] hover:text-[var(--sb-ink)]"
                  aria-label="Cancel prompt save"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                maxLength={VALIDATION_LIMITS.PROMPT_NAME_MAX}
                placeholder="Prompt name"
                required
                className="w-full rounded-lg border border-[var(--sb-border)] bg-[var(--sb-canvas)] px-3 py-1.5 text-xs text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:border-[var(--sb-accent)] focus:outline-none"
              />
              <input
                type="text"
                value={presetDescription}
                onChange={(e) => setPresetDescription(e.target.value)}
                maxLength={VALIDATION_LIMITS.PROMPT_DESCRIPTION_MAX}
                placeholder="Short description (optional)"
                className="w-full rounded-lg border border-[var(--sb-border)] bg-[var(--sb-canvas)] px-3 py-1.5 text-xs text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:border-[var(--sb-accent)] focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSavingOpen(false);
                    setEditingPresetId(null);
                  }}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--sb-ink-muted)] hover:text-[var(--sb-ink)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !presetName.trim()}
                  className="rounded-lg bg-[var(--sb-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50"
                >
                  {busy ? 'Saving...' : editingPresetId ? 'Update' : 'Save'}
                </button>
              </div>
            </form>
          ) : null}

          <div>
            <h3 className="mb-2 text-xs font-medium text-[var(--sb-ink-muted)]">
              Your saved prompts
              <span className="ml-1.5 font-mono tabular-nums">({savedPresets.length})</span>
            </h3>
            {savedPresets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--sb-border-strong)] px-3.5 py-4 text-xs text-[var(--sb-ink-muted)]">
                No saved prompts yet. Write your own instruction above and save it for one-click reuse.
              </p>
            ) : (
              <ul className="space-y-2">
                {savedPresets.map((preset) => {
                  const active = systemPrompt.trim() === preset.content.trim();
                  return (
                    <li
                      key={preset.id}
                      className={`rounded-xl border p-3 transition-colors ${
                        active
                          ? 'border-[var(--sb-accent)] bg-[var(--sb-accent-soft)]'
                          : 'border-[var(--sb-border)] bg-[var(--sb-surface)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onChangeSystemPrompt(preset.content);
                            flashFeedback(`Applied "${preset.name}"`);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-[13px] font-medium text-[var(--sb-ink)]">
                            {preset.name}
                          </div>
                          {preset.description ? (
                            <div className="mt-0.5 line-clamp-2 text-xs text-[var(--sb-ink-muted)]">
                              {preset.description}
                            </div>
                          ) : null}
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => openEditPreset(preset)}
                            className="rounded p-1 text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)]"
                            aria-label={`Edit ${preset.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeletePreset(preset.id)}
                            className="rounded p-1 text-[var(--sb-ink-muted)] hover:bg-red-500/15 hover:text-red-500 dark:hover:text-red-300"
                            aria-label={`Delete ${preset.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
