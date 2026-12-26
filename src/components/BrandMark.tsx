import { useState } from 'react';
import { STELLABYE_EMBLEM_URL } from '../lib/presets.ts';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 32, className = '' }: BrandMarkProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      style={{ width: size, height: size }}
      className={`relative shrink-0 overflow-hidden rounded-lg bg-[#0A151A] border border-[var(--sb-accent)]/35 flex items-center justify-center ${className}`}
    >
      {!failed ? (
        <img
          src={STELLABYE_EMBLEM_URL}
          alt="STELLABYTE Y1 emblem"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <svg
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
          className="h-[72%] w-[72%] text-[#E09F5A]"
        >
          <circle cx="16" cy="16" r="12" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
          <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(-40 16 16)" stroke="#5CC8C2" strokeWidth="1.2" opacity="0.85" />
          <path d="M16 7L17.9 14.1L25 16L17.9 17.9L16 25L14.1 17.9L7 16L14.1 14.1L16 7Z" fill="currentColor" />
        </svg>
      )}
    </div>
  );
}
