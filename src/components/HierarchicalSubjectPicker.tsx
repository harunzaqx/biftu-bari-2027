import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Check, ChevronRight, Plus, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  curriculumGroupsToScopes,
  deriveGradesAndStreamFromGroups,
  getCurriculumGroupForFolder,
  getCurriculumGroupLabel,
  subjectAppliesToFolder,
} from '../data/subjectPresets';
import type {ClassFolder, CurriculumGroup, Subject} from '../types/school';
import {
  canonicalizeSubjectName,
  normalizeSubjectBaseKey,
  stripSubjectCodeSuffix,
} from '../utils/subjectDeduplication';

const GROUP_ORDER: CurriculumGroup[] = ['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL'];
const SUFFIX_PATTERN = /[-_]\d+\b/;

export interface HierarchicalSubjectPickerProps {
  /** Currently selected subject ID (or 'homeroom' when includeHomeroomOption is enabled). */
  value: string;
  /** Callback when a subject (or 'homeroom') is selected or newly created & auto-selected. */
  onChange: (subjectId: string) => void;
  /** Active class folder used to filter the single centralized subject store. */
  activeFolder?: ClassFolder | null;
  /** Optional list of allowed subjects (e.g., Teacher RBAC-scoped list). Defaults to snapshot.subjects. */
  availableSubjects?: Subject[];
  /** Optional key that resets the accordion back to collapsed (>) when changed. */
  resetKey?: string;
  /** Include a "Homeroom Daily" row above subject groups (used in AttendanceView). */
  includeHomeroomOption?: boolean;
  /** Optional label for the homeroom option. */
  homeroomLabel?: string;
  /** When true, show all 3 curriculum groups instead of only the active folder's group. */
  showAllGroups?: boolean;
  /** Accessible label for the trigger button. */
  ariaLabel?: string;
  /** Disable opening/selecting. */
  disabled?: boolean;
  /** Optional placeholder when no subject is selected. */
  placeholder?: string;
}

