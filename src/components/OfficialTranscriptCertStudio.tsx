import React, {useEffect, useMemo, useState} from 'react';
import {
  Download,
  FileText,
  Printer,
  RotateCcw,
  ScrollText,
  Share2,
} from 'lucide-react';
import QRCode from 'qrcode';
import {useSchool} from '../context/SchoolContext';
import type {ClassFolder, StudentRecord} from '../types/school';
import {compareStudentsByRollThenName} from '../utils/ethiopianDate';
import {savePdfCrossPlatform} from '../utils/idCardPdf';
import {
  buildInitialOfficialDocState,
  buildOfficialDocsPdfBlob,
  computeYearColumnTotals,
  formatLeavingRefNo,
  formatTranscriptSerial,
  OFFICIAL_TRANSCRIPT_SUBJECTS,
  resolveCellAve,
  type OfficialDocFormState,
  type OfficialDocMode,
} from '../utils/officialTranscriptCert';
import {buildStudentVerificationUrl} from '../utils/qrVerify';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

interface Props {
  scopedFolders: ClassFolder[];
}

/** Decorative SVG corner medallion matching the high-DPI canvas PDF frame. */
const CornerMedallion: React.FC<{className: string}> = ({className}) => (
  <svg
    viewBox="0 0 36 36"
    className={`w-7 h-7 pointer-events-none select-none bg-white ${className}`}
    aria-hidden="true"
  >
    <rect x="1" y="1" width="34" height="34" fill="#FFFFFF" stroke="#0B2545" strokeWidth="3" />
    <rect x="7" y="7" width="22" height="22" fill="none" stroke="#1E293B" strokeWidth="1.2" />
    <polygon points="18,10 26,18 18,26 10,18" fill="#0B2545" />
    <circle cx="18" cy="18" r="2.5" fill="#FFFFFF" />
  </svg>
);

const CircularSealSvg: React.FC<{
  topLabel: string;
  midLabel: string;
  color?: string;
  className?: string;
}> = ({topLabel, midLabel, color = '#1E40AF', className = ''}) => (
  <svg
    viewBox="0 0 120 120"
    className={`pointer-events-none select-none opacity-80 ${className}`}
    aria-hidden="true"
  >
    <circle cx="60" cy="60" r="55" fill="none" stroke={color} strokeWidth="3" />
    <circle cx="60" cy="60" r="48" fill="none" stroke={color} strokeWidth="1.2" />
    <circle cx="60" cy="60" r="30" fill="none" stroke={color} strokeWidth="1" />
    <text x="60" y="34" textAnchor="middle" fill={color} fontSize="8.5" fontWeight="700">
      {topLabel}
    </text>
    <text x="60" y="63" textAnchor="middle" fill={color} fontSize="12" fontWeight="800">
      {midLabel}
    </text>
    <text x="60" y="92" textAnchor="middle" fill={color} fontSize="7.5" fontWeight="700">
      KORE WOREDA
    </text>
  </svg>
);

