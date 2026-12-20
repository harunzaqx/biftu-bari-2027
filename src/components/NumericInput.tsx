import React, {forwardRef, useImperativeHandle, useRef, useState} from 'react';

export type NumericInputMode = 'numeric' | 'decimal' | 'tel';

export function sanitizeNumericDraft(raw: string, mode: NumericInputMode): string {
  if (mode === 'decimal') {
    const stripped = raw.replace(/[^0-9.]/g, '');
    const firstDot = stripped.indexOf('.');
    if (firstDot === -1) return stripped;
    return `${stripped.slice(0, firstDot + 1)}${stripped.slice(firstDot + 1).replace(/\./g, '')}`;
  }
  if (mode === 'tel') {
    return raw.replace(/[^\d+\s()-]/g, '');
  }
  return raw.replace(/\D/g, '');
}

export function clampNumericValue(val: number, min?: number, max?: number): number {
  let out = val;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

export function resolveBoundedNumber(
  raw: string | number,
  options: {
    min?: number;
    max?: number;
    defaultValue?: number;
    allowDecimal?: boolean;
  },
): {
  value: number;
  adjusted: boolean;
  wasEmptyOrInvalid: boolean;
} {
  const {min, max, defaultValue, allowDecimal = false} = options;
  const str = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : raw.trim();
  const parsed =
    str === '' || str === '.' || str === '-' || str === '-.'
      ? Number.NaN
      : allowDecimal
        ? parseFloat(str)
        : parseInt(str, 10);

  if (Number.isNaN(parsed) || !Number.isFinite(parsed)) {
    const fallback = clampNumericValue(defaultValue ?? min ?? 0, min, max);
    return {value: fallback, adjusted: true, wasEmptyOrInvalid: true};
  }

  const clamped = clampNumericValue(parsed, min, max);
  return {
    value: clamped,
    adjusted: clamped !== parsed,
    wasEmptyOrInvalid: false,
  };
}

function toDisplayString(value: number | string | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  return value;
}

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'defaultValue' | 'onChange' | 'inputMode'
  > {
  value: number | string;
  /** Fires on every keystroke with raw sanitized string (never coerces "" to 0 or 1). */
  onRawChange?: (raw: string) => void;
  /** Fires strictly on blur or Enter submit with parsed & clamped number. */
  onCommitNumber?: (val: number) => void;
  /** Fires strictly on blur or Enter submit with finalized string value. */
  onCommitString?: (val: string) => void;
  /** Mobile virtual keyboard mode: 'numeric' | 'decimal' | 'tel'. Default: 'numeric'. */
  inputMode?: NumericInputMode;
  min?: number;
  max?: number;
  /** Fallback number when blurred or submitted empty/invalid (ignored when allowEmpty is true). */
  defaultValue?: number;
  /** When true, keeps "" cleanly empty after blur instead of coercing to defaultValue/min. */
  allowEmpty?: boolean;
  /** Optional custom keystroke sanitizer (e.g. phone/FIN/FAN/DD-MM-YYYY formatters). */
  sanitize?: (raw: string) => string;
  /** Callback when blur/submit validation adjusts an out-of-range or invalid entry. */
  onValidationError?: (message: string | null) => void;
  fieldLabel?: string;
  /** Commit pending draft when Enter is pressed before form submission. Default: true. */
  commitOnEnter?: boolean;
}

/**
 * Shared mobile-safe numeric input:
 * - Always renders type="text" + inputMode + 16px text to prevent browser spinner/snapping and mobile auto-zoom.
 * - Preserves raw string draft while focused so deleting 0, 1, or last digit leaves "" cleanly.
 * - Auto-selects existing text on focus/tap with a one-shot pointer guard for mobile Chrome,
 *   while preserving normal cursor placement & Backspace editing on subsequent taps.
 * - Parses, validates min/max bounds, and falls back strictly on onBlur / submit.
 */
export const NumericInput = forwardRef<HTMLInputElement, NumericInputProps>(
  (
    {
      value,
      onRawChange,
      onCommitNumber,
      onCommitString,
      inputMode = 'numeric',
      min,
      max,
      defaultValue,
      allowEmpty = false,
      sanitize,
      onValidationError,
      fieldLabel,
      commitOnEnter = true,
      className = '',
      onFocus,
      onBlur,
      onMouseUp,
      onTouchEnd,
      onKeyDown,
      disabled,
      ...rest
    },
    forwardedRef,
  ) => {
    const innerRef = useRef<HTMLInputElement | null>(null);
    useImperativeHandle(forwardedRef, () => innerRef.current as HTMLInputElement);

    const [focused, setFocused] = useState(false);
    const [draft, setDraft] = useState<string>(() => toDisplayString(value));
    const pointerSelectPendingRef = useRef(false);

    const displayValue = focused ? draft : toDisplayString(value);

    const selectAllInElement = (el: HTMLInputElement | null) => {
      if (!el || disabled) return;
      try {
        const len = el.value.length;
        if (len > 0 && document.activeElement === el) {
          el.select();
          el.setSelectionRange?.(0, len);
        }
      } catch {
        // Ignore selection errors on unsupported states
      }
    };

    const commitRawDraft = (rawText: string) => {
      const trimmed = rawText.trim();

      if (sanitize && !onCommitNumber) {
        onValidationError?.(null);
        onCommitString?.(trimmed);
        return;
      }

      if (allowEmpty && (trimmed === '' || trimmed === '.')) {
        onValidationError?.(null);
        setDraft('');
        onRawChange?.('');
        onCommitString?.('');
        return;
      }

      const allowDecimal = inputMode === 'decimal';
      const resolved = resolveBoundedNumber(trimmed, {
        min,
        max,
        defaultValue,
        allowDecimal,
      });

      if (resolved.wasEmptyOrInvalid && trimmed !== '') {
        onValidationError?.(
          `${fieldLabel || 'Value'} must be a valid number${
            min !== undefined && max !== undefined ? ` (${min}–${max})` : ''
          }; restored to ${resolved.value}.`,
        );
      } else if (resolved.adjusted && !resolved.wasEmptyOrInvalid) {
        onValidationError?.(
          `${fieldLabel || 'Value'} must be between ${min ?? '-∞'} and ${max ?? '∞'}; adjusted to ${resolved.value}.`,
        );
      } else {
        onValidationError?.(null);
      }

      const finalStr = String(resolved.value);
      setDraft(finalStr);
      onRawChange?.(finalStr);
      onCommitNumber?.(resolved.value);
      onCommitString?.(finalStr);
    };

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      const initialStr = toDisplayString(value);
      setFocused(true);
      setDraft(initialStr);
      pointerSelectPendingRef.current = initialStr.length > 0;

      const el = e.currentTarget;
      selectAllInElement(el);
      window.requestAnimationFrame(() => selectAllInElement(el));

      onFocus?.(e);
    };

    const handleMouseUp = (e: React.MouseEvent<HTMLInputElement>) => {
      if (pointerSelectPendingRef.current) {
        pointerSelectPendingRef.current = false;
        const el = e.currentTarget;
        if (el.value.length > 0) {
          e.preventDefault();
          selectAllInElement(el);
        }
      }
      onMouseUp?.(e);
    };

    const handleTouchEnd = (e: React.TouchEvent<HTMLInputElement>) => {
      if (pointerSelectPendingRef.current) {
        pointerSelectPendingRef.current = false;
        const el = e.currentTarget;
        if (el.value.length > 0) {
          window.requestAnimationFrame(() => selectAllInElement(el));
        }
      }
      onTouchEnd?.(e);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta') {
        pointerSelectPendingRef.current = false;
      }
      if (e.key === 'Enter' && commitOnEnter) {
        commitRawDraft(draft);
      }
      onKeyDown?.(e);
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      pointerSelectPendingRef.current = false;
      const raw = e.target.value;
      const cleaned = sanitize ? sanitize(raw) : sanitizeNumericDraft(raw, inputMode);
      setDraft(cleaned);
      onValidationError?.(null);
      onRawChange?.(cleaned);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      pointerSelectPendingRef.current = false;
      setFocused(false);
      commitRawDraft(draft);
      onBlur?.(e);
    };

    return (
      <input
        {...rest}
        ref={innerRef}
        type="text"
        inputMode={inputMode}
        disabled={disabled}
        value={displayValue}
        onFocus={handleFocus}
        onMouseUp={handleMouseUp}
        onTouchEnd={handleTouchEnd}
        onKeyDown={handleKeyDown}
        onChange={handleChange}
        onBlur={handleBlur}
        className={`text-[16px] ${className}`.trim()}
      />
    );
  },
);

NumericInput.displayName = 'NumericInput';
