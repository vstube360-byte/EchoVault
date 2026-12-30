import React from 'react';

interface ToggleRowProps {
  title: string;
  description: string;
  checked: boolean;
  srLabel: string;
  onToggle: () => void;
}

export const ToggleRow: React.FC<ToggleRowProps> = ({
  title,
  description,
  checked,
  srLabel,
  onToggle,
}) => (
  <div className="flex items-center justify-between gap-4 rounded-xl border border-ev-border bg-ev-bg/40 px-4 py-3">
    <div className="min-w-0">
      <div className="text-sm font-medium text-ev-text">{title}</div>
      <p className="mt-0.5 text-xs text-ev-muted">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
        checked ? 'bg-ev-accent' : 'border border-ev-border bg-ev-hover'
      }`}
    >
      <span className="sr-only">{srLabel}</span>
      <span
        className={`inline-block h-5 w-5 transform rounded-full shadow transition-transform ${
          checked ? 'translate-x-6 bg-ev-on-accent' : 'translate-x-1 bg-ev-muted'
        }`}
      />
    </button>
  </div>
);
