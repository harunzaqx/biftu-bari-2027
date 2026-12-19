import React, {useRef} from 'react';
import {Search, X} from 'lucide-react';

export interface SearchBoxProps {
  /** Deterministic key for the inner <input> so React never remounts it while filtering. */
  stableKey: string;
  value: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  placeholder?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  /** Optional external ref to control focus from parent modals/shortcuts. */
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** Sibling action controls (Scan QR Code, Sort, Filter, Reset Search, Close) rendered OUTSIDE the bordered search shell. */
  actions?: React.ReactNode;
  className?: string;
  shellClassName?: string;
}

/**
 * Shared non-overlapping search control built strictly from [data-theme] CSS tokens.
 * - Zero position:absolute icons inside the bordered shell.
 * - Bare 16px <input type="search"> with native WebKit cancel button hidden.
 * - Clear (×) button rendered inside the flex row only when non-empty and refocuses the input.
 * - Sibling actions sit outside the bordered shell in the responsive outer wrapper.
 */
export const SearchBox: React.FC<SearchBoxProps> = ({
  stableKey,
  value,
  onChange,
  onClear,
  onKeyDown,
  placeholder = 'Search...',
  ariaLabel,
  autoFocus = false,
  inputRef,
  actions,
  className = '',
  shellClassName = '',
}) => {
  const internalRef = useRef<HTMLInputElement | null>(null);
  const activeRef = inputRef ?? internalRef;

  const handleClear = () => {
    onChange('');
    onClear?.();
    activeRef.current?.focus();
  };

  return (
    <div
      className={`flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0 w-full ${className}`.trim()}
    >
      <div
        className={`flex items-center gap-2 flex-1 min-w-[180px] min-h-[44px] w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 focus-within:ring-2 focus-within:ring-[var(--brand-accent)] ${shellClassName}`.trim()}
      >
        <Search
          className="w-4 h-4 shrink-0 pointer-events-none text-[var(--text-secondary)]"
          aria-hidden="true"
        />
        <input
          key={stableKey}
          ref={activeRef}
          type="search"
          autoComplete="off"
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel ?? placeholder}
          className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] leading-normal text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
        />
        {value.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            className="shrink-0 h-9 w-9 inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--brand-soft)] transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {actions}
    </div>
  );
};

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const HighlightText: React.FC<{text: string; query: string}> = ({text, query}) => {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex);
  if (tokens.length === 0) return <>{text}</>;
  const regex = new RegExp(`(${tokens.join('|')})`, 'gi');
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={idx}
            className="rounded px-0.5 font-semibold bg-[var(--brand-soft)] text-[var(--brand-primary)]"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        ),
      )}
    </>
  );
};
