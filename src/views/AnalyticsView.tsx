import React, {useMemo, useState} from 'react';
import {Loader2, Sparkles} from 'lucide-react';
import {AdminAiStrategyChat} from '../components/AdminAiStrategyChat';
import {TermReadinessBanner} from '../components/TermReadinessBanner';
import {useSchool} from '../context/SchoolContext';
import {
  requestAdminAiAssist,
  type AdminAiLanguage,
} from '../services/adminToolsService';

export const AnalyticsView: React.FC = () => {
  const {snapshot, visibleStudents, settings, isAdmin} = useSchool();
  const [insightLang, setInsightLang] = useState<AdminAiLanguage>('om');
  const [insightText, setInsightText] = useState('');
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState('');

  const data = useMemo(() => {
    const active = visibleStudents.filter((s) => s.registrationStatus === 'Active');
    const byGrade = [9, 10, 11, 12].map((g) => {
      const list = active.filter((s) => s.grade === g);
      return {
        grade: `Grade ${g}`,
        male: list.filter((s) => s.gender === 'Male').length,
        female: list.filter((s) => s.gender === 'Female').length,
        total: list.length,
      };
    });

    const marks = snapshot.marks.filter(
      (m) => m.academicYear === settings.academicYear && m.semester === settings.activeSemester,
    );
    const subjectStats = snapshot.subjects
      .map((sub) => {
        const subMarks = marks.filter((m) => m.subjectId === sub.id);
        if (subMarks.length === 0) return null;
        const avg = subMarks.reduce((acc, m) => acc + m.total, 0) / subMarks.length;
        const pass = (subMarks.filter((m) => m.total >= 50).length / subMarks.length) * 100;
        return {
          id: sub.id,
          name: sub.name,
          code: sub.code,
          avg: Number(avg.toFixed(1)),
          passRate: Math.round(pass),
          count: subMarks.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const maxGradeTotal = Math.max(1, ...byGrade.map((b) => b.total));
    const totalMarksAvg =
      marks.length > 0
        ? (marks.reduce((a, b) => a + b.total, 0) / marks.length).toFixed(1)
        : '0.0';
    const overallPassRate =
      marks.length > 0
        ? Math.round((marks.filter((m) => m.total >= 50).length / marks.length) * 100)
        : 0;

    return {
      totalActive: active.length,
      femalePct: active.length
        ? Math.round((active.filter((s) => s.gender === 'Female').length / active.length) * 100)
        : 0,
      byGrade,
      maxGradeTotal,
      subjectStats,
      totalMarksAvg,
      overallPassRate,
    };
  }, [visibleStudents, snapshot.marks, snapshot.subjects, settings.academicYear, settings.activeSemester]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-lg mx-auto">
        <p className="font-semibold">Admin Access Required</p>
        <p className="text-sm mt-1" style={{color: 'var(--text-muted)'}}>
          Whole-school analytics and AI strategy tools are restricted to Administrator accounts.
        </p>
      </div>
    );
  }

  const handleGenerateInsight = async () => {
    setInsightLoading(true);
    setInsightError('');
    const res = await requestAdminAiAssist(settings.cloudSync, settings.deviceId, {
      mode: 'analytics_insight',
      language: insightLang,
      metrics: {
        academicYear: settings.academicYear,
        semester: settings.activeSemester,
        activeStudents: data.totalActive,
        femaleSharePct: data.femalePct,
        meanScore: data.totalMarksAvg,
        passRatePct: data.overallPassRate,
        byGrade: data.byGrade,
        subjects: data.subjectStats.map((s) => ({
          code: s.code,
          avg: s.avg,
          passRatePct: s.passRate,
          gradedCount: s.count,
        })),
      },
    });
    setInsightLoading(false);
    if (!res.ok || !res.text) {
      setInsightError(res.error || 'Could not generate analytics insights.');
      return;
    }
    setInsightText(res.text);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <TermReadinessBanner />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Active Enrollment" value={String(data.totalActive)} />
        <StatTile label="Female Share" value={`${data.femalePct}%`} />
        <StatTile label="Mean Score" value={data.totalMarksAvg} />
        <StatTile label="Pass Rate (>=50)" value={`${data.overallPassRate}%`} />
      </div>

      <section className="bb-card rounded-2xl p-5 sm:p-6 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              <span>Analytics Insights (Aggregate Only)</span>
            </h2>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              Only anonymous grade/subject totals and pass rates are sent to the server AI endpoint.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={insightLang}
              onChange={(e) => setInsightLang(e.target.value as AdminAiLanguage)}
              aria-label="Insight language"
              className="bb-input text-xs py-1.5 min-h-[40px] w-auto"
            >
              <option value="om">Afaan Oromo</option>
              <option value="am">Amharic</option>
              <option value="en">English</option>
            </select>
            <button
              type="button"
              onClick={() => void handleGenerateInsight()}
              disabled={insightLoading}
              className="bb-btn-primary inline-flex items-center gap-1.5 text-xs min-h-[40px] whitespace-nowrap"
            >
              {insightLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{insightLoading ? 'Analyzing...' : 'Generate Insights'}</span>
            </button>
          </div>
        </div>
        {insightError && (
          <p className="text-xs font-medium" style={{color: 'var(--status-danger-text)'}}>
            {insightError}
          </p>
        )}
        {insightText && (
          <div
            className="rounded-xl border p-4 text-sm whitespace-pre-wrap leading-relaxed"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {insightText}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Enrollment bar chart (pure local SVG/CSS, zero CDN) */}
        <section className="bb-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold">Enrollment by Grade & Gender</h2>
          <div className="space-y-4">
            {data.byGrade.map((row) => (
              <div key={row.grade} className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <span>{row.grade}</span>
                  <span className="tabular-data" style={{color: 'var(--text-muted)'}}>
                    {row.total} total ({row.male}M / {row.female}F)
                  </span>
                </div>
                <div
                  className="h-4 w-full rounded-lg overflow-hidden flex"
                  style={{backgroundColor: 'var(--brand-soft)'}}
                >
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${(row.male / data.maxGradeTotal) * 100}%`,
                      backgroundColor: 'var(--brand-primary)',
                    }}
                  />
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${(row.female / data.maxGradeTotal) * 100}%`,
                      backgroundColor: '#3B82F6',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-4 text-xs pt-2" style={{color: 'var(--text-muted)'}}>
            <span>Male (Dark Blue)</span>
            <span>Female (Cobalt Blue)</span>
          </div>
        </section>

        {/* Subject performance table */}
        <section className="bb-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold">Subject Performance ({settings.activeSemester})</h2>
          {data.subjectStats.length === 0 ? (
            <p className="text-sm" style={{color: 'var(--text-muted)'}}>
              Enter marks to see subject averages and pass rates.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr
                    className="border-b text-xs"
                    style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}
                  >
                    <th className="py-2 text-left font-medium">Subject</th>
                    <th className="py-2 text-right font-medium">Average</th>
                    <th className="py-2 text-right font-medium">Pass Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                  {data.subjectStats.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 font-medium">{s.name}</td>
                      <td className="py-2.5 text-right tabular-data font-semibold">
                        {s.avg}
                      </td>
                      <td
                        className="py-2.5 text-right tabular-data font-semibold"
                        style={{
                          color:
                            s.passRate >= 70
                              ? 'var(--status-success-text)'
                              : 'var(--status-warning-text)',
                        }}
                      >
                        {s.passRate}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <AdminAiStrategyChat />
    </div>
  );
};

const StatTile: React.FC<{label: string; value: string}> = ({label, value}) => (
  <div className="bb-card rounded-2xl p-5">
    <div className="text-xs font-medium" style={{color: 'var(--text-muted)'}}>{label}</div>
    <div className="text-2xl sm:text-3xl font-bold mt-1 tabular-data" style={{color: 'var(--brand-primary)'}}>
      {value}
    </div>
  </div>
);

export default AnalyticsView;
