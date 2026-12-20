import React, {useState} from 'react';
import * as XLSX from 'xlsx';
import {Upload, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {StreamType} from '../types/school';
import {detectHistoryLayout, pickColumn} from '../utils/excel';
import {NumericInput} from './NumericInput';

export const HistoricalImportWizard: React.FC<{onClose: () => void}> = ({onClose}) => {
  const {importHistoricalRecords} = useSchool();
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [detectedLayout, setDetectedLayout] = useState<'wide' | 'long'>('wide');
  const [defaultYearEc, setDefaultYearEc] = useState('2018');
  const [isOutsideSchool, setIsOutsideSchool] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target?.result as ArrayBuffer), {type: 'array'});
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {defval: ''});
        setRawRows(rows);
        setDetectedLayout(detectHistoryLayout(rows));
        setMessage(`Loaded ${rows.length} row(s). Auto-detected ${detectHistoryLayout(rows).toUpperCase()} layout.`);
      } catch {
        setMessage('Could not parse file. Upload a valid .xlsx or .csv ledger.');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleCommit = async () => {
    if (rawRows.length === 0) return;
    setBusy(true);
    try {
      const grouped = new Map<string, {
        studentId?: string;
        fullName: string;
        academicYearEc: string;
        grade: number;
        stream: StreamType;
        schoolName: string;
        scores: number[];
        subjects: Record<string, number>;
      }>();

      rawRows.forEach((row) => {
        const fullName = pickColumn(row, ['fullName', 'full name', 'student name', 'name']);
        if (!fullName) return;
        const studentId = pickColumn(row, ['student id', 'enr', 'id']) || undefined;
        const year = pickColumn(row, ['year', 'academic year', 'ec']) || defaultYearEc;
        const grade = parseInt(pickColumn(row, ['grade', 'class']) || '9', 10) || 9;
        const rawStream = pickColumn(row, ['stream']);
        const stream: StreamType = /natural/i.test(rawStream)
          ? 'Natural Science'
          : /social/i.test(rawStream)
            ? 'Social Science'
            : 'General';
        const schoolName = pickColumn(row, ['school', 'previous school']) || (isOutsideSchool ? 'Previous School' : 'Biftu Bari Secondary School');
        const key = `${studentId || fullName.toLowerCase()}_${year}_${grade}`;

        const curr = grouped.get(key) || {
          studentId,
          fullName,
          academicYearEc: year,
          grade,
          stream,
          schoolName,
          scores: [],
          subjects: {},
        };

        if (detectedLayout === 'long') {
          const subj = pickColumn(row, ['subject', 'course']) || 'General';
          const score = Number(pickColumn(row, ['score', 'mark', 'total', 'average'])) || 0;
          curr.subjects[subj] = score;
          curr.scores.push(score);
        } else {
          const avgCol = Number(pickColumn(row, ['average', 'avg', 'yearly avg', 'total']));
          if (!Number.isNaN(avgCol) && avgCol > 0) {
            curr.scores.push(avgCol);
          }
          Object.entries(row).forEach(([k, v]) => {
            if (/(name|id|year|grade|section|stream|school|gender|phone|remark|avg|average)/i.test(k)) return;
            const n = Number(v);
            if (!Number.isNaN(n) && n >= 0 && n <= 100 && String(v).trim() !== '') {
              curr.subjects[k] = n;
              if (!avgCol) curr.scores.push(n);
            }
          });
        }
        grouped.set(key, curr);
      });

      const entries = Array.from(grouped.values()).map((g) => ({
        studentId: g.studentId,
        fullName: g.fullName,
        academicYearEc: g.academicYearEc,
        grade: g.grade,
        stream: g.stream,
        schoolName: g.schoolName,
        average: g.scores.length
          ? Number((g.scores.reduce((a, b) => a + b, 0) / g.scores.length).toFixed(1))
          : 0,
        subjects: g.subjects,
        isOutsideSchool,
      }));

      const res = await importHistoricalRecords({entries});
      setMessage(`Done! Imported ${res.imported} legacy archive record(s) with isLegacyArchive enabled.`);
      window.setTimeout(onClose, 1100);
    } finally {
      setBusy(false);
    }
  };

  const previewHeaders = rawRows.length > 0 ? Object.keys(rawRows[0]).slice(0, 6) : [];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Import Historical Years and Transcripts"
    >
      <div className="bb-card w-full max-w-2xl rounded-2xl p-6 space-y-4 my-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Bulk Import Historical Years & Transcripts</h2>
          <button type="button" onClick={onClose} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
          Supports wide (subject columns) and long (Subject + Score rows) .xlsx/.csv ledgers. Records are flagged <code>isLegacyArchive: true</code> so missing FIN/FAN/photos never trigger false Incomplete warnings.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium mb-1">Default Academic Year (E.C.)</label>
            <NumericInput
              inputMode="numeric"
              maxLength={4}
              min={1950}
              max={2099}
              defaultValue={2018}
              fieldLabel="Default Academic Year"
              value={defaultYearEc}
              onRawChange={setDefaultYearEc}
              onCommitString={setDefaultYearEc}
              placeholder="e.g., 2018"
              className="bb-input w-full tabular-data"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Record Destination</label>
            <select
              value={isOutsideSchool ? 'external' : 'internal'}
              onChange={(e) => setIsOutsideSchool(e.target.value === 'external')}
              className="bb-input w-full"
            >
              <option value="internal">Internal Biftu Bari Archive (schoolYearHistory)</option>
              <option value="external">Outside-School Transcript (previousTranscripts)</option>
            </select>
          </div>
        </div>

        <label className="bb-btn-secondary w-full inline-flex items-center justify-center gap-2 cursor-pointer text-sm">
          <Upload className="w-4 h-4" />
          <span>Choose .xlsx or .csv Historical Ledger</span>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} className="hidden" />
        </label>

        {message && (
          <p className="text-xs font-medium" style={{color: 'var(--brand-primary)'}}>
            {message}
          </p>
        )}

        {rawRows.length > 0 && (
          <div className="overflow-x-auto border rounded-xl" style={{borderColor: 'var(--border-subtle)'}}>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  {previewHeaders.map((h) => (
                    <th key={h} className="py-2 px-3 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                {rawRows.slice(0, 4).map((r, i) => (
                  <tr key={i}>
                    {previewHeaders.map((h) => (
                      <td key={h} className="py-2 px-3 truncate max-w-[140px]">
                        {String(r[h] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="bb-btn-secondary">Cancel</button>
          <button
            type="button"
            disabled={rawRows.length === 0 || busy}
            onClick={handleCommit}
            className="bb-btn-primary"
          >
            {busy ? 'Importing...' : `Import ${rawRows.length} Row(s)`}
          </button>
        </div>
      </div>
    </div>
  );
};
