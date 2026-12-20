import React, {useMemo} from 'react';
import {useSchool} from '../context/SchoolContext';

export const AnalyticsView: React.FC = () => {
  const {snapshot, visibleStudents, settings} = useSchool();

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

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Active Enrollment" value={String(data.totalActive)} />
        <StatTile label="Female Share" value={`${data.femalePct}%`} />
        <StatTile label="Mean Score" value={data.totalMarksAvg} />
        <StatTile label="Pass Rate (>=50)" value={`${data.overallPassRate}%`} />
      </div>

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
