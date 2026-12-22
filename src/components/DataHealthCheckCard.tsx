import React, {useMemo, useState} from 'react';
import {AlertTriangle, ArrowRight, CheckCircle2, ShieldCheck} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';

/**
 * Admin-only Quick Data Health Check card inside Settings -> Cloud & Device Sync.
 * Scans local active student records for missing Emergency Contact Number, missing portrait,
 * unassigned section, or unlinked oebStuCode and lets the Admin jump straight to fix each record.
 */
export const DataHealthCheckCard: React.FC = () => {
  const {snapshot, isAdmin, navigateAndScrollTo} = useSchool();
  const [expanded, setExpanded] = useState(false);

  const report = useMemo(() => {
    if (!isAdmin) return null;
    const validFolderIds = new Set(snapshot.classFolders.map((f) => f.id));
    const activeStudents = snapshot.students.filter(
      (s) => !s.deletedAt && s.registrationStatus === 'Active',
    );
    const flagged: Array<{
      id: string;
      name: string;
      folderId: string;
      issues: string[];
    }> = [];

    let missingEmergency = 0;
    let missingPortrait = 0;
    let unassignedSection = 0;
    let missingOebStu = 0;

    for (const s of activeStudents) {
      const issues: string[] = [];
      const emNum = (s.emergencyContactNumber || s.emergencyPhone || '').trim();
      if (!emNum) {
        missingEmergency += 1;
        issues.push('Emergency Contact #');
      }
      if (!s.identityPhotoRaw && !s.identityPhotoStamped && !s.portraitR2Key) {
        missingPortrait += 1;
        issues.push('Portrait');
      }
      if (!s.folderId || !validFolderIds.has(s.folderId)) {
        unassignedSection += 1;
        issues.push('Section');
      }
      if (!s.oebStuCode || !/^\d{4,20}$/.test(s.oebStuCode.trim())) {
        missingOebStu += 1;
        issues.push('OEB STU ID');
      }
      if (issues.length > 0) {
        flagged.push({
          id: s.id,
          name: s.fullName,
          folderId: s.folderId,
          issues,
        });
      }
    }

    return {
      totalActive: activeStudents.length,
      missingEmergency,
      missingPortrait,
      unassignedSection,
      missingOebStu,
      flaggedCount: flagged.length,
      flaggedPreview: flagged.slice(0, 12),
    };
  }, [isAdmin, snapshot.students, snapshot.classFolders]);

  if (!isAdmin || !report) return null;

  const isHealthy = report.flaggedCount === 0;

  return (
    <div
      className="rounded-2xl border p-4 space-y-3"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isHealthy ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{color: 'var(--status-success-text)'}} />
          ) : (
            <ShieldCheck className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
          )}
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-bold">Quick Data Health Check</h4>
            <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
              {isHealthy
                ? `All ${report.totalActive} active student records look complete.`
                : `${report.flaggedCount} of ${report.totalActive} active student(s) need attention.`}
            </p>
          </div>
        </div>

        {!isHealthy && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="bb-btn-secondary min-h-[38px] px-3 text-xs font-semibold"
          >
            {expanded ? 'Hide List' : 'Review Flagged'}
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        {[
          {label: 'Missing Emergency #', count: report.missingEmergency},
          {label: 'Missing Portrait', count: report.missingPortrait},
          {label: 'Unassigned Section', count: report.unassignedSection},
          {label: 'Unlinked OEB STU ID', count: report.missingOebStu},
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border px-3 py-2"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="text-[10px] leading-snug" style={{color: 'var(--text-muted)'}}>
              {metric.label}
            </div>
            <div
              className="text-base font-bold tabular-data mt-0.5"
              style={{
                color: metric.count > 0 ? 'var(--status-warning-text)' : 'var(--status-success-text)',
              }}
            >
              {metric.count}
            </div>
          </div>
        ))}
      </div>

      {expanded && report.flaggedPreview.length > 0 && (
        <div
          className="rounded-xl border divide-y overflow-hidden"
          style={{backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}}
        >
          {report.flaggedPreview.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() =>
                navigateAndScrollTo({
                  route: 'students',
                  folderId: row.folderId || undefined,
                  personId: row.id,
                  personKind: 'Student',
                })
              }
              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--brand-soft)]"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">
                  {row.name} <span className="tabular-data font-normal">({row.id})</span>
                </div>
                <div
                  className="text-[11px] flex items-center gap-1 truncate"
                  style={{color: 'var(--status-warning-text)'}}
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span className="truncate">Missing: {row.issues.join(', ')}</span>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