export const OfficialTranscriptCertStudio: React.FC<Props> = ({scopedFolders}) => {
  const {snapshot, settings, isAdmin, updateSettings, consumeOfficialDocSerial, showToast} =
    useSchool();

  const [folderId, setFolderId] = useState<string>(scopedFolders[0]?.id || 'ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [docMode, setDocMode] = useState<OfficialDocMode>('both');
  const [editorTab, setEditorTab] = useState<'details' | 'marks' | 'signoffs'>('details');
  const [autoIncrementOnExport, setAutoIncrementOnExport] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');

  const availableStudents = useMemo(() => {
    const base = snapshot.students.filter((s) => {
      if (s.deletedAt) return false;
      if (folderId === 'ALL') {
        return isAdmin || scopedFolders.some((f) => f.id === s.folderId);
      }
      return s.folderId === folderId;
    });
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? base.filter((s) => `${s.fullName} ${s.id} ${s.oebStuCode || ''}`.toLowerCase().includes(q))
      : base;
    return filtered.sort(compareStudentsByRollThenName);
  }, [folderId, isAdmin, scopedFolders, searchQuery, snapshot.students]);

  useEffect(() => {
    if (
      availableStudents.length > 0 &&
      !availableStudents.some((s) => s.id === selectedStudentId)
    ) {
      setSelectedStudentId(availableStudents[0].id);
    }
  }, [availableStudents, selectedStudentId]);

  const student: StudentRecord | undefined = useMemo(
    () => availableStudents.find((s) => s.id === selectedStudentId) || availableStudents[0],
    [availableStudents, selectedStudentId],
  );

  const [form, setForm] = useState<OfficialDocFormState | null>(null);

  // Re-initialize form when selected student changes
  useEffect(() => {
    if (!student) {
      setForm(null);
      return;
    }
    setForm(buildInitialOfficialDocState(student, snapshot, docMode));
    // Intentionally reset on student change only so edits survive mode switches
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student?.id]);

  // Keep docMode synced on form without wiping edits
  useEffect(() => {
    setForm((prev) => (prev ? {...prev, mode: docMode} : prev));
  }, [docMode]);

  // Generate QR verification preview
  useEffect(() => {
    if (!student) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    const verifyUrl = buildStudentVerificationUrl(student);
    QRCode.toDataURL(verifyUrl, {
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [student, settings.publicSiteUrl]);

  const logoUrl = useMemo(() => getEffectiveSchoolLogo(settings), [settings]);
  const stampUrl = settings.media.schoolStamp;
  const directorSigUrl = settings.media.directorSignature;

  const canShareFiles =
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';

  const handleResetFromRecords = () => {
    if (!student) return;
    setForm(buildInitialOfficialDocState(student, snapshot, docMode));
    showToast('Reloaded marks and identity from student records.');
  };

  const handleExportPdf = async (preferShare = false) => {
    if (!student || !form) return;
    setExporting(true);
    try {
      const exportForm: OfficialDocFormState = {...form, mode: docMode};
      const blob = await buildOfficialDocsPdfBlob(exportForm, student, snapshot);
      const safeName = student.fullName.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
      const suffix =
        docMode === 'transcript'
          ? `Transcript_${exportForm.serialNo}`
          : docMode === 'leaving'
            ? 'Leaving_Certificate'
            : `Transcript_and_Leaving_Cert_${exportForm.serialNo}`;
      const filename = `${safeName || student.id}_${suffix}.pdf`;
      await savePdfCrossPlatform(blob, filename, null, preferShare);

      if (autoIncrementOnExport && isAdmin) {
        const nextSerials = consumeOfficialDocSerial(docMode);
        const nextTranscriptSeq =
          docMode === 'transcript' || docMode === 'both'
            ? nextSerials.transcriptSeq + 1
            : settings.nextTranscriptSeq ?? 6055;
        const nextLeavingSeq =
          docMode === 'leaving' || docMode === 'both'
            ? nextSerials.leavingSeq + 1
            : settings.nextLeavingCertSeq ?? 1;
        setForm((prev) =>
          prev
            ? {
                ...prev,
                serialNo: formatTranscriptSerial(nextTranscriptSeq),
                leavingRefNo: formatLeavingRefNo(nextLeavingSeq, settings.academicYear),
              }
            : prev,
        );
        if (exportForm.recordOfficerName.trim()) {
          updateSettings({recordOfficerName: exportForm.recordOfficerName.trim()});
        }
      }

      showToast(`Saved ${filename}`);
    } catch {
      showToast('Could not generate PDF. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const updateYearField = (yearIdx: number, field: 'yearEc' | 'rank', value: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const years = [...prev.years] as OfficialDocFormState['years'];
      years[yearIdx] = {...years[yearIdx], [field]: value};
      return {...prev, years};
    });
  };

  const updateScoreCell = (
    yearIdx: number,
    subject: string,
    field: 's1' | 's2' | 'ave',
    value: string,
  ) => {
    const clean = value.replace(/[^0-9.]/g, '').slice(0, 5);
    setForm((prev) => {
      if (!prev) return prev;
      const years = [...prev.years] as OfficialDocFormState['years'];
      const col = years[yearIdx];
      const existing = col.scores[subject] || {s1: '', s2: '', ave: ''};
      years[yearIdx] = {
        ...col,
        scores: {
          ...col.scores,
          [subject]: {...existing, [field]: clean},
        },
      };
      return {...prev, years};
    });
  };

  const initials = (form?.studentName || student?.fullName || 'ST')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const showTranscript = docMode === 'transcript' || docMode === 'both';
  const showLeaving = docMode === 'leaving' || docMode === 'both';

  return (
    <div className="space-y-6">
      {/* Studio Controls & Action Bar */}
      <div className="no-print bb-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <ScrollText className="w-5 h-5 text-[#D99B26]" />
              <span>Official Transcript &amp; Leaving Certificate Studio</span>
            </h2>
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              Pixel-faithful Biftu Bari Secondary School 4-year cumulative transcript &amp; school leaving certificate with trilingual header, ornamental frame, overlapping seal, red serial number, and QR verification.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!student || !form}
              onClick={() => window.print()}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[42px]"
            >
              <Printer className="w-4 h-4" />
              <span>Print Preview</span>
            </button>
            <button
              type="button"
              disabled={!student || !form || exporting}
              onClick={() => void handleExportPdf(false)}
              className="bb-btn-primary inline-flex items-center gap-1.5 text-xs min-h-[42px]"
            >
              <Download className="w-4 h-4" />
              <span>
                {exporting
                  ? 'Rendering High-DPI PDF...'
                  : 'Save Official Transcript & Leaving Certificate (PDF)'}
              </span>
            </button>
            {canShareFiles && (
              <button
                type="button"
                disabled={!student || !form || exporting}
                onClick={() => void handleExportPdf(true)}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[42px]"
              >
                <Share2 className="w-4 h-4" />
                <span>Share</span>
              </button>
            )}
          </div>
        </div>

        {/* Selector Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
          <div>
            <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
              Section Filter
            </label>
            <select
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="bb-input w-full text-sm"
            >
              {isAdmin && <option value="ALL">All Sections ({snapshot.students.filter((s) => !s.deletedAt).length})</option>}
              {scopedFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
              Search Student
            </label>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name, ENR ID, or OEB..."
              className="bb-input w-full text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
              Select Student ({availableStudents.length})
            </label>
            <select
              value={student?.id || ''}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="bb-input w-full text-sm"
            >
              {availableStudents.length === 0 ? (
                <option value="">No students found</option>
              ) : (
                availableStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.id})
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
              PDF Export Mode
            </label>
            <select
              value={docMode}
              onChange={(e) => setDocMode(e.target.value as OfficialDocMode)}
              className="bb-input w-full text-sm font-semibold"
            >
              <option value="both">2-Page Combined (Transcript + Leaving Cert)</option>
              <option value="transcript">Page 1 Only: Official Student Transcript</option>
              <option value="leaving">Page 2 Only: School Leaving Certificate</option>
            </select>
          </div>
        </div>

        {/* Inline Editable Form Tabs */}
        {form && student && (
          <div className="pt-2 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['details', 'Identity & Certificate Fields'],
                  ['marks', '4-Year Subject Scores (G9–G12)'],
                  ['signoffs', 'Serials & Signatories'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setEditorTab(key)}
                    className="min-h-[38px] px-3 rounded-lg text-xs font-bold border"
                    style={
                      editorTab === key
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: '#FFFFFF',
                            borderColor: 'transparent',
                          }
                        : {
                            backgroundColor: 'var(--surface-elevated)',
                            color: 'var(--text-primary)',
                            borderColor: 'var(--border-subtle)',
                          }
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                {isAdmin && (
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none" style={{color: 'var(--text-secondary)'}}>
                    <input
                      type="checkbox"
                      checked={autoIncrementOnExport}
                      onChange={(e) => setAutoIncrementOnExport(e.target.checked)}
                      className="rounded"
                    />
                    <span>Auto-increment Serial / Ref on PDF save</span>
                  </label>
                )}
                <button
                  type="button"
                  onClick={handleResetFromRecords}
                  className="bb-btn-secondary min-h-[36px] px-2.5 text-[11px] inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset from Records</span>
                </button>
              </div>
            </div>

            {editorTab === 'details' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Student Name</label>
                  <input
                    type="text"
                    value={form.studentName}
                    onChange={(e) => setForm({...form, studentName: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Sex</label>
                  <select
                    value={form.sex}
                    onChange={(e) => setForm({...form, sex: e.target.value})}
                    className="bb-input w-full text-xs"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Age</label>
                  <input
                    type="text"
                    value={form.age}
                    onChange={(e) => setForm({...form, age: e.target.value.replace(/\D/g, '').slice(0, 2)})}
                    className="bb-input w-full text-xs tabular-data"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>School Telephone</label>
                  <input
                    type="text"
                    value={form.schoolPhone}
                    onChange={(e) => setForm({...form, schoolPhone: e.target.value})}
                    className="bb-input w-full text-xs tabular-data"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Date of Admission (E.C.)</label>
                  <input
                    type="text"
                    value={form.admissionDateEc}
                    onChange={(e) => setForm({...form, admissionDateEc: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Date of Leaving (E.C.)</label>
                  <input
                    type="text"
                    value={form.leavingDateEc}
                    onChange={(e) => setForm({...form, leavingDateEc: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Attended From – To (E.C.)</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={form.yearsFromEc}
                      onChange={(e) => setForm({...form, yearsFromEc: e.target.value})}
                      placeholder="From"
                      className="bb-input w-1/2 text-xs tabular-data"
                    />
                    <input
                      type="text"
                      value={form.yearsToEc}
                      onChange={(e) => setForm({...form, yearsToEc: e.target.value})}
                      placeholder="To"
                      className="bb-input w-1/2 text-xs tabular-data"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Attended / Completed Grade</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={form.attendedGrade}
                      onChange={(e) => setForm({...form, attendedGrade: e.target.value})}
                      placeholder="Grade"
                      className="bb-input w-1/2 text-xs tabular-data"
                    />
                    <input
                      type="text"
                      value={form.completedGrade}
                      onChange={(e) => setForm({...form, completedGrade: e.target.value})}
                      placeholder="Completed"
                      className="bb-input w-1/2 text-xs tabular-data"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Conduct (Auto from Logs)</label>
                  <input
                    type="text"
                    value={form.conduct}
                    onChange={(e) => setForm({...form, conduct: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Reason for Leaving</label>
                  <select
                    value={form.reasonForLeaving}
                    onChange={(e) => setForm({...form, reasonForLeaving: e.target.value})}
                    className="bb-input w-full text-xs"
                  >
                    <option value="Transferred">Transferred</option>
                    <option value="Graduated">Graduated</option>
                    <option value="Family Relocation">Family Relocation</option>
                    <option value="Personal Reason">Personal Reason</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Transcript Comments</label>
                  <input
                    type="text"
                    value={form.comments}
                    onChange={(e) => setForm({...form, comments: e.target.value})}
                    placeholder="Optional remarks printed on transcript..."
                    className="bb-input w-full text-xs"
                  />
                </div>
              </div>
            )}

            {editorTab === 'signoffs' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Red Serial No. (Transcript)</label>
                  <input
                    type="text"
                    value={form.serialNo}
                    onChange={(e) => setForm({...form, serialNo: e.target.value.replace(/\D/g, '').slice(0, 8)})}
                    className="bb-input w-full text-xs font-mono text-red-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Leaving Cert Ref. No.</label>
                  <input
                    type="text"
                    value={form.leavingRefNo}
                    onChange={(e) => setForm({...form, leavingRefNo: e.target.value})}
                    className="bb-input w-full text-xs tabular-data"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Certificate Issue Date (E.C.)</label>
                  <input
                    type="text"
                    value={form.issueDateEc}
                    onChange={(e) => setForm({...form, issueDateEc: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Record Office Name</label>
                  <input
                    type="text"
                    value={form.recordOfficerName}
                    onChange={(e) => setForm({...form, recordOfficerName: e.target.value})}
                    placeholder="Record Officer full name"
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Record Office Date</label>
                  <input
                    type="text"
                    value={form.recordOfficerDate}
                    onChange={(e) => setForm({...form, recordOfficerDate: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div className="hidden lg:block" />
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Principal Name</label>
                  <input
                    type="text"
                    value={form.principalName}
                    onChange={(e) => setForm({...form, principalName: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>Principal Date</label>
                  <input
                    type="text"
                    value={form.principalDate}
                    onChange={(e) => setForm({...form, principalDate: e.target.value})}
                    className="bb-input w-full text-xs"
                  />
                </div>
              </div>
            )}

            {editorTab === 'marks' && (
              <div className="space-y-2">
                <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                  Edit any historical, transfer, or current-year mark directly below. Leave <strong>Ave</strong> blank to auto-calculate from Sem I &amp; Sem II.
                </p>
                <div className="overflow-x-auto rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                  <table className="w-full text-[11px] border-collapse min-w-[920px]">
                    <thead>
                      <tr style={{backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)'}}>
                        <th className="py-2 px-2 text-left border-b border-r font-bold min-w-[140px]" style={{borderColor: 'var(--border-subtle)'}} rowSpan={2}>
                          Subject
                        </th>
                        {form.years.map((col, yi) => (
                          <th
                            key={`edit-yr-${col.grade}`}
                            colSpan={3}
                            className="py-1.5 px-1.5 border-b border-r text-center"
                            style={{borderColor: 'var(--border-subtle)'}}
                          >
                            <div className="flex items-center justify-center gap-1.5 font-bold">
                              <span>Grade {col.grade}</span>
                              <input
                                type="text"
                                value={col.yearEc}
                                onChange={(e) => updateYearField(yi, 'yearEc', e.target.value.replace(/\D/g, '').slice(0, 4))}
                                placeholder="Year"
                                className="w-12 px-1 py-0.5 text-[10px] rounded border text-center tabular-data"
                                style={{borderColor: 'var(--border-strong)', backgroundColor: 'var(--surface-card)'}}
                              />
                              <input
                                type="text"
                                value={col.rank}
                                onChange={(e) => updateYearField(yi, 'rank', e.target.value.replace(/\D/g, '').slice(0, 3))}
                                placeholder="Rk"
                                className="w-9 px-1 py-0.5 text-[10px] rounded border text-center tabular-data"
                                style={{borderColor: 'var(--border-strong)', backgroundColor: 'var(--surface-card)'}}
                              />
                            </div>
                          </th>
                        ))}
                      </tr>
                      <tr style={{backgroundColor: 'var(--surface-elevated)', color: 'var(--text-muted)'}}>
                        {form.years.map((col) => (
                          <React.Fragment key={`edit-subhead-${col.grade}`}>
                            <th className="py-1 px-1 border-b border-r text-center font-semibold" style={{borderColor: 'var(--border-subtle)'}}>S1</th>
                            <th className="py-1 px-1 border-b border-r text-center font-semibold" style={{borderColor: 'var(--border-subtle)'}}>S2</th>
                            <th className="py-1 px-1 border-b border-r text-center font-bold" style={{borderColor: 'var(--border-subtle)'}}>Ave</th>
                          </React.Fragment>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {OFFICIAL_TRANSCRIPT_SUBJECTS.map((subName) => (
                        <tr key={`edit-row-${subName}`} className="border-b" style={{borderColor: 'var(--border-subtle)'}}>
                          <td className="py-1 px-2 font-semibold border-r whitespace-nowrap" style={{borderColor: 'var(--border-subtle)'}}>
                            {subName}
                          </td>
                          {form.years.map((col, yi) => {
                            const cell = col.scores[subName] || {s1: '', s2: '', ave: ''};
                            return (
                              <React.Fragment key={`edit-${col.grade}-${subName}`}>
                                <td className="p-0.5 border-r" style={{borderColor: 'var(--border-subtle)'}}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={cell.s1}
                                    onChange={(e) => updateScoreCell(yi, subName, 's1', e.target.value)}
                                    className="w-full min-w-[38px] text-center py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#0B3B8C] tabular-data"
                                  />
                                </td>
                                <td className="p-0.5 border-r" style={{borderColor: 'var(--border-subtle)'}}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={cell.s2}
                                    onChange={(e) => updateScoreCell(yi, subName, 's2', e.target.value)}
                                    className="w-full min-w-[38px] text-center py-1 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#0B3B8C] tabular-data"
                                  />
                                </td>
                                <td className="p-0.5 border-r" style={{borderColor: 'var(--border-subtle)'}}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={cell.ave}
                                    placeholder={
                                      (() => {
                                        const av = resolveCellAve(cell);
                                        return av !== null ? String(av) : '';
                                      })()
                                    }
                                    onChange={(e) => updateScoreCell(yi, subName, 'ave', e.target.value)}
                                    className="w-full min-w-[38px] text-center py-1 rounded font-bold bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#0B3B8C] tabular-data"
                                  />
                                </td>
                              </React.Fragment>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Empty State */}
      {!student || !form ? (
        <div className="bb-card rounded-2xl p-10 text-center space-y-2">
          <FileText className="w-8 h-8 mx-auto opacity-50" />
          <p className="text-sm font-semibold">Select a student to preview Official Transcript &amp; Leaving Certificate</p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* ============================================================== */}
          {/* PAGE 1: OFFICIAL 4-YEAR CUMULATIVE STUDENT TRANSCRIPT          */}
          {/* ============================================================== */}
          {showTranscript && (
            <article
              className="print-sheet relative mx-auto max-w-[900px] bg-white text-slate-900 shadow-lg p-3 sm:p-5"
              style={{
                fontFamily: '"Noto Sans Ethiopic", "Segoe UI", Arial, sans-serif',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
              }}
            >
              {/* Outer Ornamental Frame */}
              <div className="relative p-1.5" style={{border: '3px solid #0B2545'}}>
                <CornerMedallion className="absolute -top-2 -left-2" />
                <CornerMedallion className="absolute -top-2 -right-2" />
                <CornerMedallion className="absolute -bottom-2 -left-2" />
                <CornerMedallion className="absolute -bottom-2 -right-2" />

                <div className="p-1" style={{border: '1px dashed #1E293B'}}>
                  <div className="p-4 sm:p-6 space-y-4" style={{border: '1.5px solid #0B2545'}}>
                    {/* Red Serial Number */}
                    <div className="flex justify-end">
                      <span
                        className="font-mono font-bold text-sm sm:text-base tracking-wider tabular-data"
                        style={{color: '#B91C1C'}}
                      >
                        No. {form.serialNo}
                      </span>
                    </div>

                    {/* Trilingual Header Row */}
                    <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-4">
                      {/* Left Circular Emblem */}
                      <div
                        className="w-20 h-20 rounded-full overflow-hidden shrink-0 bg-white flex items-center justify-center"
                        style={{border: '2.5px solid #0B2545'}}
                      >
                        <img
                          src={logoUrl}
                          alt="Biftu Bari Secondary School Emblem"
                          className="w-full h-full object-cover"
                        />
                      </div>

                      {/* Centered Trilingual Text */}
                      <div className="flex-1 text-center space-y-1 min-w-0">
                        <div className="text-[11px] sm:text-xs font-extrabold leading-tight" style={{color: '#0B2545'}}>
                          MOOTUMMAA NAANNOO OROMIYAA GODINA ARSII LIXAA WAAJJIRA BARNOOTAA AANAA QOREE — MANA BARUMSA BIIFTUU BARII SAD. 2FFAA
                        </div>
                        <div className="text-[10px] sm:text-[11px] font-bold leading-tight text-slate-800">
                          OROMIA REGIONAL STATE WEST ARSI ZONE KORE WOREDA EDUCATION OFFICE — BIFTU BARI SECONDARY SCHOOL
                        </div>
                        <div className="text-[11px] font-semibold leading-tight" style={{color: '#0B2545'}}>
                          በኦሮሚያ ብሔራዊ ክልላዊ መንግስት የምዕራብ አርሲ ዞን ኮሬ ወረዳ ትምህርት ጽ/ቤት ቢፍቱ ባሪ 2ኛ ደረጃ ት/ቤት
                        </div>
                        <h3
                          className="pt-2 text-2xl sm:text-3xl font-extrabold inline-block border-b-2 pb-0.5"
                          style={{
                            color: '#0B2545',
                            borderColor: '#0B2545',
                            fontFamily: 'Georgia, "Times New Roman", serif',
                          }}
                        >
                          Student Transcript
                        </h3>
                      </div>

                      {/* Right 3x4 Passport Portrait + Overlapping Seal */}
                      <div className="relative shrink-0 w-24 h-28 sm:w-[96px] sm:h-[120px]">
                        <div
                          className="w-full h-full bg-slate-50 overflow-hidden flex items-center justify-center"
                          style={{border: '2px solid #0B2545'}}
                        >
                          {student.identityPhotoRaw ? (
                            <img
                              src={student.identityPhotoRaw}
                              alt={form.studentName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="text-center">
                              <div className="text-xl font-extrabold text-[#0B2545]">{initials}</div>
                              <div className="text-[8px] font-semibold text-slate-500">3 × 4 PHOTO</div>
                            </div>
                          )}
                        </div>
                        {stampUrl ? (
                          <img
                            src={stampUrl}
                            alt="School Seal"
                            className="w-16 h-16 object-contain absolute -bottom-5 -left-6 opacity-80 pointer-events-none"
                          />
                        ) : (
                          <CircularSealSvg
                            topLabel="BIFTU BARI"
                            midLabel="S.S."
                            color="#0B3B8C"
                            className="w-16 h-16 absolute -bottom-5 -left-6"
                          />
                        )}
                      </div>
                    </div>

                    {/* Student Identity Strip */}
                    <div className="space-y-2 pt-2 text-xs sm:text-[13px]">
                      <div className="grid grid-cols-12 gap-3">
                        <div className="col-span-7 flex items-baseline gap-1.5">
                          <span className="font-bold whitespace-nowrap" style={{color: '#0B2545'}}>Name:</span>
                          <span className="flex-1 border-b border-slate-700 font-semibold px-1 truncate">{form.studentName}</span>
                        </div>
                        <div className="col-span-3 flex items-baseline gap-1.5">
                          <span className="font-bold whitespace-nowrap" style={{color: '#0B2545'}}>Sex:</span>
                          <span className="flex-1 border-b border-slate-700 font-semibold px-1">{form.sex}</span>
                        </div>
                        <div className="col-span-2 flex items-baseline gap-1.5">
                          <span className="font-bold whitespace-nowrap" style={{color: '#0B2545'}}>Age:</span>
                          <span className="flex-1 border-b border-slate-700 font-semibold px-1 tabular-data">{form.age}</span>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold whitespace-nowrap" style={{color: '#0B2545'}}>Date of Admission (E.C.):</span>
                          <span className="flex-1 border-b border-slate-700 font-semibold px-1 tabular-data">{form.admissionDateEc}</span>
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold whitespace-nowrap" style={{color: '#0B2545'}}>Date of Leaving (E.C.):</span>
                          <span className="flex-1 border-b border-slate-700 font-semibold px-1 tabular-data">{form.leavingDateEc}</span>
                        </div>
                      </div>
                    </div>

                    {/* 4-Year Cumulative 16-Row Academic Table */}
                    <div className="overflow-x-auto">
                      <table
                        className="w-full border-collapse text-[10px] sm:text-[11px]"
                        style={{border: '2px solid #0B2545'}}
                      >
                        <thead>
                          <tr className="bg-slate-100" style={{color: '#0B2545'}}>
                            <th
                              rowSpan={2}
                              className="py-1.5 px-2 text-left font-extrabold min-w-[128px]"
                              style={{border: '1.5px solid #0B2545'}}
                            >
                              Subject
                            </th>
                            {form.years.map((yr) => (
                              <th
                                key={`pv-yr-${yr.grade}`}
                                colSpan={3}
                                className="py-1 px-1 text-center font-bold"
                                style={{border: '1.5px solid #0B2545'}}
                              >
                                <div>Year {yr.yearEc || '____'} E.C</div>
                                <div>Grade {yr.grade}</div>
                              </th>
                            ))}
                          </tr>
                          <tr className="bg-slate-100" style={{color: '#0B2545'}}>
                            {form.years.map((yr) => (
                              <React.Fragment key={`pv-subhead-${yr.grade}`}>
                                <th className="py-1 px-0.5 text-center font-bold" style={{border: '1px solid #475569'}}>Sem I</th>
                                <th className="py-1 px-0.5 text-center font-bold" style={{border: '1px solid #475569'}}>Sem II</th>
                                <th className="py-1 px-0.5 text-center font-extrabold" style={{borderRight: '1.5px solid #0B2545', borderBottom: '1px solid #475569', borderTop: '1px solid #475569'}}>Ave</th>
                              </React.Fragment>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {OFFICIAL_TRANSCRIPT_SUBJECTS.map((subName, ri) => (
                            <tr key={subName} className={ri % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                              <td
                                className="py-1 px-2 font-semibold whitespace-nowrap"
                                style={{borderLeft: '1.5px solid #0B2545', borderRight: '1.5px solid #0B2545', borderBottom: '1px solid #94A3B8'}}
                              >
                                {subName}
                              </td>
                              {form.years.map((yr) => {
                                const cell = yr.scores[subName] || {s1: '', s2: '', ave: ''};
                                const aveVal = cell.ave.trim() || (() => {
                                  const av = resolveCellAve(cell);
                                  return av !== null ? String(av) : '';
                                })();
                                return (
                                  <React.Fragment key={`pv-${yr.grade}-${subName}`}>
                                    <td
                                      className="py-1 px-0.5 text-center tabular-data"
                                      style={{borderRight: '1px solid #CBD5E1', borderBottom: '1px solid #94A3B8'}}
                                    >
                                      {cell.s1}
                                    </td>
                                    <td
                                      className="py-1 px-0.5 text-center tabular-data"
                                      style={{borderRight: '1px solid #CBD5E1', borderBottom: '1px solid #94A3B8'}}
                                    >
                                      {cell.s2}
                                    </td>
                                    <td
                                      className="py-1 px-0.5 text-center font-bold tabular-data"
                                      style={{color: '#0B2545', borderRight: '1.5px solid #0B2545', borderBottom: '1px solid #94A3B8'}}
                                    >
                                      {aveVal}
                                    </td>
                                  </React.Fragment>
                                );
                              })}
                            </tr>
                          ))}
                          {(() => {
                            const totals = form.years.map((c) => computeYearColumnTotals(c));
                            return (
                              <>
                                <tr className="bg-slate-100 font-extrabold" style={{color: '#0B2545'}}>
                                  <td className="py-1.5 px-2" style={{border: '1.5px solid #0B2545'}}>Total</td>
                                  {totals.map((t, i) => (
                                    <React.Fragment key={`pv-tot-${i}`}>
                                      <td className="py-1.5 px-0.5 text-center tabular-data" style={{border: '1px solid #475569'}}>{t.s1Total}</td>
                                      <td className="py-1.5 px-0.5 text-center tabular-data" style={{border: '1px solid #475569'}}>{t.s2Total}</td>
                                      <td className="py-1.5 px-0.5 text-center tabular-data" style={{borderRight: '1.5px solid #0B2545', borderBottom: '1px solid #475569', borderTop: '1px solid #475569'}}>{t.aveTotal}</td>
                                    </React.Fragment>
                                  ))}
                                </tr>
                                <tr className="bg-slate-100 font-extrabold" style={{color: '#0B2545'}}>
                                  <td className="py-1.5 px-2" style={{border: '1.5px solid #0B2545'}}>Average</td>
                                  {totals.map((t, i) => (
                                    <React.Fragment key={`pv-avg-${i}`}>
                                      <td className="py-1.5 px-0.5 text-center tabular-data" style={{border: '1px solid #475569'}}>{t.s1Avg}</td>
                                      <td className="py-1.5 px-0.5 text-center tabular-data" style={{border: '1px solid #475569'}}>{t.s2Avg}</td>
                                      <td className="py-1.5 px-0.5 text-center tabular-data" style={{borderRight: '1.5px solid #0B2545', borderBottom: '1px solid #475569', borderTop: '1px solid #475569'}}>{t.aveAvg}</td>
                                    </React.Fragment>
                                  ))}
                                </tr>
                                <tr className="bg-indigo-50/70 font-extrabold" style={{color: '#0B2545'}}>
                                  <td className="py-1.5 px-2" style={{border: '1.5px solid #0B2545'}}>Rank</td>
                                  {form.years.map((yr) => (
                                    <td
                                      key={`pv-rank-${yr.grade}`}
                                      colSpan={3}
                                      className="py-1.5 px-1 text-center tabular-data"
                                      style={{border: '1.5px solid #0B2545'}}
                                    >
                                      {yr.rank ? `#${yr.rank}` : ''}
                                    </td>
                                  ))}
                                </tr>
                              </>
                            );
                          })()}
                        </tbody>
                      </table>
                    </div>

                    {/* Comments & Official Note */}
                    <div className="space-y-2 text-xs pt-1">
                      <div className="flex items-baseline gap-2">
                        <span className="font-bold whitespace-nowrap" style={{color: '#0B2545'}}>Comments:</span>
                        <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1">{form.comments}</span>
                      </div>
                      <p className="text-[11px] font-bold pt-1" style={{color: '#0B2545'}}>
                        Notes:- Erasure, Alteration, deletion or Absence of the school seal invalidate this transcripts.
                      </p>
                    </div>

                    {/* Dual Sign-Off Footer */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 text-xs">
                      {/* Left: Record office */}
                      <div className="relative space-y-3 pr-2">
                        <div className="text-sm font-extrabold underline" style={{color: '#0B2545'}}>
                          Record office
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>Name:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1">{form.recordOfficerName}</span>
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>Signature:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px]" />
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>Date:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1 tabular-data">{form.recordOfficerDate}</span>
                        </div>
                        <CircularSealSvg
                          topLabel="RECORD OFFICE"
                          midLabel="B.B.S.S."
                          color="#1E40AF"
                          className="w-20 h-20 absolute right-1 bottom-0"
                        />
                      </div>

                      {/* Right: Principal */}
                      <div className="relative space-y-3 pl-0 sm:pl-2">
                        <div className="text-sm font-extrabold underline" style={{color: '#0B2545'}}>
                          Principal
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>Name:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1">{form.principalName}</span>
                        </div>
                        <div className="flex items-baseline gap-1.5 relative">
                          <span className="font-bold" style={{color: '#0B2545'}}>Signature:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[24px] relative">
                            {directorSigUrl && (
                              <img
                                src={directorSigUrl}
                                alt="Director Signature"
                                className="h-9 object-contain absolute left-2 -bottom-1 pointer-events-none"
                              />
                            )}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>Date:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1 tabular-data">{form.principalDate}</span>
                        </div>
                        {stampUrl ? (
                          <img
                            src={stampUrl}
                            alt="Official School Seal"
                            className="w-20 h-20 object-contain absolute right-2 bottom-0 opacity-80 pointer-events-none"
                          />
                        ) : (
                          <CircularSealSvg
                            topLabel="BIFTU BARI"
                            midLabel="SCHOOL"
                            color="#0B2545"
                            className="w-20 h-20 absolute right-2 bottom-0"
                          />
                        )}
                      </div>
                    </div>

                    {/* Footer ID + QR Badge */}
                    <div className="flex items-end justify-between gap-3 pt-3 border-t border-slate-200">
                      <div className="text-[10px] font-semibold text-slate-500 tabular-data">
                        Student ID: {student.id}
                        {student.oebStuCode ? ` • OEB STU ID: ${student.oebStuCode}` : ''}
                        {' • '}Biftu Bari Secondary School Official Archive
                      </div>
                      {qrDataUrl && (
                        <div className="p-1 border border-[#0B2545] bg-white text-center shrink-0">
                          <img src={qrDataUrl} alt="Verify QR" className="w-14 h-14 mx-auto" />
                          <div className="text-[7px] font-bold tracking-wider text-[#0B2545]">
                            SCAN TO VERIFY
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </article>
          )}

          {/* ============================================================== */}
          {/* PAGE 2: OFFICIAL SCHOOL LEAVING CERTIFICATE                    */}
          {/* ============================================================== */}
          {showLeaving && (
            <article
              className="print-sheet relative mx-auto max-w-[900px] bg-white text-slate-900 shadow-lg p-3 sm:p-5"
              style={{
                fontFamily: '"Noto Sans Ethiopic", "Segoe UI", Arial, sans-serif',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
              }}
            >
              <div className="relative p-1.5" style={{border: '3px solid #0B2545'}}>
                <CornerMedallion className="absolute -top-2 -left-2" />
                <CornerMedallion className="absolute -top-2 -right-2" />
                <CornerMedallion className="absolute -bottom-2 -left-2" />
                <CornerMedallion className="absolute -bottom-2 -right-2" />

                <div className="p-1" style={{border: '1px dashed #1E293B'}}>
                  <div className="p-5 sm:p-8 space-y-6" style={{border: '1.5px solid #0B2545'}}>
                    {/* Top-right Ref No & Date */}
                    <div className="text-right text-xs sm:text-[13px] font-bold tabular-data space-y-0.5" style={{color: '#0B2545'}}>
                      <div>REF. NO. {form.leavingRefNo}</div>
                      <div className="text-slate-800">DATE: {form.issueDateEc} (E.C.)</div>
                    </div>

                    {/* Header Row */}
                    <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-4">
                      <div
                        className="w-20 h-20 rounded-full overflow-hidden shrink-0 bg-white flex items-center justify-center"
                        style={{border: '2.5px solid #0B2545'}}
                      >
                        <img
                          src={logoUrl}
                          alt="Biftu Bari Secondary School Emblem"
                          className="w-full h-full object-cover"
                        />
                      </div>

                      <div className="flex-1 text-center space-y-1">
                        <div className="text-sm sm:text-base font-extrabold" style={{color: '#0B2545'}}>
                          MANA BARUMSA BIIFTUU BARII SAD. 2FFAA
                        </div>
                        <div className="text-xs sm:text-sm font-bold text-slate-800">
                          BIFTU BARI SECONDARY SCHOOL
                        </div>
                        <div className="text-[11px] font-medium text-slate-600">
                          Kore Woreda, West Arsi Zone, Oromia Regional State, Ethiopia
                        </div>
                        <div className="text-xs font-bold tabular-data pt-1" style={{color: '#0B2545'}}>
                          TELEPHONE: {form.schoolPhone || '046 211 00 00'}
                        </div>
                      </div>

                      <div className="relative shrink-0 w-24 h-28 sm:w-[96px] sm:h-[120px]">
                        <div
                          className="w-full h-full bg-slate-50 overflow-hidden flex items-center justify-center"
                          style={{border: '2px solid #0B2545'}}
                        >
                          {student.identityPhotoRaw ? (
                            <img
                              src={student.identityPhotoRaw}
                              alt={form.studentName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="text-center">
                              <div className="text-xl font-extrabold text-[#0B2545]">{initials}</div>
                              <div className="text-[8px] font-semibold text-slate-500">3 × 4 PHOTO</div>
                            </div>
                          )}
                        </div>
                        {stampUrl ? (
                          <img
                            src={stampUrl}
                            alt="School Seal"
                            className="w-16 h-16 object-contain absolute -bottom-5 -left-6 opacity-80 pointer-events-none"
                          />
                        ) : (
                          <CircularSealSvg
                            topLabel="BIFTU BARI"
                            midLabel="S.S."
                            color="#0B3B8C"
                            className="w-16 h-16 absolute -bottom-5 -left-6"
                          />
                        )}
                      </div>
                    </div>

                    {/* Ornamental Double Divider */}
                    <div className="space-y-1">
                      <div className="h-[2.5px]" style={{backgroundColor: '#0B2545'}} />
                      <div className="h-[1px]" style={{backgroundColor: '#0B2545'}} />
                    </div>

                    {/* Title */}
                    <div className="text-center space-y-2 pt-2">
                      <h3
                        className="text-2xl sm:text-3xl font-extrabold tracking-wide"
                        style={{color: '#0B2545', fontFamily: 'Georgia, "Times New Roman", serif'}}
                      >
                        SCHOOL LEAVING CERTIFICATE
                      </h3>
                      <div
                        className="inline-block text-sm sm:text-base font-bold tracking-widest border-b-2 pb-0.5"
                        style={{color: '#1E293B', borderColor: '#0B2545', fontFamily: 'Georgia, "Times New Roman", serif'}}
                      >
                        TO WHOM IT MAY CONCERN
                      </div>
                    </div>

                    {/* Body Fields */}
                    <div className="space-y-5 pt-4 text-sm sm:text-[15px]">
                      <div className="flex items-baseline gap-2">
                        <span className="font-extrabold whitespace-nowrap" style={{color: '#0B2545'}}>
                          NAME OF STUDENT:
                        </span>
                        <span className="flex-1 border-b-2 border-[#0B2545] font-bold px-2 uppercase">
                          {form.studentName}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        <div className="flex items-baseline gap-2">
                          <span className="font-extrabold whitespace-nowrap" style={{color: '#0B2545'}}>
                            SEX:
                          </span>
                          <span className="flex-1 border-b-2 border-[#0B2545] font-bold px-2 uppercase">
                            {form.sex}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2">
                          <span className="font-extrabold whitespace-nowrap" style={{color: '#0B2545'}}>
                            AGE:
                          </span>
                          <span className="flex-1 border-b-2 border-[#0B2545] font-bold px-2 uppercase tabular-data">
                            {form.age ? `${form.age} YEARS` : ''}
                          </span>
                        </div>
                      </div>

                      <p
                        className="leading-loose text-sm sm:text-base font-semibold pt-2"
                        style={{fontFamily: 'Georgia, "Times New Roman", serif', color: '#0F172A'}}
                      >
                        THIS IS TO CERTIFY THAT ABOVE MENTIONED WAS IN OUR SCHOOL FROM{' '}
                        <span className="px-2 border-b-2 border-[#0B2545] font-bold tabular-data">
                          {form.yearsFromEc || '____'}
                        </span>{' '}
                        E.C TO{' '}
                        <span className="px-2 border-b-2 border-[#0B2545] font-bold tabular-data">
                          {form.yearsToEc || '____'}
                        </span>{' '}
                        E.C IN GRADE{' '}
                        <span className="px-2 border-b-2 border-[#0B2545] font-bold tabular-data">
                          {form.attendedGrade || '__'}
                        </span>
                        . {form.sex.toLowerCase() === 'female' ? 'SHE' : 'HE'} HAS COMPLETED GRADE{' '}
                        <span className="px-2 border-b-2 border-[#0B2545] font-bold tabular-data">
                          {form.completedGrade || '__'}
                        </span>
                        .
                      </p>

                      <div className="flex items-baseline gap-2 pt-2">
                        <span className="font-extrabold whitespace-nowrap" style={{color: '#0B2545'}}>
                          CONDUCT:
                        </span>
                        <span className="flex-1 border-b-2 border-[#0B2545] font-bold px-2 uppercase">
                          {form.conduct}
                        </span>
                      </div>

                      <div className="flex items-baseline gap-2">
                        <span className="font-extrabold whitespace-nowrap" style={{color: '#0B2545'}}>
                          REASON FOR LEAVING:
                        </span>
                        <span className="flex-1 border-b-2 border-[#0B2545] font-bold px-2 uppercase">
                          {form.reasonForLeaving}
                        </span>
                      </div>
                    </div>

                    {/* Invalidation Notice */}
                    <p className="text-center text-xs font-bold pt-4" style={{color: '#0B2545'}}>
                      Notes:- Erasure, Alteration, deletion or Absence of the school seal invalidate this certificate.
                    </p>

                    {/* Dual Official Sign-off Blocks */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-6 text-xs sm:text-[13px]">
                      <div className="relative space-y-4">
                        <div className="text-sm sm:text-base font-extrabold underline" style={{color: '#0B2545'}}>
                          RECORD OFFICE
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>NAME:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1">{form.recordOfficerName}</span>
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>SIGNATURE:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px]" />
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>DATE:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1 tabular-data">{form.recordOfficerDate}</span>
                        </div>
                        <CircularSealSvg
                          topLabel="RECORD OFFICE"
                          midLabel="B.B.S.S."
                          color="#1E40AF"
                          className="w-24 h-24 absolute right-1 bottom-0"
                        />
                      </div>

                      <div className="relative space-y-4">
                        <div className="text-sm sm:text-base font-extrabold underline" style={{color: '#0B2545'}}>
                          PRINCIPAL
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>NAME:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1">{form.principalName}</span>
                        </div>
                        <div className="flex items-baseline gap-1.5 relative">
                          <span className="font-bold" style={{color: '#0B2545'}}>SIGNATURE:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[26px] relative">
                            {directorSigUrl && (
                              <img
                                src={directorSigUrl}
                                alt="Director Signature"
                                className="h-10 object-contain absolute left-2 -bottom-1 pointer-events-none"
                              />
                            )}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-bold" style={{color: '#0B2545'}}>DATE:</span>
                          <span className="flex-1 border-b border-slate-700 min-h-[18px] px-1 tabular-data">{form.principalDate}</span>
                        </div>
                        {stampUrl ? (
                          <img
                            src={stampUrl}
                            alt="Official School Seal"
                            className="w-24 h-24 object-contain absolute right-2 bottom-0 opacity-80 pointer-events-none"
                          />
                        ) : (
                          <CircularSealSvg
                            topLabel="BIFTU BARI"
                            midLabel="SCHOOL"
                            color="#0B2545"
                            className="w-24 h-24 absolute right-2 bottom-0"
                          />
                        )}
                      </div>
                    </div>

                    {/* Footer ID + QR Badge */}
                    <div className="flex items-end justify-between gap-3 pt-4 border-t border-slate-200">
                      <div className="text-[10px] font-semibold text-slate-500 tabular-data">
                        Student ID: {student.id}
                        {student.oebStuCode ? ` • OEB STU ID: ${student.oebStuCode}` : ''}
                        {' • '}Biftu Bari Secondary School Official Certificate
                      </div>
                      {qrDataUrl && (
                        <div className="p-1 border border-[#0B2545] bg-white text-center shrink-0">
                          <img src={qrDataUrl} alt="Verify QR" className="w-14 h-14 mx-auto" />
                          <div className="text-[7px] font-bold tracking-wider text-[#0B2545]">
                            SCAN TO VERIFY
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </article>
          )}
        </div>
      )}
    </div>
  );
};
