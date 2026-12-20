import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, CloudUpload, Loader2, X} from 'lucide-react';
import {HighlightText, SearchBox} from './SearchBox';
import {useSchool} from '../context/SchoolContext';
import type {RouteId} from '../types/school';
import {formatShortTime} from '../utils/ethiopianDate';

interface Props {
  onClose: () => void;
}

export const GlobalSearchModal: React.FC<Props> = ({onClose}) => {
  const {
    snapshot,
    visibleStudents,
    visibleFolders,
    isAdmin,
    isUploading,
    uploadAllLocalDataToCloud,
    navigateAndScrollTo,
  } = useSchool();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items: Array<{
      id: string;
      group: string;
      title: string;
      subtitle: string;
      onSelect: () => void;
    }> = [];

    const navItems: Array<{route: RouteId; label: string; adminOnly?: boolean}> = [
      {route: 'dashboard', label: 'Dashboard'},
      {route: 'students', label: 'Students Directory'},
      {route: 'teachers', label: 'Teachers Directory'},
      {route: 'subjects', label: 'Subjects & Presets'},
      {route: 'attendance', label: 'Attendance'},
      {route: 'marks', label: 'Marks & Gradebook'},
      {route: 'timetable', label: 'Create Timetable'},
      {route: 'analytics', label: 'Analytics'},
      {route: 'print', label: 'Print Center'},
      {route: 'director', label: 'Director Office', adminOnly: true},
      {route: 'database', label: 'Database Explorer', adminOnly: true},
      {route: 'settings', label: 'Settings', adminOnly: true},
    ];

    const pendingCount = snapshot.syncOutbox.length;
    const lastSyncIso =
      snapshot.settings.cloudSync.lastCloudSyncAt || snapshot.settings.cloudSync.lastSyncedAt;
    const lastSyncText = lastSyncIso ? formatShortTime(lastSyncIso) : 'Never synced';

    if (
      !q ||
      'upload all local data to cloud backup sync'.includes(q) ||
      'cloud upload'.includes(q)
    ) {
      items.push({
        id: 'action-upload-all-cloud',
        group: 'Cloud Backup',
        title: isUploading ? 'Uploading to Cloud...' : 'Upload All Local Data to Cloud',
        subtitle: `${pendingCount} pending · Last synced: ${lastSyncText}`,
        onSelect: () => {
          void uploadAllLocalDataToCloud();
          onClose();
        },
      });
    }

    navItems
      .filter((n) => (!n.adminOnly || isAdmin) && (!q || n.label.toLowerCase().includes(q)))
      .slice(0, q ? 4 : 6)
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
      visibleStudents
        .filter(
          (s) =>
            s.fullName.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q) ||
            (s.fin || '').includes(q),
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
              });
              onClose();
            },
          }),
        );

      snapshot.teachers
        .filter(
          (t) =>
            !t.deletedAt &&
            (t.fullName.toLowerCase().includes(q) ||
              t.id.toLowerCase().includes(q) ||
              t.assignedRole.toLowerCase().includes(q)),
        )
        .slice(0, 4)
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
        .filter(
          (sub) =>
            sub.name.toLowerCase().includes(q) ||
            sub.code.toLowerCase().includes(q) ||
            sub.id.toLowerCase().includes(q),
        )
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

      visibleFolders
        .filter((f) => f.label.toLowerCase().includes(q))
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

    return items;
  }, [
    query,
    visibleStudents,
    snapshot.teachers,
    snapshot.subjects,
    snapshot.syncOutbox.length,
    snapshot.settings.cloudSync.lastCloudSyncAt,
    snapshot.settings.cloudSync.lastSyncedAt,
    visibleFolders,
    isAdmin,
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
            placeholder="Search students, teachers, subjects, sections, or pages..."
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
                      <HighlightText text={item.title} query={query} />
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
