import './companion.css';
import {
  Keyboard,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSpeechRecognitionCtor,
  isSpeechSynthesisSupported,
  type SpeechRecognitionLike,
} from '../../lib/speech.ts';
import { DotCharacter } from './DotCharacter.tsx';
import {
  COMPANION_LOCALE_OPTIONS,
  COMPANION_VOICE_OPTIONS,
  EMOTION_LABELS,
  type CompanionEmotion,
  type CompanionLocale,
  type CompanionMessage,
  type CompanionVoiceId,
} from './companionTypes.ts';

interface VoiceCompanionProps {
  open: boolean;
  onClose: () => void;
}

type SessionState = 'idle' | 'listening' | 'thinking' | 'speaking';

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

export function VoiceCompanion({ open, onClose }: VoiceCompanionProps) {
  const [voiceId, setVoiceId] = useState<CompanionVoiceId>('Zephyr');
  const [locale, setLocale] = useState<CompanionLocale>('en-US');
  const [sessionState, setSessionState] = useState<SessionState>('idle');
  const [replyEmotion, setReplyEmotion] = useState<CompanionEmotion>('idle');
  const [audioLevel, setAudioLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [messages, setMessages] = useState<CompanionMessage[]>([]);
  const [showTextInput, setShowTextInput] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [characterSize, setCharacterSize] = useState(320);

  // Refs to avoid stale closures inside audio / recognition callbacks
  const voiceRef = useRef(voiceId);
  const localeRef = useRef(locale);
  const mutedRef = useRef(isMuted);
  const liveModeRef = useRef(liveMode);
  const sessionStateRef = useRef(sessionState);
  const messagesRef = useRef<CompanionMessage[]>(messages);
  const openRef = useRef(open);

  voiceRef.current = voiceId;
  localeRef.current = locale;
  mutedRef.current = isMuted;
  liveModeRef.current = liveMode;
  sessionStateRef.current = sessionState;
  messagesRef.current = messages;
  openRef.current = open;

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micRafRef = useRef<number | null>(null);

  const outputAudioRef = useRef<HTMLAudioElement | null>(null);
  const outputUrlRef = useRef<string | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputRafRef = useRef<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const transcriptTimerRef = useRef<number | null>(null);
  const pendingUtteranceRef = useRef('');
  const emotionResetTimerRef = useRef<number | null>(null);

  const speechRecSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const activeVoice = useMemo(
    () => COMPANION_VOICE_OPTIONS.find((v) => v.id === voiceId) ?? COMPANION_VOICE_OPTIONS[0],
    [voiceId]
  );

  const lastAssistantMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i];
    }
    return null;
  }, [messages]);

  const displayedEmotion: CompanionEmotion = useMemo(() => {
    if (sessionState === 'speaking') return 'speaking';
    if (sessionState === 'thinking') return 'thinking';
    if (sessionState === 'listening') return 'listening';
    return replyEmotion;
  }, [sessionState, replyEmotion]);

  // Responsive canvas sizing
  useEffect(() => {
    const updateSize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw < 420 || vh < 640) {
        setCharacterSize(240);
      } else if (vw < 768) {
        setCharacterSize(288);
      } else {
        setCharacterSize(336);
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const stopOutputPlayback = useCallback(() => {
    if (outputRafRef.current !== null) {
      window.cancelAnimationFrame(outputRafRef.current);
      outputRafRef.current = null;
    }
    if (outputAudioRef.current) {
      try {
        outputAudioRef.current.pause();
        outputAudioRef.current.currentTime = 0;
      } catch {
        // ignore audio reset issues
      }
    }
    if (outputUrlRef.current) {
      URL.revokeObjectURL(outputUrlRef.current);
      outputUrlRef.current = null;
    }
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    setAudioLevel(0);
  }, []);

  const stopMicMeter = useCallback(() => {
    if (micRafRef.current !== null) {
      window.cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micAudioCtxRef.current) {
      void micAudioCtxRef.current.close().catch(() => undefined);
      micAudioCtxRef.current = null;
    }
    micAnalyserRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopRecognition = useCallback(() => {
    if (transcriptTimerRef.current !== null) {
      window.clearTimeout(transcriptTimerRef.current);
      transcriptTimerRef.current = null;
    }
    pendingUtteranceRef.current = '';
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore abort failure
      }
    }
    setInterimTranscript('');
  }, []);

  const teardownAll = useCallback(() => {
    liveModeRef.current = false;
    setLiveMode(false);
    abortRef.current?.abort();
    abortRef.current = null;
    if (emotionResetTimerRef.current !== null) {
      window.clearTimeout(emotionResetTimerRef.current);
      emotionResetTimerRef.current = null;
    }
    stopRecognition();
    stopMicMeter();
    stopOutputPlayback();
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => undefined);
      outputAudioCtxRef.current = null;
    }
    outputAnalyserRef.current = null;
    outputAudioRef.current = null;
    setSessionState('idle');
    setReplyEmotion('idle');
    setAudioLevel(0);
  }, [stopMicMeter, stopOutputPlayback, stopRecognition]);

  // Clean up on close or unmount
  useEffect(() => {
    if (!open) {
      teardownAll();
    }
    return () => {
      teardownAll();
    };
  }, [open, teardownAll]);

  const startMicMeterLoop = useCallback(() => {
    const analyser = micAnalyserRef.current;
    if (!analyser) return;
    const data = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      if (!micAnalyserRef.current) return;
      if (sessionStateRef.current === 'listening') {
        micAnalyserRef.current.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const level = Math.min(1, Math.max(0, (rms - 0.015) * 4.5));
        setAudioLevel(level);
      }
      micRafRef.current = window.requestAnimationFrame(tick);
    };

    if (micRafRef.current !== null) {
      window.cancelAnimationFrame(micRafRef.current);
    }
    micRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const ensureMicPermissionAndMeter = useCallback(async (): Promise<boolean> => {
    if (micStreamRef.current && micAnalyserRef.current) {
      startMicMeterLoop();
      return true;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorText('Microphone access is not available in this browser. You can still type below!');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!openRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      micStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      micAudioCtxRef.current = ctx;
      micAnalyserRef.current = analyser;
      startMicMeterLoop();
      return true;
    } catch (err) {
      const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorText(
          'Microphone permission was blocked. Allow microphone access in your browser settings, or use the text chat button below.'
        );
      } else if (name === 'NotFoundError') {
        setErrorText('No microphone was found on this device. You can still chat using text!');
      } else {
        setErrorText('Could not access your microphone. Please check permissions and try again.');
      }
      return false;
    }
  }, [startMicMeterLoop]);

  const finishSpeakingAndResume = useCallback(
    (finalEmotion: CompanionEmotion, restartListening: () => void) => {
      if (!openRef.current) return;
      setAudioLevel(0);
      setReplyEmotion(finalEmotion);
      if (emotionResetTimerRef.current !== null) {
        window.clearTimeout(emotionResetTimerRef.current);
      }
      emotionResetTimerRef.current = window.setTimeout(() => {
        if (sessionStateRef.current === 'idle') {
          setReplyEmotion('idle');
        }
      }, 6500);

      if (liveModeRef.current) {
        setSessionState('listening');
        window.setTimeout(() => {
          if (openRef.current && liveModeRef.current && sessionStateRef.current !== 'thinking' && sessionStateRef.current !== 'speaking') {
            restartListening();
          }
        }, 180);
      } else {
        setSessionState('idle');
      }
    },
    []
  );

  // Forward ref so speakReply & startListening can cleanly hand off without circular deps
  const startListeningRef = useRef<() => void>(() => undefined);

  const speakWithBrowserFallback = useCallback(
    (text: string, emotion: CompanionEmotion, signal: AbortSignal) => {
      if (!isSpeechSynthesisSupported() || mutedRef.current || signal.aborted) {
        finishSpeakingAndResume(emotion, () => startListeningRef.current());
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = localeRef.current;
      utterance.rate = emotion === 'excited' ? 1.12 : emotion === 'sad' ? 0.94 : 1.03;
      utterance.pitch =
        voiceRef.current === 'Puck'
          ? 1.16
          : voiceRef.current === 'Kore'
            ? 1.08
            : voiceRef.current === 'Fenrir'
              ? 0.9
              : 1.12;

      setSessionState('speaking');
      let fakePhase = 0;
      const tick = () => {
        if (sessionStateRef.current !== 'speaking' || signal.aborted) return;
        fakePhase += 0.24;
        setAudioLevel(0.28 + Math.abs(Math.sin(fakePhase)) * 0.52);
        outputRafRef.current = window.requestAnimationFrame(tick);
      };
      outputRafRef.current = window.requestAnimationFrame(tick);

      utterance.onend = () => {
        if (outputRafRef.current !== null) {
          window.cancelAnimationFrame(outputRafRef.current);
          outputRafRef.current = null;
        }
        finishSpeakingAndResume(emotion, () => startListeningRef.current());
      };
      utterance.onerror = () => {
        if (outputRafRef.current !== null) {
          window.cancelAnimationFrame(outputRafRef.current);
          outputRafRef.current = null;
        }
        finishSpeakingAndResume(emotion, () => startListeningRef.current());
      };
      window.speechSynthesis.speak(utterance);
    },
    [finishSpeakingAndResume]
  );

  const speakReply = useCallback(
    async (text: string, emotion: CompanionEmotion, signal: AbortSignal) => {
      if (mutedRef.current) {
        finishSpeakingAndResume(emotion, () => startListeningRef.current());
        return;
      }

      try {
        const res = await fetch('/api/companion/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: text.slice(0, 680),
            voice: voiceRef.current,
            locale: localeRef.current,
            emotion: emotion === 'listening' ? 'idle' : emotion,
          }),
          signal,
        });

        if (signal.aborted) return;
        if (!res.ok) {
          speakWithBrowserFallback(text, emotion, signal);
          return;
        }

        const data = (await res.json()) as { audio?: string; mimeType?: string };
        if (signal.aborted || !data.audio) {
          if (!signal.aborted) {
            speakWithBrowserFallback(text, emotion, signal);
          }
          return;
        }

        stopOutputPlayback();
        const url = base64ToBlobUrl(data.audio, data.mimeType || 'audio/wav');
        outputUrlRef.current = url;

        let audioEl = outputAudioRef.current;
        if (!audioEl) {
          audioEl = new Audio();
          audioEl.crossOrigin = 'anonymous';
          outputAudioRef.current = audioEl;
        }
        audioEl.src = url;

        // Wire Web Audio analyser once per <audio> element for true lip-sync amplitude
        try {
          if (!outputAudioCtxRef.current) {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = new AudioCtx();
            const srcNode = ctx.createMediaElementSource(audioEl);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            srcNode.connect(analyser);
            analyser.connect(ctx.destination);
            outputAudioCtxRef.current = ctx;
            outputAnalyserRef.current = analyser;
          }
          if (outputAudioCtxRef.current.state === 'suspended') {
            await outputAudioCtxRef.current.resume().catch(() => undefined);
          }
        } catch {
          // If Web Audio graph fails, still play the audio normally
        }

        setSessionState('speaking');
        const dataBuf = outputAnalyserRef.current
          ? new Uint8Array(outputAnalyserRef.current.frequencyBinCount)
          : null;
        let fallbackPhase = 0;

        const tick = () => {
          if (sessionStateRef.current !== 'speaking' || signal.aborted) return;
          if (outputAnalyserRef.current && dataBuf) {
            outputAnalyserRef.current.getByteTimeDomainData(dataBuf);
            let sum = 0;
            for (let i = 0; i < dataBuf.length; i++) {
              const v = (dataBuf[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataBuf.length);
            setAudioLevel(Math.min(1, Math.max(0.08, rms * 4.2)));
          } else {
            fallbackPhase += 0.25;
            setAudioLevel(0.25 + Math.abs(Math.sin(fallbackPhase)) * 0.5);
          }
          outputRafRef.current = window.requestAnimationFrame(tick);
        };
        outputRafRef.current = window.requestAnimationFrame(tick);

        audioEl.onended = () => {
          stopOutputPlayback();
          finishSpeakingAndResume(emotion, () => startListeningRef.current());
        };
        audioEl.onerror = () => {
          stopOutputPlayback();
          speakWithBrowserFallback(text, emotion, signal);
        };

        await audioEl.play();
      } catch (err) {
        if (signal.aborted) return;
        console.warn('Voice synthesis fallback triggered:', err);
        speakWithBrowserFallback(text, emotion, signal);
      }
    },
    [finishSpeakingAndResume, speakWithBrowserFallback, stopOutputPlayback]
  );

  const sendUtterance = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      setErrorText(null);
      setInterimTranscript('');
      abortRef.current?.abort();
      stopOutputPlayback();

      const controller = new AbortController();
      abortRef.current = controller;

      const userEntry: CompanionMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: Date.now(),
      };
      const history = [...messagesRef.current, userEntry].slice(-20);
      setMessages(history);
      setSessionState('thinking');
      setReplyEmotion('thinking');

      try {
        const res = await fetch('/api/companion/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: history.map((m) => ({ role: m.role, content: m.content })),
            voice: voiceRef.current,
            locale: localeRef.current,
          }),
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error('Could not reach your voice friend right now. Please try again.');
        }

        const data = (await res.json()) as {
          reply?: string;
          emotion?: CompanionEmotion;
        };
        if (controller.signal.aborted) return;

        const replyText =
          data.reply?.trim() || "I'm right here with you! Tell me a bit more.";
        const emotion: CompanionEmotion = data.emotion ?? 'happy';

        const botEntry: CompanionMessage = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: replyText,
          emotion,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, botEntry].slice(-24));
        setReplyEmotion(emotion);

        await speakReply(replyText, emotion, controller.signal);
      } catch (err) {
        if (controller.signal.aborted) return;
        setErrorText(
          err instanceof Error
            ? err.message
            : 'Connection interrupted. Please try speaking or typing again.'
        );
        setSessionState(liveModeRef.current ? 'listening' : 'idle');
        setReplyEmotion('confused');
        if (liveModeRef.current) {
          window.setTimeout(() => startListeningRef.current(), 300);
        }
      }
    },
    [speakReply, stopOutputPlayback]
  );

  const handleInterrupt = useCallback(() => {
    abortRef.current?.abort();
    stopOutputPlayback();
    if (liveModeRef.current) {
      setSessionState('listening');
      setReplyEmotion('listening');
      startListeningRef.current();
    } else {
      setSessionState('idle');
      setReplyEmotion('idle');
    }
  }, [stopOutputPlayback]);

  const startRecognitionLoop = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorText(
        'Live speech recognition is not supported in this browser (try Chrome, Edge, or Safari). You can still type below!'
      );
      setLiveMode(false);
      liveModeRef.current = false;
      setSessionState('idle');
      return;
    }

    stopRecognition();

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = localeRef.current;

      rec.onresult = (event) => {
        let interim = '';
        let finalChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          const txt = item[0]?.transcript ?? '';
          if (item.isFinal) {
            finalChunk += `${txt} `;
          } else {
            interim += txt;
          }
        }

        // Barge-in: if user starts talking while companion is speaking, stop AI immediately!
        if ((interim.trim() || finalChunk.trim()) && sessionStateRef.current === 'speaking') {
          abortRef.current?.abort();
          stopOutputPlayback();
          setSessionState('listening');
        }

        if (interim.trim()) {
          setInterimTranscript(interim.trim());
        }

        if (finalChunk.trim()) {
          pendingUtteranceRef.current = `${pendingUtteranceRef.current} ${finalChunk}`.trim();
          setInterimTranscript(pendingUtteranceRef.current);
          if (transcriptTimerRef.current !== null) {
            window.clearTimeout(transcriptTimerRef.current);
          }
          transcriptTimerRef.current = window.setTimeout(() => {
            const toSend = pendingUtteranceRef.current.trim();
            pendingUtteranceRef.current = '';
            if (toSend) {
              stopRecognition();
              void sendUtterance(toSend);
            }
          }, 680);
        }
      };

      rec.onerror = (e) => {
        const errCode = e?.error ?? '';
        if (errCode === 'aborted' || errCode === 'no-speech') return;
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setErrorText('Microphone permission is required for live voice chat.');
          setLiveMode(false);
          liveModeRef.current = false;
          setSessionState('idle');
        }
      };

      rec.onend = () => {
        recognitionRef.current = null;
        if (
          openRef.current &&
          liveModeRef.current &&
          sessionStateRef.current === 'listening'
        ) {
          window.setTimeout(() => {
            if (openRef.current && liveModeRef.current && sessionStateRef.current === 'listening') {
              startListeningRef.current();
            }
          }, 180);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      // Ignore duplicate start errors
    }
  }, [sendUtterance, stopOutputPlayback, stopRecognition]);

  startListeningRef.current = startRecognitionLoop;

  const toggleLiveVoice = async () => {
    setErrorText(null);
    if (liveMode) {
      liveModeRef.current = false;
      setLiveMode(false);
      stopRecognition();
      stopMicMeter();
      if (sessionState === 'listening') {
        setSessionState('idle');
        setReplyEmotion('idle');
      }
      return;
    }

    if (!speechRecSupported) {
      setErrorText(
        'Voice recognition is not supported in this browser. Try Chrome, Edge, or Safari—or chat using text below!'
      );
      setShowTextInput(true);
      return;
    }

    const micOk = await ensureMicPermissionAndMeter();
    if (!micOk) return;

    if (sessionState === 'speaking') {
      handleInterrupt();
    }

    liveModeRef.current = true;
    setLiveMode(true);
    setSessionState('listening');
    setReplyEmotion('listening');
    startRecognitionLoop();
  };

  // Switch voice or locale smoothly while preserving conversation context
  const handleSelectVoice = (nextVoice: CompanionVoiceId) => {
    setVoiceId(nextVoice);
    if (sessionState === 'idle') {
      setReplyEmotion('happy');
      if (emotionResetTimerRef.current !== null) {
        window.clearTimeout(emotionResetTimerRef.current);
      }
      emotionResetTimerRef.current = window.setTimeout(() => {
        if (sessionStateRef.current === 'idle') setReplyEmotion('idle');
      }, 2200);
    }
  };

  const handleSelectLocale = (nextLocale: CompanionLocale) => {
    setLocale(nextLocale);
    localeRef.current = nextLocale;
    if (liveModeRef.current && sessionStateRef.current === 'listening') {
      startRecognitionLoop();
    }
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    mutedRef.current = next;
    if (next && sessionState === 'speaking') {
      stopOutputPlayback();
      setSessionState(liveModeRef.current ? 'listening' : 'idle');
      if (liveModeRef.current) startRecognitionLoop();
    }
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = textDraft.trim();
    if (!cleaned) return;
    setTextDraft('');
    stopRecognition();
    void sendUtterance(cleaned);
  };

  const handleClose = () => {
    teardownAll();
    onClose();
  };

  // Keyboard Escape to close overlay
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  const statusText =
    sessionState === 'listening'
      ? interimTranscript
        ? `"${interimTranscript}"`
        : 'Listening... go ahead and speak'
      : sessionState === 'thinking'
        ? `${activeVoice.name} is thinking...`
        : sessionState === 'speaking'
          ? `${activeVoice.name} is speaking...`
          : EMOTION_LABELS[displayedEmotion];

  return (
    <div
      className="sb-companion-overlay"
      style={{ ['--companion-glow' as string]: activeVoice.palette.glow }}
      role="dialog"
      aria-modal="true"
      aria-label="Live Voice Dot Companion"
    >
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="h-3 w-3 shrink-0 rounded-full shadow-sm"
            style={{ backgroundColor: activeVoice.palette.chip }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-semibold tracking-tight">
              {activeVoice.name}
            </h2>
            <p className="sb-companion-muted truncate text-[11px]">{activeVoice.tagline}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* English Accent / Locale Selector */}
          <label className="sb-companion-surface flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium">
            <span className="sr-only">Select English accent</span>
            <select
              value={locale}
              onChange={(e) => handleSelectLocale(e.target.value as CompanionLocale)}
              className="bg-transparent text-xs font-medium focus:outline-none cursor-pointer"
              aria-label="English accent selector"
            >
              {COMPANION_LOCALE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code} className="bg-[#161a2d] text-[#f4f2fb]">
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleClose}
            className="sb-companion-surface flex h-9 w-9 items-center justify-center rounded-full hover:opacity-85 transition-opacity"
            aria-label="Close companion"
            title="Close companion (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Centered Companion Stage */}
      <main className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-2">
        <div className="relative flex flex-col items-center">
          <DotCharacter
            emotion={displayedEmotion}
            audioLevel={audioLevel}
            palette={activeVoice.palette}
            size={characterSize}
          />

          {/* Subtle status badge */}
          <div className="mt-2 flex items-center gap-2 text-xs font-medium tracking-wide">
            <span
              className="h-2 w-2 rounded-full transition-colors"
              style={{
                backgroundColor:
                  sessionState === 'listening'
                    ? '#8ef0c8'
                    : sessionState === 'speaking'
                      ? activeVoice.palette.chip
                      : sessionState === 'thinking'
                        ? '#ffd9a8'
                        : 'rgba(200, 195, 225, 0.55)',
              }}
              aria-hidden="true"
            />
            <span className="sb-companion-muted max-w-[320px] sm:max-w-[440px] truncate text-center">
              {statusText}
            </span>
          </div>

          {/* Last spoken line (clean, gentle subtitle) */}
          <div className="mt-3 min-h-[3.2rem] max-w-[520px] px-3 text-center">
            {errorText ? (
              <p className="text-xs sm:text-sm leading-relaxed text-rose-400">{errorText}</p>
            ) : lastAssistantMessage ? (
              <p className="text-sm sm:text-[15px] leading-relaxed opacity-92">
                {lastAssistantMessage.content}
              </p>
            ) : (
              <p className="sb-companion-muted text-xs sm:text-sm leading-relaxed">
                Tap the microphone to talk live in English, or switch voices anytime!
              </p>
            )}
          </div>
        </div>
      </main>

      {/* Bottom Voice Selector & Controls Dock */}
      <footer className="shrink-0 px-4 pb-5 pt-2 sm:px-6 sm:pb-6">
        <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-3.5">
          {/* 4 Switchable Cute Voices */}
          <div
            className="flex flex-wrap items-center justify-center gap-2"
            role="radiogroup"
            aria-label="Choose companion voice"
          >
            {COMPANION_VOICE_OPTIONS.map((v) => {
              const selected = v.id === voiceId;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleSelectVoice(v.id)}
                  className={`sb-companion-surface flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium transition-all ${
                    selected
                      ? 'ring-2 scale-[1.03]'
                      : 'opacity-72 hover:opacity-100'
                  }`}
                  style={
                    selected
                      ? {
                          boxShadow: `0 0 0 2px ${v.palette.chip}`,
                        }
                      : undefined
                  }
                  title={`${v.name} — ${v.tagline}`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: v.palette.chip }}
                    aria-hidden="true"
                  />
                  <span>{v.name}</span>
                </button>
              );
            })}
          </div>

          {/* Expandable Text Conversation Bar */}
          {showTextInput ? (
            <form
              onSubmit={handleSendText}
              className="sb-companion-surface flex w-full items-center gap-2 rounded-full px-3 py-1.5"
            >
              <input
                type="text"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder={`Say something to ${activeVoice.name}...`}
                className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm focus:outline-none"
                autoFocus
              />
              <button
                type="submit"
                disabled={!textDraft.trim() || sessionState === 'thinking'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#2b2740] disabled:opacity-35 transition-opacity"
                style={{ backgroundColor: activeVoice.palette.chip }}
                aria-label="Send message"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : null}

          {/* Primary Conversation Controls */}
          <div className="flex items-center justify-center gap-3 sm:gap-4">
            {/* Toggle Text Input */}
            <button
              type="button"
              onClick={() => setShowTextInput((prev) => !prev)}
              className={`sb-companion-surface flex h-12 w-12 items-center justify-center rounded-full transition-all ${
                showTextInput ? 'ring-2 ring-white/40 opacity-100' : 'opacity-80 hover:opacity-100'
              }`}
              aria-pressed={showTextInput}
              aria-label="Toggle text conversation"
              title="Type a message"
            >
              <Keyboard className="h-5 w-5" />
            </button>

            {/* Main Microphone / Interrupt Button */}
            {sessionState === 'speaking' ? (
              <button
                type="button"
                onClick={handleInterrupt}
                className="flex h-16 w-16 items-center justify-center rounded-full text-[#2b2740] shadow-lg transition-transform hover:scale-105 active:scale-95"
                style={{ backgroundColor: activeVoice.palette.chip }}
                aria-label="Interrupt speaking"
                title="Interrupt and speak"
              >
                <Square className="h-5 w-5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void toggleLiveVoice()}
                className={`flex h-16 w-16 items-center justify-center rounded-full text-[#2b2740] shadow-lg transition-transform hover:scale-105 active:scale-95 ${
                  liveMode ? 'sb-companion-mic-active' : ''
                }`}
                style={{
                  backgroundColor: liveMode ? '#ffd6e7' : activeVoice.palette.chip,
                }}
                aria-pressed={liveMode}
                aria-label={liveMode ? 'Pause microphone' : 'Start live voice chat'}
                title={liveMode ? 'Pause microphone' : 'Start live voice chat'}
              >
                {liveMode ? <Mic className="h-6 w-6" /> : <MicOff className="h-6 w-6" />}
              </button>
            )}

            {/* Mute / Unmute Companion Voice */}
            <button
              type="button"
              onClick={handleToggleMute}
              className={`sb-companion-surface flex h-12 w-12 items-center justify-center rounded-full transition-all ${
                isMuted ? 'opacity-100 text-rose-300' : 'opacity-80 hover:opacity-100'
              }`}
              aria-pressed={isMuted}
              aria-label={isMuted ? 'Unmute companion voice' : 'Mute companion voice'}
              title={isMuted ? 'Unmute voice' : 'Mute voice'}
            >
              {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>

            {/* End Conversation */}
            <button
              type="button"
              onClick={handleClose}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/85 text-white hover:bg-rose-500 transition-colors"
              aria-label="End voice conversation"
              title="End conversation"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
