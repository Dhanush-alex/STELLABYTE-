export type CompanionEmotion =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'happy'
  | 'excited'
  | 'sad'
  | 'confused';

export type CompanionVoiceId = 'Zephyr' | 'Puck' | 'Kore' | 'Fenrir';
export type CompanionLocale = 'en-US' | 'en-GB' | 'en-IN' | 'en-AU';

export interface CompanionVoiceOption {
  id: CompanionVoiceId;
  name: string;
  tagline: string;
  palette: {
    primary: [number, number, number];
    secondary: [number, number, number];
    accent: [number, number, number];
    blush: [number, number, number];
    glow: string;
    chip: string;
  };
}

export const COMPANION_VOICE_OPTIONS: CompanionVoiceOption[] = [
  {
    id: 'Zephyr',
    name: 'Bright',
    tagline: 'Upbeat & crisp',
    palette: {
      primary: [173, 218, 255], // pastel sky blue
      secondary: [189, 240, 224], // pastel mint
      accent: [255, 210, 230], // soft cotton pink
      blush: [255, 166, 193],
      glow: 'rgba(173, 218, 255, 0.32)',
      chip: '#addaff',
    },
  },
  {
    id: 'Puck',
    name: 'Playful',
    tagline: 'Clever & lively',
    palette: {
      primary: [255, 210, 179], // pastel peach
      secondary: [255, 236, 179], // buttercream yellow
      accent: [252, 186, 211], // soft rose
      blush: [255, 152, 168],
      glow: 'rgba(255, 210, 179, 0.34)',
      chip: '#ffd2b3',
    },
  },
  {
    id: 'Kore',
    name: 'Warm',
    tagline: 'Gentle & caring',
    palette: {
      primary: [248, 198, 226], // pastel blush
      secondary: [216, 198, 255], // soft lavender
      accent: [255, 224, 214], // warm cream pink
      blush: [255, 148, 186],
      glow: 'rgba(248, 198, 226, 0.34)',
      chip: '#f8c6e2',
    },
  },
  {
    id: 'Fenrir',
    name: 'Calm',
    tagline: 'Cozy & steady',
    palette: {
      primary: [182, 235, 218], // seafoam pastel
      secondary: [190, 218, 250], // soft periwinkle
      accent: [228, 212, 255], // whisper lilac
      blush: [250, 176, 196],
      glow: 'rgba(182, 235, 218, 0.32)',
      chip: '#b6ebda',
    },
  },
];

export interface CompanionLocaleOption {
  code: CompanionLocale;
  label: string;
  short: string;
}

export const COMPANION_LOCALE_OPTIONS: CompanionLocaleOption[] = [
  { code: 'en-US', label: 'English (US)', short: 'US' },
  { code: 'en-GB', label: 'English (UK)', short: 'UK' },
  { code: 'en-IN', label: 'English (IN)', short: 'IN' },
  { code: 'en-AU', label: 'English (AU)', short: 'AU' },
];

export interface CompanionMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  emotion?: CompanionEmotion;
  timestamp: number;
}

export const EMOTION_LABELS: Record<CompanionEmotion, string> = {
  idle: 'Ready to chat',
  listening: 'Listening to you...',
  thinking: 'Thinking...',
  speaking: 'Speaking...',
  happy: 'Feeling happy!',
  excited: 'So excited!',
  sad: 'Here with you',
  confused: 'Hmm, curious...',
};
