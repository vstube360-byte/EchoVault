import React from 'react';

export type SidebarTab = 'library' | 'lyrics' | 'queue';

export function formatTotalDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0m';
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs < 10 ? '0' : ''}${secs}s`;
  return `${secs}s`;
}

export const EchoVaultMark: React.FC<{ className?: string }> = ({ className = 'h-7 w-7' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="16" fill="var(--ev-elevated)" />
    <rect
      x="2"
      y="2"
      width="60"
      height="60"
      rx="14"
      stroke="var(--ev-accent)"
      strokeOpacity="0.35"
      strokeWidth="1.5"
    />
    <path
      d="M16 43V31C16 22.163 23.163 15 32 15C40.837 15 48 22.163 48 31V43"
      stroke="var(--ev-accent)"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
    <path
      d="M22.5 43V31.5C22.5 26.253 26.753 22 32 22C37.247 22 41.5 26.253 41.5 31.5V43"
      stroke="var(--ev-text)"
      strokeOpacity="0.9"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <rect x="30" y="30" width="4" height="13" rx="2" fill="var(--ev-accent)" />
    <path
      d="M13 48H51"
      stroke="var(--ev-text)"
      strokeOpacity="0.28"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
  </svg>
);
