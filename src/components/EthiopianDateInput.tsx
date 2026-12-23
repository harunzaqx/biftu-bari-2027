import React, {useEffect, useMemo, useState} from 'react';
import {Calendar, Check, X} from 'lucide-react';
import type {AcademicCalendarEvent} from '../types/school';
import {
  ETHIOPIAN_MONTHS,
  ecToGc,
  formatEcDdMmYyyy,
  gcToEc,
  getEthiopianHolidayForEc,
  getEthiopianHolidayForIso,
  getEthiopianMonthDays,
  isEthiopianLeapYear,
  parseEcDdMmYyyy,
} from '../utils/ethiopianDate';

interface EthiopianDateInputProps {
  /** Canonical Gregorian ISO date string: YYYY-MM-DD (or empty string). */
  value: string;
  /** Emits canonical ISO YYYY-MM-DD (and optional E.C. DD/MM/YYYY string). */
  onChange: (isoDate: string, ecDdMmYyyy?: string) => void;
  label?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  minEcYear?: number;
  maxEcYear?: number;
  helperText?: string;
  placeholder?: string;
  calendarEvents?: AcademicCalendarEvent[];
}

type PickerTab = 'year' | 'month' | 'day';

function isoToValidDate(iso: string): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) return null;
  const [y, m, d] = iso.trim().split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatGcReadable(dt: Date): string {
  return `${dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })} G.C.`;
}

