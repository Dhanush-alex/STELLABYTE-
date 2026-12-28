import {
  ArrowUp,
  FileText,
  Globe,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isImageFile, looksBinaryText, processImageFile } from '../lib/imageUtils.ts';
import { generateSafeId } from '../lib/validation.ts';
import { getSpeechRecognitionCtor, type SpeechRecognitionLike } from '../lib/speech.ts';
import type { AttachedFile } from '../types/chat.ts';

const MAX_ATTACHMENTS = 3;
const MAX_FILE_CHARS = 18000;
const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif';
const ACCEPTED_ALL_TYPES = `${ACCEPTED_IMAGE_TYPES},.jpg,.jpeg,.png,.webp,.gif,.txt,.md,.markdown,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.sql,.xml,.yaml,.yml,.log,.env.example`;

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
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const [isDragging, setIsDragging] = useState(false);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [listening, setListening] = useState(false);
  const speechSupported = Boolean(getSpeechRecognitionCtor());

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
    };
  }, []);

  const readFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      onAttachmentError?.(`You can attach up to ${MAX_ATTACHMENTS} photos or files per message.`);
      return;
    }

    const picked = files.slice(0, remainingSlots);
    const added: AttachedFile[] = [];
    setProcessingFiles(true);

    try {
      for (const file of picked) {
        if (isImageFile(file)) {
          try {
            const processed = await processImageFile(file);
            added.push(processed);
          } catch (err) {
            onAttachmentError?.(
              err instanceof Error
                ? err.message
                : `Could not attach "${file.name}". Please try a JPG, PNG, or WebP photo.`
            );
          }
          continue;
        }

        if (file.size > 2 * 1024 * 1024) {
          onAttachmentError?.(`"${file.name}" is larger than 2 MB.`);
          continue;
        }

        try {
          const text = await file.text();
          if (!text.trim()) continue;
          if (looksBinaryText(text)) {
            onAttachmentError?.(
              `"${file.name}" is a binary file that cannot be read as text. Please attach a photo (JPG, PNG, WebP, GIF) or a text/code file.`
            );
            continue;
          }
          const truncated =
            text.length > MAX_FILE_CHARS ? `${text.slice(0, MAX_FILE_CHARS)}\n[...truncated]` : text;
          added.push({
            kind: 'text',
            id: generateSafeId('att'),
            name: file.name,
            size: file.size,
            content: truncated,
          });
        } catch {
          onAttachmentError?.(`Could not read "${file.name}". Please attach a photo or a text/code file.`);
        }
      }
    } finally {
      setProcessingFiles(false);
    }

    if (added.length > 0) {
      onAddAttachments(added);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          const ext = item.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
          const named = file.name && file.name !== 'image.png'
            ? file
            : new File([file], `pasted-image-${Date.now()}.${ext}`, { type: item.type });
          pastedImages.push(named);
        }
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      void readFiles(pastedImages);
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

  const canSend =
    Boolean(value.trim() || attachments.length > 0) && !disabled && !processingFiles;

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
          ref={imageInputRef}
          type="file"
          multiple
          accept={ACCEPTED_IMAGE_TYPES}
          onChange={(e) => void readFiles(e.target.files)}
          className="hidden"
          aria-label="Upload photo or image"
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_ALL_TYPES}
          onChange={(e) => void readFiles(e.target.files)}
          className="hidden"
          aria-label="Attach photo, text, or code file"
        />

        {/* Attached Photos & Files Strip */}
        {attachments.length > 0 || processingFiles ? (
          <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
            {attachments.map((file) =>
              file.kind === 'image' ? (
                <div
                  key={file.id}
                  className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--sb-border-strong)] bg-[var(--sb-sidebar)]"
                >
                  <img
                    src={file.dataUrl}
                    alt={file.name}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(file.id)}
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black transition-colors"
                    aria-label={`Remove ${file.name}`}
                    title={`Remove ${file.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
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
              )
            )}
            {processingFiles ? (
              <div className="flex h-16 items-center gap-2 rounded-xl border border-dashed border-[var(--sb-border-strong)] bg-[var(--sb-sidebar)]/60 px-3 text-xs text-[var(--sb-ink-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--sb-accent)]" />
                <span>Preparing...</span>
              </div>
            ) : null}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={1}
          disabled={disabled}
          placeholder={
            isDragging
              ? 'Drop your photo, text, or code file here...'
              : listening
                ? 'Listening... speak your prompt'
                : attachments.some((a) => a.kind === 'image')
                  ? 'Ask something about this image...'
                  : 'Ask STELLABYTE Y1 anything...'
          }
          aria-label="Message STELLABYTE Y1"
          className="custom-scrollbar block max-h-[220px] min-h-[54px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-relaxed text-[var(--sb-ink)] placeholder:text-[var(--sb-ink-muted)] focus:outline-none disabled:opacity-60"
        />

        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
            {/* Upload Photo / Image Button */}
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              disabled={attachments.length >= MAX_ATTACHMENTS || disabled || processingFiles}
              title="Upload photo or image (or paste / drag & drop)"
              aria-label="Upload photo or image"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--sb-ink-secondary)] hover:bg-[var(--sb-surface-hover)] hover:text-[var(--sb-accent)] disabled:opacity-40 transition-colors"
            >
              <ImagePlus className="h-4 w-4" />
            </button>

            {/* Attach File Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={attachments.length >= MAX_ATTACHMENTS || disabled || processingFiles}
              title="Attach photo, text, markdown, CSV, JSON, or code file"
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
