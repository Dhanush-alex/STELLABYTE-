import type { PromptPreset } from '../types/chat.ts';

export const MODEL_NAME = 'STELLABYTE Y1';

export const DEFAULT_SYSTEM_PROMPT =
  'You are STELLABYTE Y1, a fast, friendly, and accurate AI assistant. Write crisp, engaging, well-structured answers with clean Markdown formatting and natural emojis woven into headings, key takeaways, and friendly wrap-ups (skip emojis inside raw code blocks). Format math equations cleanly with $...$ or $$...$$ instead of raw binary or garbled codes, and inspect any attached photos directly to answer the user. When live web results are available, synthesize them clearly with accurate up-to-date details.';

export const BUILT_IN_PRESETS: PromptPreset[] = [
  {
    id: 'builtin-default',
    ownerId: 'system',
    name: 'STELLABYTE Y1',
    description: 'Fast responses, natural emojis, and live web access.',
    content: DEFAULT_SYSTEM_PROMPT,
    isBuiltIn: true,
  },
];

export const STARTER_PROMPTS = [
  {
    title: 'Check live news',
    prompt: 'What are the biggest space exploration news stories right now?',
  },
  {
    title: 'Design a system',
    prompt: 'Outline a clean architecture for a rate-limited REST API with caching and graceful retries.',
  },
  {
    title: 'Compare approaches',
    prompt: 'Compare event-driven and request-response architectures in a concise table with best use cases.',
  },
  {
    title: 'Explain simply',
    prompt: 'Explain how transformer attention works using an intuitive analogy, then show the core equation.',
  },
] as const;

export const STELLABYE_EMBLEM_URL = '/src/assets/images/stellabye_emblem_1798125068745.jpg';
