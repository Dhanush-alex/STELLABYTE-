import './companion.css';
import {
  Bell,
  Keyboard,
  LayoutGrid,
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
import { isSpeechSynthesisSupported } from '../../lib/speech.ts';
import { DotCharacter } from './DotCharacter.tsx';
import { OrbitRemindersDrawer } from './OrbitRemindersDrawer.tsx';
import { OrbitVoiceCapture } from './voiceCapture.ts';
import {
  formatReminderClock,
  requestBrowserNotificationPermission,
  type OrbitReminder,
  type PhonePushStatus,
} from './reminderStore.ts';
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
  reminders: OrbitReminder[];
  onAddReminder: (title: string, dueAtMs: number, voiceId: CompanionVoiceId) => void;
  onDeleteReminder: (id: string) => void;
  onPreviewNotification: (voiceId: CompanionVoiceId) => Promise<PhonePushStatus>;
}

type SessionState = 'idle' | 'listening' | 'thinking' | 'speaking';

const OUTPUT_SAMPLE_RATE = 24000;

/**
 * Decodes headerless raw 24kHz 16-bit little-endian PCM (base64) into Float32 samples.
 */
function decodePcm16Base64(base64: string): Float32Array {
  const binary = window.atob(base64);
  const len = binary.length;
  const usableBytes = len - (len % 2);
  const view = new DataView(new ArrayBuffer(usableBytes));
  for (let i = 0; i < usableBytes; i++) {
    view.setUint8(i, binary.charCodeAt(i));
  }
  const sampleCount = usableBytes / 2;
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export function VoiceCompanion({
  open,
  onClose,
  reminders,
  onAddReminder,
  onDeleteReminder,
  onPreviewNotification,
}: VoiceCompanionProps) {
  const [voiceId, setVoiceId] = useState<CompanionVoiceId>(() => {
    try {
      const saved = localStorage.getItem('stellabyte-active-orbit-v1');
      if (COMPANION_VOICE_OPTIONS.some((v) => v.id === saved)) {
        return saved as CompanionVoiceId;
      }
    } catch {
      // ignore storage errors
    }
    return 'Zephyr';
  });
  const [hasChosenOrbit, setHasChosenOrbit] = useState(false);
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
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [reminderBadgeText, setReminderBadgeText] = useState<string | null>(null);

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

  // Real 16kHz PCM voice capture ref (works on every mobile & desktop browser)
  const voiceCaptureRef = useRef<OrbitVoiceCapture | null>(null);
  const [speechDetected, setSpeechDetected] = useState(false);

  // Gapless streaming PCM output refs
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputRafRef = useRef<number | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const streamEndedRef = useRef(true);
  const finishHandledRef = useRef(false);
  const currentReplyEmotionRef = useRef<CompanionEmotion>('happy');

  const abortRef = useRef<AbortController | null>(null);
  const emotionResetTimerRef = useRef<number | null>(null);
  const badgeTimerRef = useRef<number | null>(null);
  const onAddReminderRef = useRef(onAddReminder);
  onAddReminderRef.current = onAddReminder;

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

  const ensureOutputAudioContext = useCallback(async () => {
    if (!outputAudioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        ctx = new AudioCtx();
      }
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.connect(ctx.destination);
      outputAudioCtxRef.current = ctx;
      outputAnalyserRef.current = analyser;
    }
    if (outputAudioCtxRef.current.state === 'suspended') {
      // Never let a suspended mobile AudioContext hang the audio stream forever
      await Promise.race([
        outputAudioCtxRef.current.resume().catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 600)),
      ]);
    }
    return outputAudioCtxRef.current;
  }, []);

  const stopOutputPlayback = useCallback(() => {
    streamEndedRef.current = true;
    finishHandledRef.current = true;
    if (outputRafRef.current !== null) {
      window.cancelAnimationFrame(outputRafRef.current);
      outputRafRef.current = null;
    }
    for (const src of activeSourcesRef.current) {
      src.onended = null;
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    setAudioLevel(0);
  }, []);

  const stopMicMeter = useCallback(() => {
    if (voiceCaptureRef.current) {
      voiceCaptureRef.current.destroy();
      voiceCaptureRef.current = null;
    }
    setSpeechDetected(false);
    setAudioLevel(0);
  }, []);

  const stopRecognition = useCallback(() => {
    voiceCaptureRef.current?.pauseListening();
    setSpeechDetected(false);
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
    sessionStateRef.current = 'idle';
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

  const startListeningRef = useRef<() => void>(() => undefined);

  const finishSpeakingAndResume = useCallback((finalEmotion: CompanionEmotion) => {
    if (!openRef.current || finishHandledRef.current) return;
    finishHandledRef.current = true;

    if (outputRafRef.current !== null) {
      window.cancelAnimationFrame(outputRafRef.current);
      outputRafRef.current = null;
    }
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
      sessionStateRef.current = 'listening';
      setSessionState('listening');
      window.setTimeout(() => {
        if (
          openRef.current &&
          liveModeRef.current &&
          sessionStateRef.current !== 'thinking' &&
          sessionStateRef.current !== 'speaking'
        ) {
          startListeningRef.current();
        }
      }, 120);
    } else {
      sessionStateRef.current = 'idle';
      setSessionState('idle');
    }
  }, []);

  const startOutputMeterLoop = useCallback(() => {
    if (outputRafRef.current !== null) return;
    const analyser = outputAnalyserRef.current;
    if (!analyser) return;
    const dataBuf = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      if (sessionStateRef.current !== 'speaking' || !outputAnalyserRef.current) {
        outputRafRef.current = null;
        return;
      }
      outputAnalyserRef.current.getByteTimeDomainData(dataBuf);
      let sum = 0;
      for (let i = 0; i < dataBuf.length; i++) {
        const v = (dataBuf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / dataBuf.length);
      setAudioLevel(Math.min(1, Math.max(0.06, rms * 4.4)));
      outputRafRef.current = window.requestAnimationFrame(tick);
    };
    outputRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const schedulePcmChunk = useCallback(
    async (base64Pcm: string, signal: AbortSignal) => {
      if (mutedRef.current || signal.aborted || !openRef.current) return;
      const samples = decodePcm16Base64(base64Pcm);
      if (samples.length === 0) return;

      const ctx = await ensureOutputAudioContext();
      if (signal.aborted || mutedRef.current || !openRef.current) return;
      if (ctx.state !== 'running') {
        throw new Error('AUDIO_SUSPENDED');
      }

      const buffer = ctx.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      if (outputAnalyserRef.current) {
        source.connect(outputAnalyserRef.current);
      } else {
        source.connect(ctx.destination);
      }

      const now = ctx.currentTime;
      const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
      nextStartTimeRef.current = startAt + buffer.duration;
      activeSourcesRef.current.add(source);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (streamEndedRef.current && activeSourcesRef.current.size === 0) {
          finishSpeakingAndResume(currentReplyEmotionRef.current);
        }
      };

      if (sessionStateRef.current !== 'speaking') {
        finishHandledRef.current = false;
        setSessionState('speaking');
        sessionStateRef.current = 'speaking';
        startOutputMeterLoop();
      }
      source.start(startAt);
    },
    [ensureOutputAudioContext, finishSpeakingAndResume, startOutputMeterLoop]
  );

  const speakWithBrowserFallback = useCallback(
    (text: string, emotion: CompanionEmotion, signal: AbortSignal) => {
      if (!isSpeechSynthesisSupported() || mutedRef.current || signal.aborted) {
        finishHandledRef.current = false;
        finishSpeakingAndResume(emotion);
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = localeRef.current;
      utterance.rate = emotion === 'excited' ? 1.12 : emotion === 'sad' ? 0.94 : 1.04;
      utterance.pitch =
        voiceRef.current === 'Puck'
          ? 1.15
          : voiceRef.current === 'Kore'
            ? 1.06
            : voiceRef.current === 'Fenrir'
              ? 0.92
              : 1.1;

      finishHandledRef.current = false;
      setSessionState('speaking');
      sessionStateRef.current = 'speaking';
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
        finishSpeakingAndResume(emotion);
      };
      utterance.onerror = () => {
        if (outputRafRef.current !== null) {
          window.cancelAnimationFrame(outputRafRef.current);
          outputRafRef.current = null;
        }
        finishSpeakingAndResume(emotion);
      };
      window.speechSynthesis.speak(utterance);
    },
    [finishSpeakingAndResume]
  );

  const sendUtterance = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      setErrorText(null);
      setInterimTranscript('');
      abortRef.current?.abort();
      stopOutputPlayback();

      // Warm output AudioContext immediately on user turn
      if (!mutedRef.current) {
        void ensureOutputAudioContext();
      }

      const controller = new AbortController();
      abortRef.current = controller;
      streamEndedRef.current = false;
      finishHandledRef.current = false;
      nextStartTimeRef.current = 0;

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

      const assistantMsgId = `a_${Date.now()}`;
      let receivedReply = '';
      let receivedEmotion: CompanionEmotion = 'happy';
      let receivedAnyAudio = false;
      let audioUnavailable = false;
      let audioChain: Promise<void> = Promise.resolve();
      let insertedAssistantMsg = false;

      const upsertAssistantTranscript = (content: string, emotion: CompanionEmotion) => {
        setMessages((prev) => {
          if (insertedAssistantMsg) {
            return prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content, emotion } : m
            );
          }
          insertedAssistantMsg = true;
          return [
            ...prev,
            {
              id: assistantMsgId,
              role: 'assistant' as const,
              content,
              emotion,
              timestamp: Date.now(),
            },
          ].slice(-24);
        });
      };

      const applyReminder = (reminder?: { title?: string; dueAtMs?: number }) => {
        if (!reminder || typeof reminder.title !== 'string' || typeof reminder.dueAtMs !== 'number') {
          return;
        }
        onAddReminderRef.current(reminder.title, reminder.dueAtMs, voiceRef.current);
        void requestBrowserNotificationPermission();
        setReminderBadgeText(`Reminder set · ${formatReminderClock(reminder.dueAtMs)}`);
        if (badgeTimerRef.current !== null) {
          window.clearTimeout(badgeTimerRef.current);
        }
        badgeTimerRef.current = window.setTimeout(() => {
          setReminderBadgeText(null);
        }, 4500);
      };

      const sanitizedMessages = history
        .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 2000) }))
        .filter((m) => m.content.length > 0);

      let audioSuspended = false;

      const processEvent = (jsonStr: string) => {
        let evt: {
          type?: string;
          reply?: string;
          text?: string;
          emotion?: CompanionEmotion;
          reminder?: { title?: string; dueAtMs?: number };
          data?: string;
          message?: string;
        };
        try {
          evt = JSON.parse(jsonStr);
        } catch {
          return;
        }

        if (evt.type === 'emotion' && evt.emotion) {
          receivedEmotion = evt.emotion;
          currentReplyEmotionRef.current = receivedEmotion;
          setReplyEmotion(receivedEmotion);
        } else if (evt.type === 'transcript' && evt.text) {
          receivedReply += evt.text;
          const clean = receivedReply.trimStart();
          if (clean) {
            upsertAssistantTranscript(clean, receivedEmotion);
          }
        } else if (evt.type === 'reminder' && evt.reminder) {
          applyReminder(evt.reminder);
        } else if (evt.type === 'reply' && evt.reply) {
          receivedReply = evt.reply;
          receivedEmotion = evt.emotion ?? receivedEmotion;
          currentReplyEmotionRef.current = receivedEmotion;
          setReplyEmotion(receivedEmotion);
          upsertAssistantTranscript(receivedReply, receivedEmotion);
          if (evt.reminder) applyReminder(evt.reminder);
        } else if (evt.type === 'audio' && evt.data && !mutedRef.current && !audioSuspended) {
          receivedAnyAudio = true;
          const chunk = evt.data;
          audioChain = audioChain
            .then(() => schedulePcmChunk(chunk, controller.signal))
            .catch(() => {
              audioSuspended = true;
              audioUnavailable = true;
            });
        } else if (evt.type === 'audio_unavailable') {
          audioUnavailable = true;
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'ORBITS could not reply right now.');
        }
      };

      const runChatFallback = async (fbSignal: AbortSignal) => {
        const chatRes = await fetch('/api/companion/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: sanitizedMessages,
            voice: voiceRef.current,
            locale: localeRef.current,
            clientNowMs: Date.now(),
            clientTzOffsetMin: new Date().getTimezoneOffset(),
          }),
          signal: fbSignal,
        });
        if (!chatRes.ok) {
          throw new Error('Could not reach ORBITS right now. Please try again.');
        }
        const data = (await chatRes.json()) as {
          reply?: string;
          emotion?: CompanionEmotion;
          reminder?: { title?: string; dueAtMs?: number };
        };
        const replyText = (data.reply || "I'm right here with you! What's on your mind?").trim();
        const em = data.emotion ?? 'happy';
        receivedReply = replyText;
        receivedEmotion = em;
        currentReplyEmotionRef.current = em;
        setReplyEmotion(em);
        upsertAssistantTranscript(replyText, em);
        if (data.reminder) applyReminder(data.reminder);
        if (!mutedRef.current && !fbSignal.aborted) {
          speakWithBrowserFallback(replyText, em, fbSignal);
        } else {
          finishHandledRef.current = false;
          finishSpeakingAndResume(em);
        }
      };

      try {
        let timedOut = false;
        const firstEventTimer = window.setTimeout(() => {
          if (!receivedReply && !receivedAnyAudio && !controller.signal.aborted) {
            timedOut = true;
            controller.abort();
          }
        }, 12_000);

        let turnSucceeded = false;
        try {
          const res = await fetch('/api/companion/turn', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messages: sanitizedMessages,
              voice: voiceRef.current,
              locale: localeRef.current,
              clientNowMs: Date.now(),
              clientTzOffsetMin: new Date().getTimezoneOffset(),
            }),
            signal: controller.signal,
          });

          if (!res.ok || !res.body) {
            throw new Error('TURN_HTTP_FAILED');
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done || controller.signal.aborted) break;
            buffer += decoder.decode(value, { stream: true });

            const parts = buffer.split(/\r?\n\r?\n/);
            buffer = parts.pop() ?? '';

            for (const part of parts) {
              const line = part.split(/\r?\n/).find((l) => l.startsWith('data:'));
              if (!line) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;
              processEvent(jsonStr);
            }
          }

          if (buffer.trim()) {
            const line = buffer.split(/\r?\n/).find((l) => l.startsWith('data:'));
            if (line) {
              const jsonStr = line.slice(5).trim();
              if (jsonStr) processEvent(jsonStr);
            }
          }

          reader.releaseLock();
          turnSucceeded = Boolean(receivedReply.trim() || receivedAnyAudio);
        } catch {
          turnSucceeded = false;
        } finally {
          window.clearTimeout(firstEventTimer);
        }

        if (abortRef.current !== controller) return;
        if (controller.signal.aborted && !timedOut) return;

        // If native voice stream failed, timed out, or returned nothing, seamlessly use text+voice fallback
        if (!turnSucceeded) {
          if (!openRef.current) return;
          const fallbackController = new AbortController();
          abortRef.current = fallbackController;
          await runChatFallback(fallbackController.signal);
          return;
        }

        await audioChain;
        streamEndedRef.current = true;

        if (controller.signal.aborted) return;

        if (!receivedAnyAudio || audioUnavailable || audioSuspended) {
          if (receivedReply && !mutedRef.current) {
            speakWithBrowserFallback(receivedReply, receivedEmotion, controller.signal);
          } else {
            finishHandledRef.current = false;
            finishSpeakingAndResume(receivedEmotion);
          }
        } else if (activeSourcesRef.current.size === 0) {
          finishSpeakingAndResume(receivedEmotion);
        }
      } catch (err) {
        if (controller.signal.aborted && !openRef.current) return;
        setErrorText(
          err instanceof Error
            ? err.message
            : 'Connection interrupted. Please try speaking or typing again.'
        );
        setSessionState(liveModeRef.current ? 'listening' : 'idle');
        setReplyEmotion('confused');
        if (liveModeRef.current) {
          window.setTimeout(() => startListeningRef.current(), 260);
        }
      }
    },
    [
      ensureOutputAudioContext,
      finishSpeakingAndResume,
      schedulePcmChunk,
      speakWithBrowserFallback,
      stopOutputPlayback,
    ]
  );

  const handleInterrupt = useCallback(() => {
    abortRef.current?.abort();
    stopOutputPlayback();
    if (liveModeRef.current) {
      sessionStateRef.current = 'listening';
      setSessionState('listening');
      setReplyEmotion('listening');
      startListeningRef.current();
    } else {
      sessionStateRef.current = 'idle';
      setSessionState('idle');
      setReplyEmotion('idle');
    }
  }, [stopOutputPlayback]);

  const sendVoiceTurn = useCallback(
    async (audioBase64: string) => {
      if (!audioBase64 || !openRef.current) return;

      setErrorText(null);
      setSpeechDetected(false);
      setInterimTranscript('');
      abortRef.current?.abort();
      stopOutputPlayback();

      if (!mutedRef.current) {
        void ensureOutputAudioContext();
      }

      const controller = new AbortController();
      abortRef.current = controller;
      streamEndedRef.current = false;
      finishHandledRef.current = false;
      nextStartTimeRef.current = 0;

      const priorHistory = messagesRef.current
        .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 2000) }))
        .filter((m) => m.content.length > 0)
        .slice(-12);

      sessionStateRef.current = 'thinking';
      setSessionState('thinking');
      setReplyEmotion('thinking');

      const userMsgId = `u_${Date.now()}`;
      const assistantMsgId = `a_${Date.now() + 1}`;
      let insertedUser = false;
      let insertedAssistant = false;
      let userText = '';
      let receivedReply = '';
      let receivedEmotion: CompanionEmotion = 'happy';
      let receivedAnyAudio = false;
      let audioUnavailable = false;
      let audioSuspended = false;
      let audioChain: Promise<void> = Promise.resolve();

      const upsertUserTranscript = (content: string) => {
        setMessages((prev) => {
          if (insertedUser) {
            return prev.map((m) => (m.id === userMsgId ? { ...m, content } : m));
          }
          insertedUser = true;
          return [
            ...prev,
            { id: userMsgId, role: 'user' as const, content, timestamp: Date.now() },
          ].slice(-24);
        });
      };

      const upsertAssistantTranscript = (content: string, emotion: CompanionEmotion) => {
        setMessages((prev) => {
          if (insertedAssistant) {
            return prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content, emotion } : m
            );
          }
          insertedAssistant = true;
          return [
            ...prev,
            { id: assistantMsgId, role: 'assistant' as const, content, emotion, timestamp: Date.now() },
          ].slice(-24);
        });
      };

      const applyReminder = (reminder?: { title?: string; dueAtMs?: number }) => {
        if (!reminder || typeof reminder.title !== 'string' || typeof reminder.dueAtMs !== 'number') {
          return;
        }
        onAddReminderRef.current(reminder.title, reminder.dueAtMs, voiceRef.current);
        void requestBrowserNotificationPermission();
        setReminderBadgeText(`Reminder set · ${formatReminderClock(reminder.dueAtMs)}`);
        if (badgeTimerRef.current !== null) {
          window.clearTimeout(badgeTimerRef.current);
        }
        badgeTimerRef.current = window.setTimeout(() => {
          setReminderBadgeText(null);
        }, 4500);
      };

      const processEvent = (jsonStr: string) => {
        let evt: {
          type?: string;
          text?: string;
          emotion?: CompanionEmotion;
          reminder?: { title?: string; dueAtMs?: number };
          data?: string;
          message?: string;
        };
        try {
          evt = JSON.parse(jsonStr);
        } catch {
          return;
        }

        if (evt.type === 'user_transcript' && evt.text) {
          userText += evt.text;
          const cleanUser = userText.replace(/\s+/g, ' ').trimStart();
          if (cleanUser) {
            setInterimTranscript(cleanUser);
            upsertUserTranscript(cleanUser);
          }
        } else if (evt.type === 'emotion' && evt.emotion) {
          receivedEmotion = evt.emotion;
          currentReplyEmotionRef.current = receivedEmotion;
          setReplyEmotion(receivedEmotion);
        } else if (evt.type === 'transcript' && evt.text) {
          receivedReply += evt.text;
          const clean = receivedReply.trimStart();
          if (clean) {
            upsertAssistantTranscript(clean, receivedEmotion);
          }
        } else if (evt.type === 'reminder' && evt.reminder) {
          applyReminder(evt.reminder);
        } else if (evt.type === 'audio' && evt.data && !mutedRef.current && !audioSuspended) {
          receivedAnyAudio = true;
          const chunk = evt.data;
          audioChain = audioChain
            .then(() => schedulePcmChunk(chunk, controller.signal))
            .catch(() => {
              audioSuspended = true;
              audioUnavailable = true;
            });
        } else if (evt.type === 'audio_unavailable') {
          audioUnavailable = true;
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'ORBITS could not hear that clearly. Please try again.');
        }
      };

      try {
        const res = await fetch('/api/companion/voice-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: 'audio/pcm;rate=16000',
            messages: priorHistory,
            voice: voiceRef.current,
            locale: localeRef.current,
            clientNowMs: Date.now(),
            clientTzOffsetMin: new Date().getTimezoneOffset(),
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error('Could not send voice right now. Please try again.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done || controller.signal.aborted) break;
          buffer += decoder.decode(value, { stream: true });

          const parts = buffer.split(/\r?\n\r?\n/);
          buffer = parts.pop() ?? '';

          for (const part of parts) {
            const line = part.split(/\r?\n/).find((l) => l.startsWith('data:'));
            if (!line) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            processEvent(jsonStr);
          }
        }

        if (buffer.trim()) {
          const line = buffer.split(/\r?\n/).find((l) => l.startsWith('data:'));
          if (line) {
            const jsonStr = line.slice(5).trim();
            if (jsonStr) processEvent(jsonStr);
          }
        }

        reader.releaseLock();
        await audioChain;
        streamEndedRef.current = true;
        setInterimTranscript('');

        if (abortRef.current !== controller || controller.signal.aborted) return;

        if (!receivedReply.trim() && !receivedAnyAudio) {
          setErrorText("Didn't catch that clearly—try speaking a bit closer to the mic.");
          finishHandledRef.current = false;
          finishSpeakingAndResume('confused');
          return;
        }

        if (!receivedAnyAudio || audioUnavailable || audioSuspended) {
          if (receivedReply && !mutedRef.current) {
            speakWithBrowserFallback(receivedReply, receivedEmotion, controller.signal);
          } else {
            finishHandledRef.current = false;
            finishSpeakingAndResume(receivedEmotion);
          }
        } else if (activeSourcesRef.current.size === 0) {
          finishSpeakingAndResume(receivedEmotion);
        }
      } catch (err) {
        if (controller.signal.aborted && !openRef.current) return;
        if (abortRef.current !== controller) return;
        setInterimTranscript('');
        setErrorText(
          err instanceof Error
            ? err.message
            : 'Could not send voice right now. Please try again.'
        );
        finishHandledRef.current = false;
        finishSpeakingAndResume('confused');
      }
    },
    [
      ensureOutputAudioContext,
      finishSpeakingAndResume,
      schedulePcmChunk,
      speakWithBrowserFallback,
      stopOutputPlayback,
    ]
  );

  const startRecognitionLoop = useCallback(() => {
    if (!openRef.current || !liveModeRef.current) return;
    setErrorText(null);
    setInterimTranscript('');
    setSpeechDetected(false);

    if (!voiceCaptureRef.current) {
      voiceCaptureRef.current = new OrbitVoiceCapture({
        onLevel: (level, hasSpeech) => {
          if (sessionStateRef.current === 'listening') {
            setAudioLevel(level);
            setSpeechDetected(hasSpeech);
          }
        },
        onUtteranceReady: (audioBase64) => {
          if (!openRef.current) return;
          void sendVoiceTurn(audioBase64);
        },
        onError: (message) => {
          setErrorText(message);
          setLiveMode(false);
          liveModeRef.current = false;
          sessionStateRef.current = 'idle';
          setSessionState('idle');
          setSpeechDetected(false);
          setShowTextInput(true);
        },
      });
    }

    void voiceCaptureRef.current.start().then((ok) => {
      if (!ok) {
        liveModeRef.current = false;
        setLiveMode(false);
        sessionStateRef.current = 'idle';
        setSessionState('idle');
        setShowTextInput(true);
      }
    });
  }, [sendVoiceTurn]);

  startListeningRef.current = startRecognitionLoop;

  const toggleLiveVoice = async () => {
    setErrorText(null);

    // If user already spoke into the mic, tapping again sends immediately!
    if (liveMode && sessionState === 'listening' && voiceCaptureRef.current?.hasCapturedSpeech()) {
      voiceCaptureRef.current.commitUtterance();
      return;
    }

    if (liveMode) {
      liveModeRef.current = false;
      setLiveMode(false);
      stopRecognition();
      stopMicMeter();
      if (sessionState === 'listening') {
        sessionStateRef.current = 'idle';
        setSessionState('idle');
        setReplyEmotion('idle');
      }
      return;
    }

    // Unlock audio context immediately on user click for instant playback
    void ensureOutputAudioContext();

    if (sessionState === 'speaking') {
      handleInterrupt();
      return;
    }

    liveModeRef.current = true;
    sessionStateRef.current = 'listening';
    setLiveMode(true);
    setSessionState('listening');
    setReplyEmotion('listening');
    startRecognitionLoop();
  };

  // Switch ORBIT smoothly while preserving conversation context
  const handleSelectVoice = (nextVoice: CompanionVoiceId) => {
    setVoiceId(nextVoice);
    voiceRef.current = nextVoice;
    setHasChosenOrbit(true);
    try {
      localStorage.setItem('stellabyte-active-orbit-v1', nextVoice);
    } catch {
      // ignore storage errors
    }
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

  // Show the 4-option chooser again whenever ORBITS is freshly reopened
  useEffect(() => {
    if (!open) {
      setHasChosenOrbit(false);
    }
  }, [open]);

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
    void ensureOutputAudioContext();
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
        : speechDetected
          ? 'Hearing you... pause (or tap mic) to send'
          : 'Listening... go ahead and speak'
      : sessionState === 'thinking'
        ? interimTranscript
          ? `Heard: "${interimTranscript}"`
          : 'ORBITS is listening & thinking...'
        : sessionState === 'speaking'
          ? 'ORBITS is speaking...'
          : EMOTION_LABELS[displayedEmotion];

  return (
    <div
      className="sb-companion-overlay"
      style={{ ['--companion-glow' as string]: activeVoice.palette.glow }}
      role="dialog"
      aria-modal="true"
      aria-label="ORBITS"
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
            <h2 className="truncate font-display text-sm font-semibold tracking-wider">
              {hasChosenOrbit ? `ORBITS · ${activeVoice.name}` : 'ORBITS'}
            </h2>
            <p className="sb-companion-muted truncate text-[11px]">
              {hasChosenOrbit ? activeVoice.tagline : 'Choose your companion'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {hasChosenOrbit ? (
            <button
              type="button"
              onClick={() => setHasChosenOrbit(false)}
              className="sb-companion-surface flex h-9 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium hover:opacity-85 transition-opacity sm:gap-1.5 sm:px-3 sm:text-xs"
              aria-label="Choose from all 4 ORBITS"
              title="All 4 ORBITS"
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">All 4</span>
            </button>
          ) : null}

          {/* English Accent / Locale Selector */}
          <label className="sb-companion-surface flex items-center gap-1 rounded-full px-2 py-1.5 text-xs font-medium sm:gap-1.5 sm:px-2.5">
            <span className="sr-only">Select English accent</span>
            <select
              value={locale}
              onChange={(e) => handleSelectLocale(e.target.value as CompanionLocale)}
              className="max-w-[78px] truncate bg-transparent text-[11px] font-medium focus:outline-none cursor-pointer sm:max-w-none sm:text-xs"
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
            onClick={() => setRemindersOpen(true)}
            className="sb-companion-surface relative flex h-9 w-9 items-center justify-center rounded-full hover:opacity-85 transition-opacity"
            aria-label="Open reminders"
            title="Reminders"
          >
            <Bell className="h-4 w-4" />
            {reminders.some((r) => !r.fired) ? (
              <span
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2 ring-[#111524]"
                style={{ backgroundColor: activeVoice.palette.chip }}
                aria-hidden="true"
              />
            ) : null}
          </button>

          <button
            type="button"
            onClick={handleClose}
            className="sb-companion-surface flex h-9 w-9 items-center justify-center rounded-full hover:opacity-85 transition-opacity"
            aria-label="Close ORBITS"
            title="Close ORBITS (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {!hasChosenOrbit ? (
        /* 4-ORBIT Chooser Screen: pick one to bring forward; the other 3 wait neatly at the side */
        <main className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-8 pt-2">
          <div className="mx-auto my-auto flex w-full max-w-[780px] flex-col items-center text-center">
            <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              Choose your ORBIT
            </h1>
            <p className="sb-companion-muted mt-1.5 max-w-[420px] text-xs sm:text-sm leading-relaxed">
              Pick one to talk with. Only your chosen ORBIT stays center stage—the other three stay right at the side whenever you want to switch.
            </p>

            <div
              className="mt-7 grid w-full grid-cols-2 gap-3.5 sm:grid-cols-4 sm:gap-4"
              role="radiogroup"
              aria-label="Choose an ORBIT"
            >
              {COMPANION_VOICE_OPTIONS.map((opt) => {
                const isLast = opt.id === voiceId;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isLast}
                    onClick={() => handleSelectVoice(opt.id)}
                    className="sb-companion-surface sb-orbit-picker-card group relative flex flex-col items-center rounded-3xl px-3 py-5 text-center transition-all duration-200 hover:-translate-y-1 hover:scale-[1.02] active:scale-[0.98]"
                    style={{
                      boxShadow: isLast ? `0 0 0 1.5px ${opt.palette.chip}` : undefined,
                    }}
                  >
                    {isLast ? (
                      <span
                        className="absolute right-3 top-3 rounded-full px-2 py-0.5 text-[10px] font-semibold text-[#232036]"
                        style={{ backgroundColor: opt.palette.chip }}
                      >
                        Last
                      </span>
                    ) : null}
                    <div className="pointer-events-none flex items-center justify-center">
                      <DotCharacter
                        emotion={isLast ? 'happy' : 'idle'}
                        audioLevel={0}
                        palette={opt.palette}
                        size={characterSize < 280 ? 84 : 104}
                      />
                    </div>
                    <span className="mt-2 font-display text-sm font-semibold tracking-wide">
                      {opt.name}
                    </span>
                    <span className="sb-companion-muted mt-0.5 text-[11px]">
                      {opt.tagline}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </main>
      ) : (
        <>
          {/* Main Focused Stage: ONLY the chosen ORBIT */}
          <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-4 pb-2 pr-[72px] sm:pr-4">
            <div className="relative flex flex-col items-center">
              <DotCharacter
                emotion={displayedEmotion}
                audioLevel={audioLevel}
                palette={activeVoice.palette}
                size={characterSize}
              />

              {/* Subtle status badge */}
              <div className="mt-2 flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-2 text-xs font-medium tracking-wide">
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
                  <span className="sb-companion-muted max-w-[280px] sm:max-w-[420px] truncate text-center">
                    {statusText}
                  </span>
                </div>
                {reminderBadgeText ? (
                  <div
                    className="flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-[#232036] shadow-md"
                    style={{ backgroundColor: activeVoice.palette.chip }}
                  >
                    <Bell className="h-3 w-3" />
                    <span>{reminderBadgeText}</span>
                  </div>
                ) : null}
              </div>

              {/* Last spoken line (clean, gentle subtitle) */}
              <div className="mt-3 min-h-[3.2rem] max-w-[500px] px-3 text-center">
                {errorText ? (
                  <p className="text-xs sm:text-sm leading-relaxed text-rose-400">{errorText}</p>
                ) : lastAssistantMessage ? (
                  <p className="text-sm sm:text-[15px] leading-relaxed opacity-92">
                    {lastAssistantMessage.content}
                  </p>
                ) : (
                  <p className="sb-companion-muted text-xs sm:text-sm leading-relaxed">
                    Tap the microphone to talk live with {activeVoice.name}.
                  </p>
                )}
              </div>
            </div>

            {/* Other 3 ORBITS tucked neatly at the right side for one-tap switching */}
            <aside
              className="sb-orbit-side-rail absolute right-2 top-1/2 z-10 flex flex-col items-center gap-2 sm:right-5 sm:gap-3"
              aria-label="Switch to another ORBIT"
            >
              {COMPANION_VOICE_OPTIONS.filter((v) => v.id !== voiceId).map((other) => (
                <button
                  key={other.id}
                  type="button"
                  onClick={() => handleSelectVoice(other.id)}
                  className="sb-companion-surface group relative flex w-[58px] flex-col items-center justify-center rounded-2xl px-1 py-2 transition-all duration-200 hover:-translate-x-0.5 hover:scale-105 active:scale-95 sm:w-[68px] sm:p-2 sm:py-2.5"
                  title={`Switch to ${other.name} (${other.tagline})`}
                  aria-label={`Switch to ${other.name}`}
                >
                  <span
                    className="relative flex h-8 w-8 items-center justify-center rounded-full shadow-sm sm:h-9 sm:w-9"
                    style={{
                      background: `radial-gradient(circle at 35% 30%, #ffffff 0%, ${other.palette.chip} 58%, ${other.palette.chip} 100%)`,
                    }}
                    aria-hidden="true"
                  >
                    <span className="flex gap-1.5">
                      <span className="h-1 w-1 rounded-full bg-[#2b2740]" />
                      <span className="h-1 w-1 rounded-full bg-[#2b2740]" />
                    </span>
                  </span>
                  <span className="sb-companion-muted mt-1 block text-[9px] font-medium tracking-wide group-hover:opacity-100 sm:text-[10px]">
                    {other.name}
                  </span>
                </button>
              ))}
            </aside>
          </main>

          {/* Bottom Controls Dock (clean & distraction-free — only active ORBIT shown) */}
          <footer className="shrink-0 px-4 pb-5 pt-2 sm:px-6 sm:pb-6">
            <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-3.5">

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
                placeholder="Say something to ORBITS..."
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
                aria-label={liveMode ? 'Pause microphone' : 'Start talking with ORBITS'}
                title={liveMode ? 'Pause microphone' : 'Start talking with ORBITS'}
              >
                {liveMode ? <Mic className="h-6 w-6" /> : <MicOff className="h-6 w-6" />}
              </button>
            )}

            {/* Mute / Unmute Audio */}
            <button
              type="button"
              onClick={handleToggleMute}
              className={`sb-companion-surface flex h-12 w-12 items-center justify-center rounded-full transition-all ${
                isMuted ? 'opacity-100 text-rose-300' : 'opacity-80 hover:opacity-100'
              }`}
              aria-pressed={isMuted}
              aria-label={isMuted ? 'Unmute ORBITS' : 'Mute ORBITS'}
              title={isMuted ? 'Unmute ORBITS' : 'Mute ORBITS'}
            >
              {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>

            {/* End Conversation */}
            <button
              type="button"
              onClick={handleClose}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/85 text-white hover:bg-rose-500 transition-colors"
              aria-label="End conversation"
              title="End conversation"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
            </div>
          </footer>
        </>
      )}

      <OrbitRemindersDrawer
        open={remindersOpen}
        onClose={() => setRemindersOpen(false)}
        activeVoice={activeVoice}
        reminders={reminders}
        onAddReminder={(title, dueAtMs) => onAddReminder(title, dueAtMs, voiceId)}
        onDeleteReminder={onDeleteReminder}
        onPreviewNotification={() => onPreviewNotification(voiceId)}
      />
    </div>
  );
}
