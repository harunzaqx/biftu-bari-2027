import React, {useMemo, useState} from 'react';
import {
  BookOpen,
  CheckCircle2,
  IdCard,
  LogOut,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {SCHOOL_CREST_URL} from '../data/defaults';
import type {SemesterId, StudentTrackData} from '../types/school';

interface StudentTrackViewProps {
  data: StudentTrackData;
  onExit: () => void;
  exitLabel?: string;
  isModal?: boolean;
}

/**
 * Locked, read-only Student Self-Tracking view.
 * Strictly exposes ONLY two tabs: "My Marks & Status" and "My ID".
 * Zero sidebar, search, edits, exports, classmates, rankings, teacher names,
 * private IDs/contacts, device sessions, or sync controls.
 */
export const StudentTrackView: React.FC<StudentTrackViewProps> = ({
  data,
  onExit,
  exitLabel = 'Sign Out',
  isModal = false,
}) => {
  const [activeTab, setActiveTab] = useState<'marks' | 'id'>('marks');
  const [semester, setSemester] = useState<SemesterId>(
    data.activeSemester === 'S2' ? 'S2' : 'S1',
  );

  const displayedSubjects = useMemo(() => {
    if (semester === 'S1') return data.s1Subjects;
    if (semester === 'S2') return data.s2Subjects;
    return data.subjects;
  }, [data.s1Subjects, data.s2Subjects, data.subjects, semester]);

  const semesterAvg = useMemo(() => {
    if (semester === 'S1') return data.s1Average;
    if (semester === 'S2') return data.s2Average;
    return data.semesterAverage;
  }, [data.s1Average, data.s2Average, data.semesterAverage, semester]);

  const cardStatusUpper = String(data.cardStatus || 'Active').toUpperCase();
  const isCardActive = cardStatusUpper === 'ACTIVE';
  const photoSrc = data.identityPhotoStamped || data.identityPhotoRaw || '';
  const initials = data.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className={
        isModal
          ? 'w-full space-y-4'
          : 'min-h-[100dvh] w-full flex flex-col overflow-x-clip'
      }
      style={isModal ? undefined : {background: 'var(--app-canvas)'}}
    >
      {/* Top institutional bar (no sidebar, no search, no sync controls) */}
      <header
        className={
          isModal
            ? 'rounded-2xl border px-4 py-3 flex items-center justify-between gap-3'
            : 'sticky top-0 z-20 border-b px-4 sm:px-6 py-3 flex items-center justify-between gap-3'
        }
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={SCHOOL_CREST_URL}
            alt="School Crest"
            className="w-10 h-10 rounded-full object-cover bg-white border shrink-0"
            style={{borderColor: 'var(--border-subtle)'}}
          />
          <div className="min-w-0">
            <h1
              className="text-sm sm:text-base font-bold truncate"
              style={{color: 'var(--brand-primary)'}}
            >
              {data.schoolName || 'Biftu Bari Secondary School'}
            </h1>
            <p className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
              Student Self-Tracking · Read-Only
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="bb-btn-secondary min-h-[44px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 whitespace-nowrap"
        >
          <LogOut className="w-4 h-4" />
          <span>{exitLabel}</span>
        </button>
      </header>

      <main
        className={
          isModal
            ? 'w-full space-y-4'
            : 'w-full max-w-4xl mx-auto flex-1 px-4 sm:px-6 py-5 space-y-5'
        }
      >
        {/* Student Identity Banner */}
        <section
          className="bb-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          aria-label="Student Summary"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold truncate">
                {data.fullName}
              </h2>
              <span
                className="px-2.5 py-0.5 rounded-full text-xs font-semibold border"
                style={{
                  backgroundColor:
                    data.registrationStatus === 'Active' ||
                    data.registrationStatus === 'Promoted'
                      ? 'var(--status-success-bg)'
                      : 'var(--status-warning-bg)',
                  color:
                    data.registrationStatus === 'Active' ||
                    data.registrationStatus === 'Promoted'
                      ? 'var(--status-success-text)'
                      : 'var(--status-warning-text)',
                  borderColor:
                    data.registrationStatus === 'Active' ||
                    data.registrationStatus === 'Promoted'
                      ? 'var(--status-success-border)'
                      : 'var(--status-warning-border)',
                }}
              >
                {data.registrationStatus}
              </span>
            </div>
            <p
              className="text-xs sm:text-sm mt-1 tabular-data"
              style={{color: 'var(--text-secondary)'}}
            >
              {data.id} · Grade {data.grade}
              {data.section} · {data.stream} · {data.academicYear} E.C.
            </p>
          </div>

          <div
            className="flex items-center gap-1.5 text-xs font-medium shrink-0"
            style={{color: 'var(--text-muted)'}}
          >
            <ShieldCheck className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
            <span>Personal View</span>
          </div>
        </section>

        {/* Locked 2-Tab Navigation */}
        <div
          role="tablist"
          aria-label="Student Tracking Tabs"
          className="grid grid-cols-2 gap-2 p-1 rounded-2xl border"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'marks'}
            onClick={() => setActiveTab('marks')}
            className="min-h-[44px] rounded-xl px-3 flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold transition-colors"
            style={
              activeTab === 'marks'
                ? {
                    backgroundColor: 'var(--brand-primary)',
                    color: '#FFFFFF',
                  }
                : {
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span className="truncate">My Marks &amp; Status</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'id'}
            onClick={() => setActiveTab('id')}
            className="min-h-[44px] rounded-xl px-3 flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold transition-colors"
            style={
              activeTab === 'id'
                ? {
                    backgroundColor: 'var(--brand-primary)',
                    color: '#FFFFFF',
                  }
                : {
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <IdCard className="w-4 h-4 shrink-0" />
            <span className="truncate">My ID</span>
          </button>
        </div>

        {/* Tab 1: My Marks & Status */}
        {activeTab === 'marks' && (
          <section className="space-y-4" role="tabpanel" aria-label="My Marks and Status">
            {/* Semester toggle + Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div
                className="bb-card rounded-2xl p-3 flex flex-col justify-between gap-2"
              >
                <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                  Semester
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['S1', 'S2'] as SemesterId[]).map((sem) => (
                    <button
                      key={sem}
                      type="button"
                      onClick={() => setSemester(sem)}
                      className="min-h-[40px] rounded-xl text-xs font-bold border transition-colors"
                      style={
                        semester === sem
                          ? {
                              backgroundColor: 'var(--brand-soft)',
                              color: 'var(--brand-primary)',
                              borderColor: 'var(--brand-primary)',
                            }
                          : {
                              backgroundColor: 'var(--surface-elevated)',
                              color: 'var(--text-secondary)',
                              borderColor: 'var(--border-subtle)',
                            }
                      }
                    >
                      {sem === 'S1' ? 'Sem 1' : 'Sem 2'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bb-card rounded-2xl p-3.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                  {semester === 'S1' ? 'Semester 1 Avg' : 'Semester 2 Avg'}
                </span>
                <div className="text-2xl font-bold tabular-data mt-1" style={{color: 'var(--brand-primary)'}}>
                  {displayedSubjects.length > 0 ? `${semesterAvg.toFixed(1)}%` : '—'}
                </div>
              </div>

              <div className="bb-card rounded-2xl p-3.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                  Yearly Average
                </span>
                <div className="text-2xl font-bold tabular-data mt-1">
                  {data.s1Subjects.length > 0 || data.s2Subjects.length > 0
                    ? `${data.yearlyAverage.toFixed(1)}%`
                    : '—'}
                </div>
              </div>

              <div className="bb-card rounded-2xl p-3.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                  Promotion Status
                </span>
                <div
                  className="text-sm font-bold mt-2"
                  style={{
                    color:
                      data.promotionStatus === 'Passing'
                        ? 'var(--status-success-text)'
                        : data.promotionStatus === 'Needs Improvement'
                          ? 'var(--status-danger-text)'
                          : 'var(--text-secondary)',
                  }}
                >
                  {data.promotionStatus || 'Pending'}
                </div>
              </div>
            </div>

            {/* Subject Marks List / Table */}
            <div className="bb-card rounded-2xl overflow-hidden">
              <div
                className="px-4 py-3 border-b flex items-center justify-between gap-2"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <h3 className="text-sm font-bold">
                  Subject Results ({semester === 'S1' ? 'Semester 1' : 'Semester 2'})
                </h3>
                <span className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                  Pass mark: {data.passMark}%
                </span>
              </div>

              {displayedSubjects.length === 0 ? (
                <div
                  className="p-8 text-center text-sm"
                  style={{color: 'var(--text-muted)'}}
                >
                  No marks have been recorded for {semester === 'S1' ? 'Semester 1' : 'Semester 2'} yet.
                </div>
              ) : (
                <>
                  {/* Desktop table */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr
                          className="border-b uppercase tracking-wide"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--surface-elevated)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          <th className="py-3 px-4 font-semibold">Subject</th>
                          <th className="py-3 px-3 font-semibold text-right">Continuous</th>
                          <th className="py-3 px-3 font-semibold text-right">Midterm</th>
                          <th className="py-3 px-3 font-semibold text-right">Final</th>
                          <th className="py-3 px-3 font-semibold text-right">Total</th>
                          <th className="py-3 px-3 font-semibold text-right">Pass</th>
                          <th className="py-3 px-4 font-semibold text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                        {displayedSubjects.map((sub) => (
                          <tr key={sub.subjectId}>
                            <td className="py-3 px-4 font-semibold" style={{color: 'var(--text-primary)'}}>
                              <div>{sub.subjectName}</div>
                              <div className="text-[11px] font-normal tabular-data" style={{color: 'var(--text-muted)'}}>
                                {sub.subjectCode}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right tabular-data">
                              {sub.absentSkip ? '—' : sub.continuous}
                            </td>
                            <td className="py-3 px-3 text-right tabular-data">
                              {sub.absentSkip ? '—' : sub.midterm}
                            </td>
                            <td className="py-3 px-3 text-right tabular-data">
                              {sub.absentSkip ? '—' : sub.finalExam}
                            </td>
                            <td className="py-3 px-3 text-right font-bold tabular-data">
                              {sub.absentSkip ? '—' : sub.total}
                            </td>
                            <td className="py-3 px-3 text-right tabular-data" style={{color: 'var(--text-muted)'}}>
                              {sub.passThreshold}%
                            </td>
                            <td className="py-3 px-4 text-right">
                              {sub.absentSkip ? (
                                <span
                                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--status-warning-bg)',
                                    color: 'var(--status-warning-text)',
                                  }}
                                >
                                  Absent
                                </span>
                              ) : sub.passed ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success-text)',
                                  }}
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Passed
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--status-danger-bg)',
                                    color: 'var(--status-danger-text)',
                                  }}
                                >
                                  <XCircle className="w-3 h-3" />
                                  Needs Improvement
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile cards (320px–430px friendly) */}
                  <div className="sm:hidden divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                    {displayedSubjects.map((sub) => (
                      <div key={sub.subjectId} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-sm truncate">{sub.subjectName}</div>
                            <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                              {sub.subjectCode} · Pass {sub.passThreshold}%
                            </div>
                          </div>
                          {sub.absentSkip ? (
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
                              style={{
                                backgroundColor: 'var(--status-warning-bg)',
                                color: 'var(--status-warning-text)',
                              }}
                            >
                              Absent
                            </span>
                          ) : sub.passed ? (
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
                              style={{
                                backgroundColor: 'var(--status-success-bg)',
                                color: 'var(--status-success-text)',
                              }}
                            >
                              Passed
                            </span>
                          ) : (
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
                              style={{
                                backgroundColor: 'var(--status-danger-bg)',
                                color: 'var(--status-danger-text)',
                              }}
                            >
                              Needs Improvement
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-4 gap-2 text-center text-xs">
                          <div
                            className="rounded-xl p-2"
                            style={{backgroundColor: 'var(--surface-elevated)'}}
                          >
                            <div className="text-[10px]" style={{color: 'var(--text-muted)'}}>
                              Cont.
                            </div>
                            <div className="font-semibold tabular-data">
                              {sub.absentSkip ? '—' : sub.continuous}
                            </div>
                          </div>
                          <div
                            className="rounded-xl p-2"
                            style={{backgroundColor: 'var(--surface-elevated)'}}
                          >
                            <div className="text-[10px]" style={{color: 'var(--text-muted)'}}>
                              Mid
                            </div>
                            <div className="font-semibold tabular-data">
                              {sub.absentSkip ? '—' : sub.midterm}
                            </div>
                          </div>
                          <div
                            className="rounded-xl p-2"
                            style={{backgroundColor: 'var(--surface-elevated)'}}
                          >
                            <div className="text-[10px]" style={{color: 'var(--text-muted)'}}>
                              Final
                            </div>
                            <div className="font-semibold tabular-data">
                              {sub.absentSkip ? '—' : sub.finalExam}
                            </div>
                          </div>
                          <div
                            className="rounded-xl p-2"
                            style={{backgroundColor: 'var(--brand-soft)'}}
                          >
                            <div className="text-[10px]" style={{color: 'var(--brand-primary)'}}>
                              Total
                            </div>
                            <div className="font-bold tabular-data" style={{color: 'var(--brand-primary)'}}>
                              {sub.absentSkip ? '—' : sub.total}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {/* Tab 2: My ID (read-only ISO CR80 ID card preview) */}
        {activeTab === 'id' && (
          <section className="space-y-4" role="tabpanel" aria-label="My ID">
            <div className="bb-card rounded-2xl p-4 sm:p-6 flex flex-col items-center gap-4">
              <div
                className="w-full max-w-[380px] aspect-[85.6/53.98] rounded-2xl overflow-hidden border shadow-lg flex flex-col justify-between bg-white text-[#0F172A]"
                style={{borderColor: '#CBD5E1'}}
                aria-label="Student ID Card Preview"
              >
                {/* Header stripe */}
                <div className="px-3.5 py-2 bg-[#0B2545] text-white flex items-center gap-2.5">
                  <img
                    src={SCHOOL_CREST_URL}
                    alt="School Crest"
                    className="w-8 h-8 rounded-full bg-white object-cover shrink-0 border border-[#D99B26]"
                  />
                  <div className="min-w-0 leading-tight">
                    <div className="text-[9px] font-semibold uppercase tracking-wider text-[#F3C669] truncate">
                      {data.regionLine || 'Oromia Education Bureau'}
                    </div>
                    <div className="text-[11px] font-bold truncate">
                      {data.schoolName || 'Biftu Bari Secondary School'}
                    </div>
                    <div className="text-[8px] text-white/80 truncate">
                      {data.locationLine || 'Kore Woreda'}
                    </div>
                  </div>
                </div>

                {/* Card body */}
                <div className="flex-1 px-3.5 py-2.5 flex items-center gap-3 min-h-0">
                  <div className="w-[64px] h-[78px] sm:w-[70px] sm:h-[86px] rounded-lg overflow-hidden border border-[#CBD5E1] bg-[#F1F5F9] shrink-0 flex items-center justify-center">
                    {photoSrc ? (
                      <img
                        src={photoSrc}
                        alt={data.fullName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-base font-bold text-[#64748B]">
                        {initials || 'ST'}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1 text-[10px]">
                    <div className="text-[12px] sm:text-[13px] font-bold text-[#0B2545] leading-tight break-words">
                      {data.fullName}
                    </div>
                    <div className="tabular-data font-semibold text-[#334155]">
                      {data.id}
                    </div>
                    <div className="text-[#475569]">
                      Grade {data.grade}
                      {data.section} · {data.stream}
                    </div>
                    <div className="text-[#475569] tabular-data">
                      Year: {data.academicYear} E.C.
                    </div>
                    {data.cardValidUntil && (
                      <div className="text-[#64748B] tabular-data text-[9px]">
                        Valid until: {data.cardValidUntil}
                      </div>
                    )}
                  </div>
                </div>

                {/* Card footer strip */}
                <div className="px-3.5 py-1.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between text-[9px] font-bold tracking-wider">
                  <span className="text-[#0B2545]">STUDENT ID CARD</span>
                  <span
                    className="px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: isCardActive ? '#DCFCE7' : '#FEE2E2',
                      color: isCardActive ? '#166534' : '#991B1B',
                    }}
                  >
                    {cardStatusUpper}
                  </span>
                </div>
              </div>

              <dl
                className="w-full max-w-md divide-y text-xs sm:text-sm"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Student ID</dt>
                  <dd className="font-semibold tabular-data">{data.id}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Class / Stream</dt>
                  <dd className="font-semibold">
                    Grade {data.grade}
                    {data.section} · {data.stream}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Card Status</dt>
                  <dd className="font-bold">{cardStatusUpper}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Academic Year</dt>
                  <dd className="font-semibold tabular-data">{data.academicYear} E.C.</dd>
                </div>
              </dl>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
