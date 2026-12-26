import { AlertCircle, Loader2, Moon, Sun } from 'lucide-react';
import { BrandMark } from './BrandMark.tsx';
import type { ThemeMode } from '../lib/validation.ts';

interface LoginScreenProps {
  onSignIn: () => void;
  signingIn: boolean;
  error: string | null;
  onDismissError: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function LoginScreen({
  onSignIn,
  signingIn,
  error,
  onDismissError,
  theme,
  onToggleTheme,
}: LoginScreenProps) {
  return (
    <div className="sb-dome-bg relative flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden px-4 py-12 text-[var(--sb-ink)]">
      {/* Subtle architectural observatory reticle geometry behind the card */}
      <svg
        viewBox="0 0 800 800"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute h-[760px] w-[760px] opacity-[0.14] text-[var(--sb-accent)]"
      >
        <circle cx="400" cy="400" r="240" stroke="currentColor" strokeWidth="1" />
        <circle cx="400" cy="400" r="320" stroke="var(--sb-teal)" strokeWidth="0.75" strokeDasharray="4 10" />
        <ellipse
          cx="400"
          cy="400"
          rx="360"
          ry="170"
          transform="rotate(-24 400 400)"
          stroke="currentColor"
          strokeWidth="0.75"
        />
      </svg>

      {/* Theme toggle */}
      <button
        type="button"
        onClick={onToggleTheme}
        className="absolute right-5 top-5 flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--sb-border)] bg-[var(--sb-surface)] text-[var(--sb-ink-secondary)] hover:border-[var(--sb-accent)]/50 hover:text-[var(--sb-ink)] transition-colors"
        aria-label={theme === 'dark' ? 'Switch to sea-glass light mode' : 'Switch to observatory mode'}
        title={theme === 'dark' ? 'Sea-Glass mode' : 'Observatory mode'}
      >
        {theme === 'dark' ? <Sun className="h-4 w-4 text-[var(--sb-accent)]" /> : <Moon className="h-4 w-4 text-[var(--sb-teal)]" />}
      </button>

      {/* Focused single-elevation observatory sign-in card */}
      <main className="relative z-10 w-full max-w-[412px] rounded-2xl border border-[var(--sb-border-strong)] bg-[var(--sb-surface)]/95 backdrop-blur-md p-8 sm:p-10 shadow-[var(--sb-shadow)]">
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-6 flex items-center justify-center">
            <span
              aria-hidden="true"
              className="absolute h-20 w-20 rounded-full border border-[var(--sb-accent)]/30"
            />
            <BrandMark size={56} className="relative rounded-xl" />
          </div>

          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--sb-ink)] [text-wrap:balance]">
            Welcome to STELLABYTE Y1
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[var(--sb-ink-muted)]">
            Sign in with Google to open your private observatory of conversations and custom prompts.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-400/35 bg-red-500/12 px-3.5 py-2.5 text-left text-xs leading-relaxed text-red-700 dark:text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500 dark:text-red-300" />
            <span className="flex-1 break-words">{error}</span>
            <button
              type="button"
              onClick={onDismissError}
              className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <button
          type="button"
          onClick={onSignIn}
          disabled={signingIn}
          className="mt-7 flex h-11 w-full items-center justify-center gap-3 rounded-xl bg-[var(--sb-accent)] px-4 text-sm font-semibold text-[var(--sb-accent-ink)] hover:bg-[var(--sb-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sb-teal)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sb-surface)] disabled:opacity-60 transition-colors whitespace-nowrap"
        >
          {signingIn ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4.01-3.1Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.76 0 3.34.6 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75Z"
                />
              </svg>
            </span>
          )}
          <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
        </button>

        <p className="mt-6 text-center text-[11px] leading-relaxed text-[var(--sb-ink-muted)]">
          Private to your account · Real-time web enabled
        </p>
      </main>
    </div>
  );
}
