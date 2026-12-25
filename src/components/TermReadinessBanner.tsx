import React, {useMemo} from 'react';
import {AlertTriangle, CheckCircle2} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';

interface TermReadinessBannerProps {
  compact?: boolean;
}

/**
 * Admin-only Term Readiness Check banner highlighting missing marks / assessment slots
 * for the active academic year & semester before printing report cards or reviewing analytics.
 */
export const TermReadinessBanner: React.FC<TermReadinessBannerProps> = ({compact = false}) => {
  const {snapshot, settings, isAdmin, navigateAndScrollTo} = useSchool();

  const summary = useMemo(() => {
    if (!isAdmin) return null;
    const rawStudents = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const rawSubjects = Array.isArray(snapshot?.subjects) ? snapshot.subjects : [];
    const rawMarks = Array.isArray(snapshot?.marks) ? snapshot.marks : [];
    const rawFolders = Array.isArray(snapshot?.classFolders) ? snapshot.classFolders : [];
    const activeStudents = rawStudents.filter(
      (s) => s && !s.deletedAt && s.registrationStatus === 'Active',
    );
    const activeSubjects = rawSubjects.filter((s) => s && s.status !== 'archived');
    const markIndex = new Set<string>();
    rawMarks.forEach((m) => {
      if (
        m &&
        !m.deletedAt &&
        m.academicYear === settings?.academicYear &&
        m.semester === settings?.activeSemester
      ) {
        markIndex.add(`${m.folderId}::${m.subjectId}::${m.studentId}`);
      }
    });

    let expectedSlots = 0;
    let recordedSlots = 0;
    const sectionGaps: Array<{folderId: string; label: string; missingCount: number}> = [];

    rawFolders.forEach((folder) => {
      if (!folder) return;
      const stList = activeStudents.filter((s) => s.folderId === folder.id);
      if (stList.length === 0) return;
      const applicableSubs = activeSubjects.filter((sub) =>
        subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id),
      );
      let folderMissing = 0;
      applicableSubs.forEach((sub) => {
        stList.forEach((st) => {
          expectedSlots += 1;
          if (markIndex.has(`${folder.id}::${sub.id}::${st.id}`)) {
            recordedSlots += 1;
          } else {
            folderMissing += 1;
          }
        });
      });
      if (folderMissing > 0) {
        sectionGaps.push({
          folderId: folder.id,
          label: folder.label,
          missingCount: folderMissing,
        });
      }
    });

    sectionGaps.sort((a, b) => b.missingCount - a.missingCount);
    const pct = expectedSlots > 0 ? Math.round((recordedSlots / expectedSlots) * 100) : 100;
    return {
      expectedSlots,
      recordedSlots,
      missingSlots: Math.max(0, expectedSlots - recordedSlots),
      pct,
      topGaps: (sectionGaps ?? []).slice(0, 4),
    };
  }, [isAdmin, snapshot.students, snapshot.subjects, snapshot.marks, snapshot.classFolders, settings.academicYear, settings.activeSemester]);

  if (!isAdmin || !summary || summary.expectedSlots === 0) return null;

  const ready = summary.missingSlots === 0;

  return (
    <section
      aria-label="Term Readiness Check"
      className={`no-print rounded-2xl border ${compact ? 'p-3.5' : 'p-4'} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
      style={{
        backgroundColor: ready ? 'var(--status-success-bg)' : 'var(--status-warning-bg)',
        borderColor: ready ? 'var(--status-success-border)' : 'var(--status-warning-border)',
      }}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {ready ? (
          <CheckCircle2
            className="w-5 h-5 shrink-0 mt-0.5"
            style={{color: 'var(--status-success-text)'}}
          />
        ) : (
          <AlertTriangle
            className="w-5 h-5 shrink-0 mt-0.5"
            style={{color: 'var(--status-warning-text)'}}
          />
        )}
        <div className="min-w-0 space-y-0.5">
          <div
            className="text-xs sm:text-sm font-bold"
            style={{
              color: ready ? 'var(--status-success-text)' : 'var(--status-warning-text)',
            }}
          >
            {ready
              ? `Term Readiness: ${settings.academicYear} E.C. (${settings.activeSemester}) Complete`
              : `Term Readiness Check: ${summary.missingSlots} Missing Mark Slot(s) (${summary.pct}% Recorded)`}
          </div>
          <p className="text-[11px] leading-snug" style={{color: 'var(--text-secondary)'}}>
            {ready
              ? `All ${summary.expectedSlots} active student-subject mark slots are recorded for this term.`
              : `Top gaps: ${summary.topGaps.map((g) => `${g.label} (${g.missingCount})`).join(' · ')}`}
          </p>
        </div>
      </div>

      {!ready && (
        <button
          type="button"
          onClick={() =>
            navigateAndScrollTo({
              route: 'marks',
              folderId: summary.topGaps[0]?.folderId,
            })
          }
          className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold shrink-0 self-start sm:self-center whitespace-nowrap"
        >
          Open Gradebook
        </button>
      )}
    </section>
  );
};
