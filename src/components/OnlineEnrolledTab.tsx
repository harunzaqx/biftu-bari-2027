import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {AlertCircle, CheckCircle2, Loader2, RefreshCw, RotateCcw} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {fetchAdminEnrollments} from '../services/onlineEnrollmentService';
import type {OnlineEnrollmentApplication, StudentRecord} from '../types/school';

interface OnlineEnrolledTabProps {
  onSelectStudent: (student: StudentRecord) => void;
}

export const OnlineEnrolledTab: React.FC<OnlineEnrolledTabProps> = ({onSelectStudent}) => {
  const {snapshot, settings, isAdmin} = useSchool();

  const [applications, setApplications] = useState<OnlineEnrollmentApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewMode, setViewMode] = useState<'applications' | 'students'>('applications');
  const [typeFilter, setTypeFilter] = useState<'All' | 'New' | 'Promoted' | 'Repeated'>('All');
  const [gradeFilter, setGradeFilter] = useState<string>('All');
  const [sectionFilter, setSectionFilter] = useState<string>('All');

  const loadApproved = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError('');
    const res = await fetchAdminEnrollments(settings.cloudSync, settings.deviceId, 12000, 'APPROVED');
    setLoading(false);
    if (!res.ok) {
      setError(res.error || 'Could not load approved online enrollments.');
      return;
    }
    setApplications(
      (res.applications || []).filter((a) => a.decisionStatus === 'APPROVED'),
    );
  }, [isAdmin, settings.cloudSync, settings.deviceId]);

  useEffect(() => {
    void loadApproved();
  }, [loadApproved]);

  const studentById = useMemo(() => {
    const map = new Map<string, StudentRecord>();
    for (const s of snapshot.students) {
      if (!s.deletedAt) map.set(s.id.toUpperCase(), s);
    }
    return map;
  }, [snapshot.students]);

  const availableSections = useMemo(() => {
    const set = new Set<string>();
    for (const app of applications) {
      const g = app.assignedGrade ?? app.applicant.grade;
      if (gradeFilter !== 'All' && String(g) !== gradeFilter) continue;
      const sec = (app.assignedSection || app.applicant.section || '').toUpperCase();
      if (sec) set.add(sec);
    }
    return Array.from(set).sort();
  }, [applications, gradeFilter]);

  useEffect(() => {
    if (sectionFilter !== 'All' && !availableSections.includes(sectionFilter)) {
      setSectionFilter('All');
    }
  }, [availableSections, sectionFilter]);

  const filteredApps = useMemo(() => {
    return applications.filter((app) => {
      if (typeFilter !== 'All' && app.studentType !== typeFilter) return false;
      const g = app.assignedGrade ?? app.applicant.grade;
      if (gradeFilter !== 'All' && String(g) !== gradeFilter) return false;
      const sec = (app.assignedSection || app.applicant.section || '').toUpperCase();
      if (sectionFilter !== 'All' && sec !== sectionFilter) return false;
      return true;
    });
  }, [applications, typeFilter, gradeFilter, sectionFilter]);

  const uniqueStudents = useMemo(() => {
    const seen = new Map<string, {app: OnlineEnrollmentApplication; student?: StudentRecord}>();
    for (const app of filteredApps) {
      const id = (app.assignedEnrollmentId || app.enrollmentNumber || app.applicationCode)
        .trim()
        .toUpperCase();
      if (!seen.has(id)) {
        seen.set(id, {app, student: studentById.get(id)});
      }
    }
    return Array.from(seen.values());
  }, [filteredApps, studentById]);

  const totalCount = viewMode === 'applications' ? applications.length : new Set(
    applications.map((a) =>
      (a.assignedEnrollmentId || a.enrollmentNumber || a.applicationCode).trim().toUpperCase(),
    ),
  ).size;
  const showingCount = viewMode === 'applications' ? filteredApps.length : uniqueStudents.length;

  const resetFilters = () => {
    setTypeFilter('All');
    setGradeFilter('All');
    setSectionFilter('All');
  };

  if (!isAdmin) return null;

  return (
    <div className="space-y-4">
      <div className="bb-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div>
            <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
              Online Enrolled
            </h2>
            <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
              Review approved online applications and jump directly to each student dossier.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              className="inline-flex p-1 rounded-xl border"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => setViewMode('applications')}
                className="min-h-[38px] px-3 rounded-lg text-xs font-semibold"
                style={
                  viewMode === 'applications'
                    ? {backgroundColor: '#0B2545', color: '#FFFFFF'}
                    : {color: 'var(--text-secondary)'}
                }
              >
                Approved Applications
              </button>
              <button
                type="button"
                onClick={() => setViewMode('students')}
                className="min-h-[38px] px-3 rounded-lg text-xs font-semibold"
                style={
                  viewMode === 'students'
                    ? {backgroundColor: '#0B2545', color: '#FFFFFF'}
                    : {color: 'var(--text-secondary)'}
                }
              >
                Unique Students
              </button>
            </div>
            <button
              type="button"
              onClick={() => void loadApproved()}
              disabled={loading}
              className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
          <select
            aria-label="Filter by student type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'All' | 'New' | 'Promoted' | 'Repeated')}
            className="bb-input text-[16px]"
          >
            <option value="All">All Types</option>
            <option value="New">New</option>
            <option value="Promoted">Promoted</option>
            <option value="Repeated">Repeated</option>
          </select>

          <select
            aria-label="Filter by grade"
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="bb-input text-[16px]"
          >
            <option value="All">All Grades</option>
            {[9, 10, 11, 12].map((g) => (
              <option key={g} value={String(g)}>
                Grade {g}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by section"
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="bb-input text-[16px]"
          >
            <option value="All">All Sections</option>
            {availableSections.map((sec) => (
              <option key={sec} value={sec}>
                Section {sec}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={resetFilters}
            className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        </div>

        <div className="text-xs font-semibold" style={{color: 'var(--text-secondary)'}}>
          Showing {showingCount} of {totalCount}
        </div>
      </div>

      {error && (
        <div
          className="p-4 rounded-2xl border text-xs sm:text-sm flex items-center gap-2"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            borderColor: 'var(--status-danger-border)',
            color: 'var(--status-danger-text)',
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="bb-card rounded-2xl p-8 text-center space-y-2">
          <Loader2 className="w-6 h-6 animate-spin mx-auto" style={{color: 'var(--brand-primary)'}} />
          <p className="text-sm" style={{color: 'var(--text-muted)'}}>
            Loading approved online enrollments...
          </p>
        </div>
      ) : showingCount === 0 ? (
        <div className="bb-card rounded-2xl p-8 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 mx-auto opacity-50" style={{color: 'var(--brand-primary)'}} />
          <p className="text-sm font-bold">No matching records</p>
          <p className="text-xs" style={{color: 'var(--text-muted)'}}>
            Try resetting your filters or approve applications from Pending Approvals.
          </p>
        </div>
      ) : (
        <div className="bb-card rounded-2xl divide-y overflow-hidden" style={{borderColor: 'var(--border-subtle)'}}>
          {(viewMode === 'applications'
            ? filteredApps.map((app) => ({
                key: app.applicationCode,
                app,
                student: app.assignedEnrollmentId
                  ? studentById.get(app.assignedEnrollmentId.toUpperCase())
                  : undefined,
              }))
            : uniqueStudents.map((u) => ({
                key: (u.app.assignedEnrollmentId || u.app.applicationCode).toUpperCase(),
                app: u.app,
                student: u.student,
              }))
          ).map(({key, app, student}) => {
            const g = app.assignedGrade ?? app.applicant.grade;
            const sec = app.assignedSection || app.applicant.section || 'A';
            const enrId = app.assignedEnrollmentId || app.enrollmentNumber || '';
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (student) onSelectStudent(student);
                }}
                disabled={!student}
                className="w-full text-left p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-[var(--brand-soft)]/40 transition-colors disabled:opacity-75 disabled:cursor-default"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm" style={{color: 'var(--brand-primary)'}}>
                      {student?.fullName || app.applicant.fullName}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md text-[11px] font-bold"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand-primary)',
                      }}
                    >
                      {app.studentType}
                    </span>
                  </div>
                  <div className="text-xs font-mono" style={{color: 'var(--text-muted)'}}>
                    {enrId ? `${enrId} · ` : ''}
                    {app.applicationCode} · Grade {g}-{sec}
                  </div>
                </div>
                <div className="text-xs shrink-0" style={{color: 'var(--text-secondary)'}}>
                  {app.decidedAt ? new Date(app.decidedAt).toLocaleDateString() : 'Approved'}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
