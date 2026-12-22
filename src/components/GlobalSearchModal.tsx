import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, CloudUpload, Loader2, X} from 'lucide-react';
import {HighlightText, SearchBox} from './SearchBox';
import {deduplicateOutboxItems} from './SelectiveUploadSheet';
import {useSchool} from '../context/SchoolContext';
import type {RouteId} from '../types/school';
import {formatShortTime} from '../utils/ethiopianDate';
import {SETTINGS_SEARCH_INDEX, matchesUniversalQuery} from '../utils/universalSearch';

interface Props {
  onClose: () => void;
}

export const GlobalSearchModal: React.FC<Props> = ({onClose}) => {
  const {
    snapshot,
    visibleStudents,
    visibleFolders,
    isAdmin,
    isSubjectOnlyTeacher,
    isUploading,
    uploadAllLocalDataToCloud,
    navigateAndScrollTo,
  } = useSchool();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 120);
    return () => window.clearTimeout(timer);
  }, [query]);

  const dedupedOutboxCount = useMemo(
    () => deduplicateOutboxItems(snapshot.syncOutbox || []).length,
    [snapshot.syncOutbox],
  );

  const results = useMemo(() => {
    const q = debouncedQuery.trim();
    const items: Array<{
      id: string;
      group: string;
      title: string;
      subtitle: string;
      onSelect: () => void;
    }> = [];

    const navItems: Array<{route: RouteId; label: string; keywords: string; adminOnly?: boolean; hideForSubjectOnly?: boolean}> = [
      {route: 'dashboard', label: 'Dashboard', keywords: 'home overview summary stats'},
      {route: 'students', label: 'Students Directory', keywords: 'roster enroll pending approvals', hideForSubjectOnly: true},
      {route: 'teachers', label: 'Teachers Directory', keywords: 'staff homeroom workload', adminOnly: true},
      {route: 'subjects', label: 'Subjects & Presets', keywords: 'curriculum periods courses', adminOnly: true},
      {route: 'attendance', label: 'Attendance', keywords: 'roll call present absent late'},
      {route: 'marks', label: 'Marks & Gradebook', keywords: 'scores exams grades semester'},
      {route: 'timetable', label: isSubjectOnlyTeacher ? 'My Timetable' : 'Create Timetable', keywords: 'schedule periods weekly'},
      {route: 'analytics', label: 'Analytics', keywords: 'reports charts statistics', adminOnly: true},
      {route: 'print', label: 'Print Center', keywords: 'id cards pdf badges print', adminOnly: true},
      {route: 'director', label: 'Director Office', keywords: 'official letters xalayaa calendar logs', adminOnly: true},
      {route: 'database', label: 'Database Explorer', keywords: 'archives rollover backup', adminOnly: true},
      {route: 'recycle-bin', label: 'Recycle Bin', keywords: 'restore deleted trash 7 days', adminOnly: true},
      {route: 'settings', label: 'Settings', keywords: 'configuration fees campus photo logo backup', adminOnly: true},
    ];

    const lastSyncIso =
      snapshot.settings.cloudSync.lastCloudSyncAt || snapshot.settings.cloudSync.lastSyncedAt;
    const lastSyncText = lastSyncIso ? formatShortTime(lastSyncIso) : 'Never synced';

    if (
      isAdmin &&
      (!q || matchesUniversalQuery(q, ['upload all local data to cloud backup sync push']))
    ) {
      items.push({
        id: 'action-upload-all-cloud',
        group: 'Cloud Backup',
        title: isUploading ? 'Uploading to Cloud...' : 'Upload All Local Data to Cloud',
        subtitle: `${dedupedOutboxCount} pending · Last synced: ${lastSyncText}`,
        onSelect: () => {
          void uploadAllLocalDataToCloud();
          onClose();
        },
      });
    }

    navItems
      .filter(
        (n) =>
          (!n.adminOnly || isAdmin) &&
          (!n.hideForSubjectOnly || !isSubjectOnlyTeacher) &&
          (!q || matchesUniversalQuery(q, [n.label, n.keywords])),
      )
      .slice(0, q ? 5 : 6)
      .forEach((n) =>
        items.push({
          id: `nav-${n.route}`,
          group: 'Navigation',
          title: n.label,
          subtitle: 'Jump to page',
          onSelect: () => {
            navigateAndScrollTo({route: n.route});
            onClose();
          },
        }),
      );

    if (q) {
      if (!isSubjectOnlyTeacher) {
        visibleStudents
          .filter((s) =>
            matchesUniversalQuery(q, [
              s.fullName,
              s.id,
              ...(isAdmin ? [s.oebStuCode || '', s.grade8AdmissionCode || ''] : []),
              `Grade ${s.grade}`,
              `Section ${s.section}`,
              s.stream,
              s.registrationStatus,
            ]),
          )
          .slice(0, 6)
          .forEach((s) =>
            items.push({
              id: `st-${s.id}`,
              group: 'Students',
              title: s.fullName,
              subtitle: `${s.id} · Grade ${s.grade}${s.section} (${s.stream})`,
              onSelect: () => {
                navigateAndScrollTo({
                  route: 'students',
                  folderId: s.folderId,
                  targetId: 'students-list-section',
                  personId: s.id,
                  personKind: 'Student',
                });
                onClose();
              },
            }),
          );
      }

      if (isAdmin) {
        snapshot.teachers
          .filter(
            (t) =>
              !t.deletedAt &&
              matchesUniversalQuery(q, [t.fullName, t.id, t.assignedRole, t.qualification]),
          )
          .slice(0, 5)
          .forEach((t) =>
            items.push({
              id: `tc-${t.id}`,
              group: 'Teachers',
              title: t.fullName,
              subtitle: `${t.id} · ${t.assignedRole}`,
              onSelect: () => {
                navigateAndScrollTo({route: 'teachers'});
                onClose();
              },
            }),
          );

        snapshot.subjects
          .filter((sub) => matchesUniversalQuery(q, [sub.name, sub.code, sub.id]))
          .slice(0, 5)
          .forEach((sub) =>
            items.push({
              id: `sub-${sub.id}`,
              group: 'Subjects',
              title: sub.name,
              subtitle: `${sub.code} · ${sub.weeklyPeriods} periods/wk`,
              onSelect: () => {
                navigateAndScrollTo({route: 'subjects'});
                onClose();
              },
            }),
          );

        SETTINGS_SEARCH_INDEX.filter((entry) =>
          matchesUniversalQuery(q, [entry.title, entry.subtitle, entry.keywords]),
        )
          .slice(0, 5)
          .forEach((entry) =>
            items.push({
              id: `cfg-${entry.id}`,
              group: 'Settings',
              title: entry.title,
              subtitle: entry.subtitle,
              onSelect: () => {
                navigateAndScrollTo({
                  route: 'settings',
                  disclosureIds: entry.sectionKey ? [entry.sectionKey] : undefined,
                  targetId: entry.targetId,
                });
                onClose();
              },
            }),
          );
      }

      if (!isSubjectOnlyTeacher) {
        visibleFolders
          .filter((f) =>
            matchesUniversalQuery(q, [
              f.label,
              `Grade ${f.grade}`,
              `Section ${f.section}`,
              f.stream,
            ]),
          )
          .slice(0, 4)
          .forEach((f) =>
            items.push({
              id: `fld-${f.id}`,
              group: 'Sections',
              title: f.label,
              subtitle: `${f.academicYearEc || f.academicYear} E.C.`,
              onSelect: () => {
                navigateAndScrollTo({
                  route: 'students',
                  folderId: f.id,
                  disclosureIds: ['nav-folders'],
                });
                onClose();
              },
            }),
          );
      }
    }

    return items;
  }, [
    debouncedQuery,
    visibleStudents,
    snapshot.teachers,
    snapshot.subjects,
    snapshot.settings.cloudSync.lastCloudSyncAt,
    snapshot.settings.cloudSync.lastSyncedAt,
    dedupedOutboxCount,
    visibleFolders,
    isAdmin,
    isSubjectOnlyTeacher,
    isUploading,
    uploadAllLocalDataToCloud,
    navigateAndScrollTo,
    onClose,
  ]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-[10vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Global Search"
      onClick={onClose}
    >
      <div
        className="bb-card w-full max-w-xl rounded-2xl overflow-hidden"
        style={{boxShadow: 'var(--shadow-elevated)'}}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="p-3 border-b"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <SearchBox
            stableKey="global-search-input"
            inputRef={inputRef}
            autoFocus
            value={query}
            onChange={setQuery}
            placeholder="Search any word: students, teachers, subjects, settings, or pages..."
            ariaLabel="Global search"
            actions={
              <button
                type="button"
                onClick={onClose}
                aria-label="Close search"
                className="shrink-0 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--brand-soft)] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            }
          />
        </div>

        <div className="max-h-[60dvh] overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <p className="text-center py-8 text-xs" style={{color: 'var(--text-muted)'}}>
              No matching records found.
            </p>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onSelect}
                className="w-full min-h-[48px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[var(--brand-soft)] transition-colors"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  {item.id === 'action-upload-all-cloud' &&
                    (isUploading ? (
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" style={{color: 'var(--brand-primary)'}} />
                    ) : (
                      <CloudUpload className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
                    ))}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">
                      <HighlightText text={item.title} query={debouncedQuery} />
                    </div>
                    <div className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                      {item.group} · {item.subtitle}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 shrink-0" style={{color: 'var(--text-muted)'}} />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