export const EthiopianDateInput: React.FC<EthiopianDateInputProps> = ({
  value,
  onChange,
  label,
  id,
  required,
  disabled,
  className = '',
  minEcYear = 1950,
  maxEcYear = 2035,
  helperText,
  placeholder = 'DD/MM/YYYY (E.C.)',
  calendarEvents,
}) => {
  const initialEc = useMemo(() => {
    const dt = isoToValidDate(value);
    return dt ? gcToEc(dt) : null;
  }, [value]);

  const [raw, setRaw] = useState<string>(() => (initialEc ? formatEcDdMmYyyy(initialEc) : ''));
  const [error, setError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);

  // Picker state (reset every time sheet closes)
  const todayEc = useMemo(() => gcToEc(new Date()), []);
  const [activeTab, setActiveTab] = useState<PickerTab>('year');
  const [pickYear, setPickYear] = useState(initialEc?.year || todayEc.year);
  const [pickMonth, setPickMonth] = useState(initialEc?.month || todayEc.month);
  const [pickDay, setPickDay] = useState(initialEc?.day || todayEc.day);

  // Sync external value changes when not actively broken
  useEffect(() => {
    const dt = isoToValidDate(value);
    if (dt) {
      const ec = gcToEc(dt);
      setRaw(formatEcDdMmYyyy(ec));
      setError('');
    } else if (!value) {
      setRaw('');
    }
  }, [value]);

  const closeSheet = () => {
    setSheetOpen(false);
    setActiveTab('year');
  };

  const openSheet = () => {
    if (disabled) return;
    const base = initialEc || todayEc;
    setPickYear(Math.min(maxEcYear, Math.max(minEcYear, base.year)));
    setPickMonth(base.month);
    const maxD = getEthiopianMonthDays(base.year, base.month);
    setPickDay(Math.min(maxD, Math.max(1, base.day)));
    setActiveTab('year');
    setSheetOpen(true);
  };

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = maxEcYear; y >= minEcYear; y -= 1) {
      list.push(y);
    }
    return list;
  }, [minEcYear, maxEcYear]);

  const daysInSelectedMonth = getEthiopianMonthDays(pickYear, pickMonth);
  const clampedDay = Math.min(pickDay, daysInSelectedMonth);
  const previewGc = useMemo(() => ecToGc(pickYear, pickMonth, clampedDay), [pickYear, pickMonth, clampedDay]);

  const syncedGcLabel = useMemo(() => {
    const dt = isoToValidDate(value);
    return dt ? formatGcReadable(dt) : null;
  }, [value]);

  const valueHoliday = useMemo(
    () => (value ? getEthiopianHolidayForIso(value, calendarEvents) : null),
    [value, calendarEvents],
  );
  const previewHoliday = useMemo(
    () => getEthiopianHolidayForEc(pickYear, pickMonth, clampedDay, calendarEvents),
    [pickYear, pickMonth, clampedDay, calendarEvents],
  );

  const handleRawChange = (nextRaw: string) => {
    setRaw(nextRaw);
    setError('');
    if (nextRaw.trim() === '') {
      onChange('', '');
      return;
    }
    const parsed = parseEcDdMmYyyy(nextRaw);
    if (parsed.valid && parsed.isoDate && parsed.year && parsed.month && parsed.day) {
      onChange(parsed.isoDate, formatEcDdMmYyyy({year: parsed.year, month: parsed.month, day: parsed.day}));
    }
  };

  const handleBlur = () => {
    if (raw.trim() === '') {
      setError(required ? 'Date (E.C.) is required.' : '');
      return;
    }
    const parsed = parseEcDdMmYyyy(raw);
    if (!parsed.valid) {
      setError(parsed.error || 'Invalid Ethiopian date.');
      return;
    }
    if (parsed.year && parsed.month && parsed.day && parsed.isoDate) {
      const normalized = formatEcDdMmYyyy({year: parsed.year, month: parsed.month, day: parsed.day});
      setRaw(normalized);
      setError('');
      onChange(parsed.isoDate, normalized);
    }
  };

  const confirmPicker = () => {
    const ecStr = formatEcDdMmYyyy({year: pickYear, month: pickMonth, day: clampedDay});
    const iso = `${previewGc.getFullYear()}-${String(previewGc.getMonth() + 1).padStart(2, '0')}-${String(previewGc.getDate()).padStart(2, '0')}`;
    setRaw(ecStr);
    setError('');
    onChange(iso, ecStr);
    closeSheet();
  };

  return (
    <div className={`space-y-1 scroll-mt-28 ${className}`}>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium">
          {label} {required && <span style={{color: 'var(--status-danger-text)'}}>*</span>}
        </label>
      )}
      <div className="relative flex items-center">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={raw}
          onChange={(e) => handleRawChange(e.target.value)}
          onBlur={handleBlur}
          placeholder={placeholder}
          className="bb-input w-full pr-12 text-[16px] tabular-data placeholder:italic placeholder:text-slate-400"
          aria-invalid={Boolean(error)}
        />
        <button
          type="button"
          onClick={openSheet}
          disabled={disabled}
          aria-label="Open Ethiopian Calendar picker"
          title="Pick Ethiopian Calendar (E.C.) date"
          className="absolute right-0.5 min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)] disabled:opacity-40"
          style={{color: '#0B2545'}}
        >
          <Calendar className="w-4 h-4" />
        </button>
      </div>
      {error ? (
        <p className="text-[11px] font-medium" style={{color: 'var(--status-danger-text)'}}>
          {error}
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]" style={{color: 'var(--text-muted)'}}>
          <span className="tabular-data">
            {syncedGcLabel ? `Gregorian: ${syncedGcLabel}` : helperText || 'Ethiopian Calendar (E.C.) • DD/MM/YYYY'}
          </span>
          {valueHoliday && (
            <span
              className="px-1.5 py-0.5 rounded border text-[10px] font-bold"
              style={{
                backgroundColor: 'var(--status-warning-bg)',
                borderColor: 'var(--status-warning-border)',
                color: 'var(--status-warning-text)',
              }}
            >
              {valueHoliday.shortLabel}
            </span>
          )}
        </div>
      )}

      {sheetOpen && (
        <div
          className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Ethiopian Calendar Picker"
          onClick={closeSheet}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl bg-white text-slate-900 flex flex-col max-h-[85dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Navy & Gold Header with live paired E.C. ⇄ G.C. preview */}
            <div className="px-4 py-3.5 text-white flex items-start justify-between gap-3" style={{backgroundColor: '#0B2545'}}>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-wider font-semibold" style={{color: '#D99B26'}}>
                  Ethiopian Calendar (E.C.)
                </div>
                <div className="text-base font-bold tabular-data mt-0.5 truncate">
                  {ETHIOPIAN_MONTHS[pickMonth - 1]} {clampedDay}, {pickYear} E.C.
                </div>
                <div className="text-xs text-slate-200 tabular-data">
                  ⇄ {formatGcReadable(previewGc)}
                </div>
                {previewHoliday && (
                  <div className="mt-1 inline-flex items-center px-2 py-0.5 rounded bg-amber-400/20 border border-amber-300/50 text-[11px] font-bold text-amber-200">
                    Holiday: {previewHoliday.title}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={closeSheet}
                aria-label="Close calendar picker"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-white shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Auto-advancing Year -> Month -> Day tabs */}
            <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50">
              {(
                [
                  {id: 'year', label: `Year: ${pickYear}`},
                  {id: 'month', label: `Month: ${pickMonth}`},
                  {id: 'day', label: `Day: ${clampedDay}`},
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className="min-h-[44px] px-2 text-xs font-bold tabular-data border-b-2 transition-colors"
                  style={
                    activeTab === t.id
                      ? {borderColor: '#D99B26', color: '#0B2545', backgroundColor: '#FFFFFF'}
                      : {borderColor: 'transparent', color: '#64748B'}
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-3.5">
              {activeTab === 'year' && (
                <div className="grid grid-cols-4 gap-2">
                  {years.map((y) => {
                    const selected = y === pickYear;
                    return (
                      <button
                        key={y}
                        type="button"
                        onClick={() => {
                          setPickYear(y);
                          setPickDay((prev) => Math.min(prev, getEthiopianMonthDays(y, pickMonth)));
                          setActiveTab('month');
                        }}
                        className="min-h-[44px] rounded-xl text-sm font-semibold tabular-data border transition-colors"
                        style={
                          selected
                            ? {backgroundColor: '#0B2545', color: '#FFFFFF', borderColor: '#0B2545'}
                            : {backgroundColor: '#F8FAFC', color: '#0F172A', borderColor: '#E2E8F0'}
                        }
                      >
                        {y}
                      </button>
                    );
                  })}
                </div>
              )}

              {activeTab === 'month' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ETHIOPIAN_MONTHS.map((name, idx) => {
                    const mNum = idx + 1;
                    const selected = mNum === pickMonth;
                    const daysCount = getEthiopianMonthDays(pickYear, mNum);
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => {
                          setPickMonth(mNum);
                          setPickDay((prev) => Math.min(prev, getEthiopianMonthDays(pickYear, mNum)));
                          setActiveTab('day');
                        }}
                        className="min-h-[48px] px-2.5 rounded-xl text-left border transition-colors flex flex-col justify-center"
                        style={
                          selected
                            ? {backgroundColor: '#0B2545', color: '#FFFFFF', borderColor: '#0B2545'}
                            : {backgroundColor: '#F8FAFC', color: '#0F172A', borderColor: '#E2E8F0'}
                        }
                      >
                        <span className="text-xs font-bold leading-tight">{mNum}. {name}</span>
                        <span className="text-[10px] opacity-80 tabular-data">
                          {daysCount} days{mNum === 13 && isEthiopianLeapYear(pickYear) ? ' (Leap)' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeTab === 'day' && (
                <div className="space-y-3">
                  <div className="text-xs text-slate-500 font-medium text-center">
                    {ETHIOPIAN_MONTHS[pickMonth - 1]} {pickYear} E.C. · {daysInSelectedMonth} days
                  </div>
                  <div className="grid grid-cols-6 gap-2">
                    {Array.from({length: daysInSelectedMonth}, (_, i) => i + 1).map((d) => {
                      const selected = d === clampedDay;
                      const dayHoliday = getEthiopianHolidayForEc(
                        pickYear,
                        pickMonth,
                        d,
                        calendarEvents,
                      );
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setPickDay(d)}
                          title={dayHoliday ? `Holiday: ${dayHoliday.title}` : undefined}
                          className="relative min-h-[44px] rounded-xl text-sm font-bold tabular-data border transition-colors flex flex-col items-center justify-center"
                          style={
                            selected
                              ? {backgroundColor: '#0B2545', color: '#D99B26', borderColor: '#0B2545'}
                              : dayHoliday
                                ? {backgroundColor: '#FFFBEB', color: '#92400E', borderColor: '#F59E0B'}
                                : {backgroundColor: '#F8FAFC', color: '#0F172A', borderColor: '#E2E8F0'}
                          }
                        >
                          <span>{d}</span>
                          {dayHoliday && (
                            <span
                              className="w-1.5 h-1.5 rounded-full mt-0.5"
                              style={{backgroundColor: selected ? '#D99B26' : '#D97706'}}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {previewHoliday && (
                    <div className="p-2 rounded-lg border text-xs font-semibold text-center bg-amber-50 border-amber-300 text-amber-900">
                      {previewHoliday.title} — Non-School Holiday
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="p-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const t = gcToEc(new Date());
                  setPickYear(Math.min(maxEcYear, Math.max(minEcYear, t.year)));
                  setPickMonth(t.month);
                  setPickDay(t.day);
                }}
                className="min-h-[44px] px-3 rounded-xl text-xs font-bold border border-slate-300 bg-white text-slate-700"
              >
                Today (E.C.)
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeSheet}
                  className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmPicker}
                  className="min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 text-white"
                  style={{backgroundColor: '#0B2545'}}
                >
                  <Check className="w-4 h-4" style={{color: '#D99B26'}} />
                  <span>Apply Date</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