export const HierarchicalSubjectPicker: React.FC<HierarchicalSubjectPickerProps> = ({
  value,
  onChange,
  activeFolder,
  availableSubjects,
  resetKey,
  includeHomeroomOption = false,
  homeroomLabel = 'Homeroom Daily',
  showAllGroups = false,
  ariaLabel = 'Select subject',
  disabled = false,
  placeholder = 'Select subject',
}) => {
  const {snapshot, isAdmin, upsertSubject} = useSchool();
  const containerRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  // Every group starts collapsed (>) and resets to collapsed on view/section change
  const [expandedGroups, setExpandedGroups] = useState<Partial<Record<CurriculumGroup, boolean>>>({});
  const [addingInGroup, setAddingInGroup] = useState<CurriculumGroup | null>(null);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [addScope, setAddScope] = useState<'group' | 'section'>('group');
  const [addError, setAddError] = useState('');

  // Auto-reset back to collapsed (>) when switching sections/keys or unmounting
  useEffect(() => {
    setOpen(false);
    setExpandedGroups({});
    setAddingInGroup(null);
    setAddError('');
    setNewName('');
    setNewCode('');
  }, [activeFolder?.id, resetKey]);

  useEffect(() => {
    return () => {
      setOpen(false);
      setExpandedGroups({});
      setAddingInGroup(null);
    };
  }, []);

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setExpandedGroups({});
        setAddingInGroup(null);
        setAddError('');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setExpandedGroups({});
        setAddingInGroup(null);
        setAddError('');
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const sourceSubjects = useMemo(() => {
    const raw = (availableSubjects ?? snapshot.subjects).filter((s) => s.status !== 'archived');
    const seen = new Set<string>();
    const out: Subject[] = [];
    for (const s of raw) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
    return out;
  }, [availableSubjects, snapshot.subjects]);

  const activeFolderGroup: CurriculumGroup | null = activeFolder
    ? getCurriculumGroupForFolder(activeFolder.grade, activeFolder.stream)
    : null;

  const visibleGroups = useMemo<CurriculumGroup[]>(() => {
    if (showAllGroups || !activeFolderGroup) return GROUP_ORDER;
    return [activeFolderGroup];
  }, [showAllGroups, activeFolderGroup]);

  const subjectsByGroup = useMemo(() => {
    const map: Record<CurriculumGroup, Subject[]> = {
      G9_10: [],
      G11_12_NATURAL: [],
      G11_12_SOCIAL: [],
    };
    for (const group of visibleGroups) {
      const list = sourceSubjects.filter((s) => {
        if (activeFolder && !showAllGroups) {
          return subjectAppliesToFolder(s, activeFolder.grade, activeFolder.stream, activeFolder.id);
        }
        if (Array.isArray(s.curriculumGroups) && s.curriculumGroups.length > 0) {
          return s.curriculumGroups.includes(group);
        }
        return false;
      });
      list.sort((a, b) => a.name.localeCompare(b.name));
      map[group] = list;
    }
    return map;
  }, [visibleGroups, sourceSubjects, activeFolder, showAllGroups]);

  const selectedSubject = useMemo(
    () => sourceSubjects.find((s) => s.id === value) || snapshot.subjects.find((s) => s.id === value),
    [sourceSubjects, snapshot.subjects, value],
  );

  const formatDisplay = (sub: Subject) => {
    const cleanCode = stripSubjectCodeSuffix(sub.code) || sub.code;
    return `${sub.name} (${cleanCode})`;
  };

  const triggerLabel =
    includeHomeroomOption && value === 'homeroom'
      ? homeroomLabel
      : selectedSubject
        ? formatDisplay(selectedSubject)
        : placeholder;

  const toggleGroup = (group: CurriculumGroup) => {
    setExpandedGroups((prev) => {
      const nextOpen = !prev[group];
      if (!nextOpen && addingInGroup === group) {
        setAddingInGroup(null);
        setAddError('');
      }
      return {...prev, [group]: nextOpen};
    });
  };

  const handleSelect = (id: string) => {
    onChange(id);
    setOpen(false);
    setExpandedGroups({});
    setAddingInGroup(null);
    setAddError('');
  };

  const handleInlineAdd = (e: React.FormEvent, group: CurriculumGroup) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isAdmin) return;

    const rawName = newName.trim();
    const rawCode = newCode.trim().toUpperCase();

    if (rawName.length < 2) {
      setAddError('Enter a subject name (at least 2 characters).');
      return;
    }
    if (!rawCode) {
      setAddError('Enter a short base subject code (e.g., ART).');
      return;
    }
    if (SUFFIX_PATTERN.test(rawCode) || SUFFIX_PATTERN.test(rawName)) {
      setAddError('Do not add grade suffixes like -9, -10, -11, or -12.');
      return;
    }

    const cleanCode = stripSubjectCodeSuffix(rawCode).replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 2 || cleanCode.length > 8) {
      setAddError('Base code must be 2–8 letters or digits.');
      return;
    }

    const normalizedName = normalizeSubjectBaseKey(rawName);
    const existing = snapshot.subjects.find(
      (s) =>
        normalizeSubjectBaseKey(s.name) === normalizedName ||
        stripSubjectCodeSuffix(s.code) === cleanCode ||
        stripSubjectCodeSuffix(s.id) === cleanCode,
    );

    const useSectionOnly = addScope === 'section' && Boolean(activeFolder);

    if (existing) {
      const alreadyInSection = activeFolder
        ? subjectAppliesToFolder(existing, activeFolder.grade, activeFolder.stream, activeFolder.id)
        : false;
      const alreadyInGroup = Boolean(existing.curriculumGroups?.includes(group));

      if ((useSectionOnly && alreadyInSection) || (!useSectionOnly && alreadyInGroup && existing.status !== 'archived')) {
        setAddError(`"${existing.name} (${stripSubjectCodeSuffix(existing.code)})" already exists here.`);
        return;
      }

      // Attach existing canonical subject record to this group or section instead of cloning
      const nextGroups = useSectionOnly
        ? existing.curriculumGroups || []
        : Array.from(new Set<CurriculumGroup>([...(existing.curriculumGroups || []), group]));
      const nextIncluded = useSectionOnly && activeFolder
        ? Array.from(new Set([...(existing.includedSectionIds || []), activeFolder.id]))
        : existing.includedSectionIds || [];
      const nextExcluded =
        activeFolder
          ? (existing.excludedSectionIds || []).filter((id) => id !== activeFolder.id)
          : existing.excludedSectionIds || [];
      const {grades, stream} = deriveGradesAndStreamFromGroups(
        nextGroups.length > 0 ? nextGroups : [group],
      );

      const saved = upsertSubject({
        ...existing,
        code: stripSubjectCodeSuffix(existing.code) || cleanCode,
        curriculumGroups: nextGroups,
        applicableScopes: curriculumGroupsToScopes(nextGroups),
        includedSectionIds: nextIncluded,
        excludedSectionIds: nextExcluded,
        grades,
        stream,
        status: 'active',
      });

      setNewName('');
      setNewCode('');
      setAddError('');
      setAddingInGroup(null);
      handleSelect(saved.id);
      return;
    }

    const displayName = canonicalizeSubjectName(rawName);
    const nextGroups: CurriculumGroup[] = useSectionOnly ? [] : [group];
    const {grades, stream} = deriveGradesAndStreamFromGroups([group]);

    const saved = upsertSubject({
      id: cleanCode,
      code: cleanCode,
      name: displayName,
      curriculumGroups: nextGroups,
      applicableScopes: curriculumGroupsToScopes(nextGroups),
      includedSectionIds: useSectionOnly && activeFolder ? [activeFolder.id] : [],
      excludedSectionIds: [],
      grades,
      stream,
      weeklyPeriods: 3,
      periodsPerWeekByGroup: useSectionOnly ? {} : {[group]: 3},
      passThreshold: 50,
      assessmentWeights: {continuous: 40, midterm: 20, finalExam: 40},
      status: 'active',
    });

    setNewName('');
    setNewCode('');
    setAddError('');
    setAddingInGroup(null);
    handleSelect(saved.id);
  };

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      {/* Trigger button styled in Biftu Bari navy + gold palette */}
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => {
            if (prev) {
              setExpandedGroups({});
              setAddingInGroup(null);
              setAddError('');
            }
            return !prev;
          });
        }}
        className="w-full min-h-[44px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors focus:outline-none focus:ring-2 disabled:opacity-60"
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: open ? '#D99B26' : 'var(--border-subtle)',
          color: 'var(--text-primary)',
          boxShadow: open ? '0 0 0 2px rgba(217, 155, 38, 0.2)' : undefined,
        }}
      >
        <span className="text-sm font-medium truncate min-w-0 flex-1">
          {triggerLabel}
        </span>
        <ChevronRight
          className={`w-4 h-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
            open ? 'rotate-90' : ''
          }`}
          style={{color: open ? '#D99B26' : 'var(--text-secondary)'}}
        />
      </button>

      {/* Hierarchical Accordion Panel */}
      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="mt-1.5 w-full sm:absolute sm:left-0 sm:right-0 sm:min-w-[260px] z-40 rounded-2xl border shadow-lg overflow-hidden"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: '#0B2545',
          }}
        >
          <div className="max-h-[65vh] overflow-y-auto divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {includeHomeroomOption && (
              <button
                type="button"
                role="option"
                aria-selected={value === 'homeroom'}
                onClick={() => handleSelect('homeroom')}
                className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-sm font-semibold transition-colors"
                style={{
                  backgroundColor:
                    value === 'homeroom' ? 'rgba(217, 155, 38, 0.14)' : 'var(--surface-card)',
                  color: value === 'homeroom' ? '#0B2545' : 'var(--text-primary)',
                }}
              >
                <span className="truncate">{homeroomLabel}</span>
                <span
                  className="w-5 h-5 rounded-full border flex items-center justify-center shrink-0"
                  style={{
                    borderColor: value === 'homeroom' ? '#D99B26' : 'var(--border-strong)',
                    backgroundColor: value === 'homeroom' ? '#D99B26' : 'transparent',
                  }}
                >
                  {value === 'homeroom' && <Check className="w-3 h-3 text-[#0B2545]" strokeWidth={3} />}
                </span>
              </button>
            )}

            {visibleGroups.map((group) => {
              const isExpanded = Boolean(expandedGroups[group]);
              const items = subjectsByGroup[group] || [];
              const hasActiveChild = items.some((s) => s.id === value);

              return (
                <div key={group} className="min-w-0">
                  {/* Top-level group header */}
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleGroup(group)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors"
                    style={{
                      backgroundColor: isExpanded
                        ? '#0B2545'
                        : hasActiveChild
                          ? 'var(--surface-elevated)'
                          : 'var(--surface-card)',
                      color: isExpanded ? '#FFFFFF' : 'var(--text-primary)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <ChevronRight
                        className={`w-4 h-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                          isExpanded ? 'rotate-90' : ''
                        }`}
                        style={{color: isExpanded || hasActiveChild ? '#D99B26' : 'var(--text-muted)'}}
                      />
                      <span className="text-xs sm:text-sm font-bold truncate">
                        {getCurriculumGroupLabel(group)}
                      </span>
                    </div>
                    <span
                      className="text-[11px] font-semibold tabular-data px-2 py-0.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: isExpanded
                          ? 'rgba(217, 155, 38, 0.22)'
                          : 'var(--surface-elevated)',
                        color: isExpanded ? '#F6D37C' : 'var(--text-muted)',
                      }}
                    >
                      {items.length}
                    </span>
                  </button>

                  {/* Smooth CSS grid-template-rows collapse/expand animation */}
                  <div
                    className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${
                      isExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                    }`}
                  >
                    <div className="overflow-hidden min-h-0">
                      <div
                        className="divide-y"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--surface-elevated)',
                        }}
                      >
                        {items.length === 0 ? (
                          <div
                            className="px-4 py-3 text-xs"
                            style={{color: 'var(--text-muted)'}}
                          >
                            No subjects assigned to this group yet.
                          </div>
                        ) : (
                          items.map((sub) => {
                            const selected = sub.id === value;
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onClick={() => handleSelect(sub.id)}
                                className="w-full min-h-[44px] pl-8 pr-3.5 py-2 flex items-center justify-between gap-2 text-left text-xs sm:text-sm transition-colors"
                                style={{
                                  backgroundColor: selected
                                    ? 'rgba(217, 155, 38, 0.16)'
                                    : 'transparent',
                                  color: 'var(--text-primary)',
                                  borderLeft: selected ? '3px solid #D99B26' : '3px solid transparent',
                                }}
                              >
                                <span
                                  className={`truncate min-w-0 flex-1 ${
                                    selected ? 'font-bold' : 'font-medium'
                                  }`}
                                >
                                  {formatDisplay(sub)}
                                </span>
                                <span
                                  className="w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors"
                                  style={{
                                    borderColor: selected ? '#D99B26' : 'var(--border-strong)',
                                    backgroundColor: selected ? '#D99B26' : 'transparent',
                                  }}
                                >
                                  {selected && (
                                    <Check className="w-3 h-3 text-[#0B2545]" strokeWidth={3} />
                                  )}
                                </span>
                              </button>
                            );
                          })
                        )}

                        {/* Admin-only inline + Add Subject action */}
                        {isAdmin && (
                          <div className="p-2.5" style={{backgroundColor: 'var(--surface-card)'}}>
                            {addingInGroup === group ? (
                              <form
                                onSubmit={(e) => handleInlineAdd(e, group)}
                                className="space-y-2.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className="text-xs font-bold"
                                    style={{color: '#0B2545'}}
                                  >
                                    Add Subject
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAddingInGroup(null);
                                      setAddError('');
                                    }}
                                    aria-label="Cancel add subject"
                                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg"
                                    style={{color: 'var(--text-muted)'}}
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>

                                <div className="grid grid-cols-1 gap-2">
                                  <input
                                    type="text"
                                    value={newName}
                                    onChange={(e) => {
                                      setNewName(e.target.value);
                                      if (addError) setAddError('');
                                    }}
                                    placeholder="e.g., Entrepreneurship"
                                    aria-label="New subject name"
                                    className="bb-input w-full text-[16px]"
                                  />
                                  <input
                                    type="text"
                                    value={newCode}
                                    onChange={(e) => {
                                      setNewCode(e.target.value.toUpperCase());
                                      if (addError) setAddError('');
                                    }}
                                    placeholder="e.g., ENT"
                                    aria-label="New subject base code"
                                    className="bb-input w-full text-[16px] uppercase tabular-data"
                                  />
                                </div>

                                {activeFolder && (
                                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                                    <button
                                      type="button"
                                      onClick={() => setAddScope('section')}
                                      className="min-h-[38px] px-2 rounded-lg border font-semibold transition-colors"
                                      style={
                                        addScope === 'section'
                                          ? {
                                              backgroundColor: '#0B2545',
                                              borderColor: '#0B2545',
                                              color: '#FFFFFF',
                                            }
                                          : {
                                              backgroundColor: 'var(--surface-elevated)',
                                              borderColor: 'var(--border-subtle)',
                                              color: 'var(--text-secondary)',
                                            }
                                      }
                                    >
                                      This section only
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setAddScope('group')}
                                      className="min-h-[38px] px-2 rounded-lg border font-semibold transition-colors"
                                      style={
                                        addScope === 'group'
                                          ? {
                                              backgroundColor: '#0B2545',
                                              borderColor: '#0B2545',
                                              color: '#FFFFFF',
                                            }
                                          : {
                                              backgroundColor: 'var(--surface-elevated)',
                                              borderColor: 'var(--border-subtle)',
                                              color: 'var(--text-secondary)',
                                            }
                                      }
                                    >
                                      Apply to paired group
                                    </button>
                                  </div>
                                )}

                                {addError && (
                                  <p
                                    className="text-xs font-medium"
                                    role="alert"
                                    style={{color: 'var(--status-danger-text)'}}
                                  >
                                    {addError}
                                  </p>
                                )}

                                <button
                                  type="submit"
                                  className="w-full min-h-[44px] rounded-xl text-xs font-bold transition-colors"
                                  style={{
                                    backgroundColor: '#D99B26',
                                    color: '#0B2545',
                                  }}
                                >
                                  Save &amp; Select
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAddingInGroup(group);
                                  setAddScope('group');
                                  setAddError('');
                                }}
                                className="w-full min-h-[44px] px-3 rounded-xl border border-dashed flex items-center justify-center gap-1.5 text-xs font-bold transition-colors hover:bg-[var(--brand-soft)]"
                                style={{
                                  borderColor: '#D99B26',
                                  color: 'var(--text-primary)',
                                }}
                              >
                                <Plus className="w-4 h-4 shrink-0" style={{color: '#D99B26'}} />
                                <span>Add Subject</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
