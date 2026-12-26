import {
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  Globe,
  Mic,
  MicOff,
  Paperclip,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { generateSafeId } from '../lib/validation.ts';
import { getSpeechRecognitionCtor, type SpeechRecognitionLike } from '../lib/speech.ts';
import type { AttachedFile, PromptPreset } from '../types/chat.ts';

const MAX_ATTACHMENTS = 3;
const MAX_FILE_CHARS = 18000;
const ACCEPTED_EXTENSIONS =
  '.txt,.md,.markdown,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.sql,.xml,.yaml,.yml,.log,.env.example';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  attachments: AttachedFile[];
  onAddAttachments: (files: AttachedFile[]) => void;
  onRemoveAttachment: (id: string) => void;
  onAttachmentError?: (message: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  activePromptLabel: string;
  presets: PromptPreset[];
  onSelectPreset: (preset: PromptPreset) => void;
  onOpenPromptStudio: () => void;
}

export function ChatComposer({
  value,
  onChange,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  onAttachmentError,
  onSubmit,
  onStop,
  isStreaming,
  disabled,
  webSearchEnabled,
  onToggleWebSearch,
  activePromptLabel,
  presets,
  onSelectPreset,
  onOpenPromptStudio,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const [promptMenuOpen, setPromptMenuOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [listening, setListening] = useState(false);
  const speechSupported = Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setPromptMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
    };
  }, []);

  const readFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      onAttachmentError?.(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
      return;
    }

    const picked = Array.from(fileList).slice(0, remainingSlots);
    const added: AttachedFile[] = [];

    for (const file of picked) {
      if (file.size > 2 * 1024 * 1024) {
        onAttachmentError?.(`"${file.name}" is larger than 2 MB.`);
        continue;
      }
      try {
        const text = await file.text();
        if (!text.trim()) continue;
        const truncated =
          text.length > MAX_FILE_CHARS ? `${text.slice(0, MAX_FILE_CHARS)}\n[...truncated]` : text;
        added.push({
          id: generateSafeId('att'),
          name: file.name,
          size: file.size,
          content: truncated,
        });
      } catch {
        onAttachmentError?.(`Could not read "${file.name}". Please attach a text or code file.`);
      }
    }

    if (added.length > 0) {
      onAddAttachments(added);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const toggleVoiceInput = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onAttachmentError?.('Voice input is not supported in this browser.');
      return;
    }

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (event) => {
        let spoken = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          if (item.isFinal && item[0]?.transcript) {
            spoken += `${item[0].transcript} `;
          }
        }
        const cleaned = spoken.trim();
        if (cleaned) {
          const current = valueRef.current;
          onChange(current ? `${current.trimEnd()} ${cleaned}` : cleaned);
        }
      };
      rec.onerror = () => {
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      onAttachmentError?.('Could not start microphone dictation.');
    }
  };

  const canSend = Boolean(value.trim() || attachments.length > 0) && !disabled;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isStreaming && canSend) {
        if (listening) {
          recognitionRef.current?.stop();
          setListening(false);
        }
        onSubmit();
      }
    }
  };

  return (
    <div className="mx-auto w-full max-w-[780px] px-4 pb-4 pt-2 sm:px-6">
      <div
        ref={menuContainerRef}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void readFiles(e.dataTransfer.files);
        }}
        className={`relative rounded-2xl border bg-[var(--sb-surface)]/95 backdrop-blur-md shadow-[var(--sb-shadow-composer)] transition-colors ${
          isDragging
            ? 'border-[var(--sb-teal)] ring-2 ring-[var(--sb-teal-soft)]'
            : 'border-[var(--sb-border-strong)] focus-within:border-[var(--sb-accent)]/80'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_EXTENSIONS}
          onChange={(e) => void readFiles(e.target.files)}
          className="hidden"
          aria-label="Attach text or code file"
        />

        {/* Attached Files Strip */}
        {attachments.length > 0 ? (
          <div className="flex flex-wrap gap-2 px-3.5 pt-3">
            {attachments.map((file) => (
              <div
                key={file.id}
                className="flex max-w-[220px] items-center gap-2 rounded-lg border border-[var(--sb-border)] bg-[var(--sb-sidebar)] px-2.5 py-1.5 text-xs text-[var(--sb-ink)]"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--sb-teal)]" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{file.name}</div>
                  <div className="font-mono text-[10px] text-[var(--sb-ink-muted)]">
                    {formatBytes(file.size)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(file.id)}
                  className="shrink-0 rounded p-0.5 text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)]"
                  aria-label={`Remove ${file.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          disabled={disabled}
          placeholder={
            isDragging
              ? 'Drop your text or code file here...'
              : listening
                ? 'Listening... speak your prompt'
                : 'Ask STELLABYTE Y1 anything...'
          }
          aria-label="Message STELLABYTE Y1"
          className="custom-scrollbar block max-h-[220px] min-h-[54px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-relaxed text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:outline-none disabled:opacity-60"
        />

        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
            {/* Attach File Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={attachments.length >= MAX_ATTACHMENTS || disabled}
              title="Attach text, markdown, CSV, JSON, or code file"
              aria-label="Attach file"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] disabled:opacity-40 transition-colors"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            {/* Real-time Web Search Toggle */}
            <button
              type="button"
              onClick={onToggleWebSearch}
              aria-pressed={webSearchEnabled}
              title={webSearchEnabled ? 'Real-time web search is on' : 'Real-time web search is off'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                webSearchEnabled
                  ? 'bg-[var(--sb-teal-soft)] text-[var(--sb-teal)]'
                  : 'text-[var(--sb-ink-muted)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)]'
              }`}
            >
              <Globe className="h-3.5 w-3.5 shrink-0" />
              <span>Web</span>
            </button>

            {/* System Prompt Quick Picker */}
            <div className="relative min-w-0">
              <button
                type="button"
                onClick={() => setPromptMenuOpen((v) => !v)}
                className="inline-flex max-w-[165px] sm:max-w-[190px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)] transition-colors whitespace-nowrap"
                title="Switch system prompt"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--sb-accent)]" />
                <span className="truncate">{activePromptLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
              </button>

              {promptMenuOpen ? (
                <div className="absolute bottom-full left-0 z-30 mb-2 w-64 overflow-hidden rounded-xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)] shadow-[var(--sb-shadow)]">
                  <div className="max-h-64 overflow-y-auto p-1.5 custom-scrollbar">
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          onSelectPreset(preset);
                          setPromptMenuOpen(false);
                        }}
                        className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-[var(--sb-surface-hover)] transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-[var(--sb-ink)]">
                            {preset.name}
                          </span>
                          {preset.name === activePromptLabel ? (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--sb-accent)]" />
                          ) : null}
                        </div>
                        {preset.description ? (
                          <span className="mt-0.5 line-clamp-1 text-[11px] text-[var(--sb-ink-muted)]">
                            {preset.description}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                  <div className="border-t border-[var(--sb-border)] p-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPromptMenuOpen(false);
                        onOpenPromptStudio();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--sb-accent)] hover:bg-[var(--sb-accent-soft)] transition-colors"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span>Edit custom prompt</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {speechSupported && !isStreaming ? (
              <button
                type="button"
                onClick={toggleVoiceInput}
                aria-pressed={listening}
                aria-label={listening ? 'Stop voice dictation' : 'Voice dictation'}
                title={listening ? 'Stop voice dictation' : 'Speak your prompt'}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                  listening
                    ? 'bg-[var(--sb-teal)] text-[#09181d]'
                    : 'text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-ink)]'
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            ) : null}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--sb-accent)] text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] transition-colors"
                aria-label="Stop generating"
                title="Stop generating"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (listening) {
                    recognitionRef.current?.stop();
                    setListening(false);
                  }
                  onSubmit();
                }}
                disabled={!canSend}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--sb-accent)] text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] disabled:bg-[var(--sb-border)] disabled:text-[var(--sb-ink-muted)] transition-all"
                aria-label="Send message"
                title="Send message"
              >
                <ArrowUp className="h-4 w-4 stroke-[2.2]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
