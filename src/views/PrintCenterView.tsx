import React, {useEffect, useMemo, useState} from 'react';
import {
  Ban,
  Copy,
  Download,
  FileText,
  FolderOutput,
  Pencil,
  Printer,
  RefreshCw,
  ScanLine,
  Share2,
} from 'lucide-react';
import {EnrollmentModal} from '../components/EnrollmentWorkspace';
import {QrScannerModal} from '../components/QrScannerModal';
import {HighlightText, SearchBox} from '../components/SearchBox';
import {TermReadinessBanner} from '../components/TermReadinessBanner';
import {useSchool} from '../context/SchoolContext';
import type {StudentRecord, TeacherRecord} from '../types/school';
import {
  buildIsoIdCardPdfBlob,
  buildSectionBatchIdCardsPdfBlob,
  exportDossierPdf,
  exportFailingStudentsPdf,
  renderIdCardFaces,
  savePdfCrossPlatform,
  type IdCardPersonInput,
} from '../utils/idCardPdf';
import {
  buildStudentVerificationUrl,
  buildTeacherVerificationUrl,
} from '../utils/qrVerify';

export const PrintCenterView: React.FC = () => {
  const {
    visibleStudents,
    visibleFolders,
    snapshot,
    settings,
    isAdmin,
    activeTab,
    idCardTarget,
    clearIdCardTarget,
    upsertStudent,
    upsertTeacher,
    showToast,
  } = useSchool();

  const [mode, setMode] = useState<'students' | 'teachers'>('students');
  const [folderId, setFolderId] = useState(visibleFolders[0]?.id || 'G9-A');
  const [selectedId, setSelectedId] = useState<string>('');
  const [filenameDraft, setFilenameDraft] = useState('');
  const [previewFaces, setPreviewFaces] = useState<{front: string; back: string} | null>(null);
  const [batchProgress, setBatchProgress] = useState<{done: number; total: number} | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [printQuery, setPrintQuery] = useState('');
  const [editingHolder, setEditingHolder] = useState(false);

  const students = useMemo(
    () => visibleStudents.filter((s) => s.folderId === folderId),
    [visibleStudents, folderId],
  );
  const teachers = useMemo(
    () => snapshot.teachers.filter((t) => !t.deletedAt),
    [snapshot.teachers],
  );

  useEffect(() => {
    if (!idCardTarget) return;
    if (idCardTarget.kind === 'Student') {
      const target = visibleStudents.find((s) => s.id === idCardTarget.id);
      if (target) {
        setMode('students');
        setFolderId(target.folderId);
        setPrintQuery('');
        setSelectedId(target.id);
      }
    } else {
      const target = teachers.find((t) => t.id === idCardTarget.id);
      if (target) {
        setMode('teachers');
        setPrintQuery('');
        setSelectedId(target.id);
      }
    }
    clearIdCardTarget();
    window.requestAnimationFrame(() => {
      document.getElementById('print-show-id')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }, [idCardTarget, visibleStudents, teachers, clearIdCardTarget]);

  const list = mode === 'students' ? students : teachers;
  const filteredList = useMemo(() => {
    const q = printQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.cardStatus || '').toLowerCase().includes(q),
    );
  }, [list, printQuery]);
  const activePerson = useMemo(() => {
    if (mode === 'students') {
      const st = students.find((s) => s.id === selectedId) || students[0];
      return st ? ({kind: 'Student' as const, student: st} as IdCardPersonInput) : null;
    }
    const tc = teachers.find((t) => t.id === selectedId) || teachers[0];
    return tc ? ({kind: 'Teacher' as const, teacher: tc} as IdCardPersonInput) : null;
  }, [mode, students, teachers, selectedId]);

  const activeName =
    activePerson?.kind === 'Student'
      ? activePerson.student?.fullName || ''
      : activePerson?.teacher?.fullName || '';

  useEffect(() => {
    if (!activePerson) {
      setPreviewFaces(null);
      return;
    }
    let cancelled = false;
    renderIdCardFaces(activePerson, snapshot)
      .then((res) => {
        if (!cancelled) {
          setPreviewFaces({front: res.front, back: res.back});
          setFilenameDraft(res.filenameBase);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activePerson, snapshot]);

  const toggleCardLifecycle = (
    item: StudentRecord | TeacherRecord,
    kind: 'Student' | 'Teacher',
    action: 'revoke' | 'reissue',
  ) => {
    const nowIso = new Date().toISOString().slice(0, 10);
    const nextPatch =
      action === 'revoke'
        ? {cardStatus: 'Revoked' as const}
        : {
            cardStatus: 'Active' as const,
            cardIssuedAt: nowIso,
            cardIssuedEpoch: Date.now(),
            cardVersion: (item.cardVersion || 1) + 1,
          };
    if (kind === 'Student') {
      upsertStudent({...(item as StudentRecord), ...nextPatch});
    } else {
      upsertTeacher({...(item as TeacherRecord), ...nextPatch});
    }
    showToast(action === 'revoke' ? 'Card revoked permanently' : 'New card reissued');
  };

  const duplicateNameSet = useMemo(() => {
    const counts = new Map<string, number>();
    list.forEach((p) => {
      const k = p.fullName.trim().toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    return counts;
  }, [list]);

  const resolveUniqueFilename = (fullName: string, id: string) => {
    const clean = fullName.replace(/[^A-Za-z0-9\s_-]+/g, '').trim() || id;
    const isDup = (duplicateNameSet.get(fullName.trim().toLowerCase()) || 0) > 1;
    return isDup ? `${clean} (${id}).pdf` : `${clean}.pdf`;
  };

  const handleSinglePdf = async (preferShare = false) => {
    if (!activePerson) return;
    const {blob} = await buildIsoIdCardPdfBlob(activePerson, snapshot);
    const name = filenameDraft.trim() || resolveUniqueFilename(activeName, activePerson.student?.id || activePerson.teacher?.id || 'ID');
    const method = await savePdfCrossPlatform(blob, name, null, preferShare);
    showToast(method === 'share' ? `Shared ${name}` : `Saved ${name}`);
  };

  const handleBatchDownload = async (useFolderPicker: boolean) => {
    if (list.length === 0) return;
    let dirHandle: {
      getFileHandle: (name: string, opts: {create: boolean}) => Promise<{
        createWritable: () => Promise<{write: (b: Blob) => Promise<void>; close: () => Promise<void>}>;
      }>;
    } | null = null;

    if (useFolderPicker && 'showDirectoryPicker' in window) {
      try {
        dirHandle = await (window as unknown as {
          showDirectoryPicker: () => Promise<typeof dirHandle>;
        }).showDirectoryPicker();
      } catch {
        return;
      }
    }

    setBatchProgress({done: 0, total: list.length});
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const input: IdCardPersonInput =
        mode === 'students'
          ? {kind: 'Student', student: p as StudentRecord}
          : {kind: 'Teacher', teacher: p as TeacherRecord};
      const {blob} = await buildIsoIdCardPdfBlob(input, snapshot);
      const fname = resolveUniqueFilename(p.fullName, p.id);
      await savePdfCrossPlatform(blob, fname, dirHandle);
      setBatchProgress({done: i + 1, total: list.length});
      if (i < list.length - 1) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    setBatchProgress(null);
    showToast(`Exported ${list.length} ISO ID-1 PDF card(s)`);
  };

  const handleBatchSinglePdf = async () => {
    if (!isAdmin || list.length === 0) return;
    setBatchProgress({done: 0, total: list.length});
    try {
      const people: IdCardPersonInput[] = list.map((p) =>
        mode === 'students'
          ? {kind: 'Student', student: p as StudentRecord}
          : {kind: 'Teacher', teacher: p as TeacherRecord},
      );
      const secLabel =
        mode === 'students'
          ? visibleFolders.find((f) => f.id === folderId)?.label || folderId
          : 'Teachers';
      const {blob, filename} = await buildSectionBatchIdCardsPdfBlob(
        people,
        snapshot,
        secLabel,
        (done, total) => setBatchProgress({done, total}),
      );
      await savePdfCrossPlatform(blob, filename);
      showToast(`Saved ${filename} (${list.length} page${list.length === 1 ? '' : 's'})`);
    } catch {
      showToast('Could not generate combined batch PDF.');
    } finally {
      setBatchProgress(null);
    }
  };

  const canShareFiles =
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const hasDirPicker = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <TermReadinessBanner compact />
      {/* Top Controls */}
      <div className="no-print bb-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('students');
                setSelectedId('');
              }}
              className="min-h-[42px] px-4 rounded-xl text-xs font-bold border"
              style={
                mode === 'students'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                  : {borderColor: 'var(--border-subtle)'}
              }
            >
              Student ID Cards
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('teachers');
                setSelectedId('');
              }}
              className="min-h-[42px] px-4 rounded-xl text-xs font-bold border"
              style={
                mode === 'teachers'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                  : {borderColor: 'var(--border-subtle)'}
              }
            >
              Teacher Staff ID Cards
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {mode === 'students' && (
              <select
                value={folderId}
                onChange={(e) => {
                  setFolderId(e.target.value);
                  setSelectedId('');
                }}
                className="bb-input sm:w-56"
              >
                {visibleFolders.map((f) => (
                  <option key={f.id} value={f.id}>{f.label}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <Printer className="w-4 h-4" />
              <span>Print Sheet</span>
            </button>
          </div>
        </div>

        <SearchBox
          stableKey="print-search-input"
          value={printQuery}
          onChange={setPrintQuery}
          placeholder={`Search ${mode === 'students' ? 'student' : 'faculty'} name, ID, or card status...`}
          ariaLabel="Search card holders"
          actions={
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="shrink-0 min-h-[44px] bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs whitespace-nowrap"
            >
              <ScanLine className="w-4 h-4" />
              <span>Scan QR Code</span>
            </button>
          }
        />

        {/* Batch exports & auxiliary reports */}
        <div
          id="print-batch-export"
          className={`scroll-target pt-2 border-t flex flex-wrap gap-2 rounded-xl transition-shadow ${
            activeTab === 'batch-pdf' ? 'ring-2 ring-[var(--brand-accent)] p-2 -mx-2' : ''
          }`}
          style={{borderColor: 'var(--border-subtle)'}}
        >
          {isAdmin && (
            <button
              type="button"
              disabled={Boolean(batchProgress) || list.length === 0}
              onClick={() => void handleBatchSinglePdf()}
              className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
            >
              <Printer className="w-4 h-4" />
              <span>Batch Print Section IDs (1 PDF · {list.length})</span>
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(batchProgress) || list.length === 0}
            onClick={() => handleBatchDownload(false)}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <Download className="w-4 h-4" />
            <span>Download Separate PDFs ({list.length})</span>
          </button>
          {hasDirPicker && (
            <button
              type="button"
              disabled={Boolean(batchProgress) || list.length === 0}
              onClick={() => handleBatchDownload(true)}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <FolderOutput className="w-4 h-4" />
              <span>Save Batch to Folder</span>
            </button>
          )}
          {mode === 'students' && (
            <button
              type="button"
              onClick={() => exportFailingStudentsPdf(snapshot, folderId)}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <FileText className="w-4 h-4" />
              <span>Failing Students PDF</span>
            </button>
          )}
        </div>

        {batchProgress && (
          <div className="space-y-1">
            <div className="text-xs font-medium tabular-data">
              Generating PDF {batchProgress.done} / {batchProgress.total}...
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-[#0B3B8C] transition-all"
                style={{width: `${(batchProgress.done / batchProgress.total) * 100}%`}}
              />
            </div>
          </div>
        )}
      </div>

      {/* Live Preview + Roster */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Card Holder List */}
        <section
          id="print-manage-id"
          className={`scroll-target no-print lg:col-span-5 bb-card rounded-2xl p-4 space-y-2 max-h-[680px] overflow-y-auto transition-shadow ${
            activeTab === 'manage-id' ? 'ring-2 ring-[var(--brand-accent)]' : ''
          }`}
        >
          <h3 className="text-xs font-bold uppercase tracking-wide px-1" style={{color: 'var(--text-muted)'}}>
            Manage {mode === 'students' ? 'Students' : 'Faculty'} ({filteredList.length})
          </h3>
          {filteredList.map((p) => {
            const selected = (activePerson?.student?.id || activePerson?.teacher?.id) === p.id;
            return (
              <div
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className="p-3 rounded-xl border cursor-pointer space-y-2 transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--brand-soft)' : 'var(--surface-elevated)',
                  borderColor: selected ? 'var(--brand-primary)' : 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">
                      <HighlightText text={p.fullName} query={printQuery} />
                    </div>
                    <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                      {p.id} · Card {p.cardStatus}
                    </div>
                  </div>
                  {(() => {
                    const lifecycle =
                      p.cardStatus === 'Revoked'
                        ? 'REVOKED'
                        : p.registrationStatus === 'Transferred'
                          ? 'TRANSFERRED'
                          : p.registrationStatus === 'Withdrawn'
                            ? 'WITHDRAWN'
                            : p.cardStatus === 'Expired'
                              ? 'EXPIRED'
                              : 'ACTIVE';
                    const tone =
                      lifecycle === 'ACTIVE'
                        ? {
                            bg: 'var(--status-success-bg)',
                            fg: 'var(--status-success-text)',
                            border: 'var(--status-success-border)',
                          }
                        : lifecycle === 'TRANSFERRED'
                          ? {
                              bg: 'var(--status-warning-bg)',
                              fg: 'var(--status-warning-text)',
                              border: 'var(--status-warning-border)',
                            }
                          : {
                              bg: 'var(--status-danger-bg)',
                              fg: 'var(--status-danger-text)',
                              border: 'var(--status-danger-border)',
                            };
                    return (
                      <span
                        className="shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide"
                        style={{
                          backgroundColor: tone.bg,
                          color: tone.fg,
                          borderColor: tone.border,
                        }}
                      >
                        {lifecycle}
                      </span>
                    );
                  })()}
                </div>
              </div>
            );
          })}
        </section>

        {/* ISO ID-1 Front + Back Preview & Lifecycle Controls */}
        <section className="lg:col-span-7 bb-card rounded-2xl p-5 space-y-4">
          {!activePerson ? (
            <p className="text-sm text-center py-12" style={{color: 'var(--text-muted)'}}>
              Select a student or teacher to preview their ISO/IEC 7810 ID-1 card.
            </p>
          ) : (
            <>
              <div
                id="print-edit-id"
                className={`scroll-target no-print flex flex-col sm:flex-row sm:items-end gap-2 justify-between rounded-xl transition-shadow ${
                  activeTab === 'edit-id' ? 'ring-2 ring-[var(--brand-accent)] p-2 -mx-2' : ''
                }`}
              >
                <div className="flex-1 min-w-0">
                  <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                    PDF Filename
                  </label>
                  <input
                    value={filenameDraft}
                    onChange={(e) => setFilenameDraft(e.target.value)}
                    className="bb-input w-full"
                    placeholder="e.g., Chaltu Gemechu Tadesse"
                  />
                </div>
                <div className="flex flex-wrap gap-2 items-end pt-2 sm:pt-0">
                  <button
                    type="button"
                    onClick={() => setEditingHolder(true)}
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>Edit Details & Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSinglePdf(false)}
                    className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
                  >
                    <Download className="w-4 h-4" />
                    <span>Save A4 PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const url =
                        activePerson.kind === 'Student' && activePerson.student
                          ? buildStudentVerificationUrl(activePerson.student)
                          : activePerson.teacher
                            ? buildTeacherVerificationUrl(activePerson.teacher)
                            : '';
                      if (!url) return;
                      try {
                        await navigator.clipboard.writeText(url);
                        showToast('Verification link copied');
                      } catch {
                        showToast('Could not copy link');
                      }
                    }}
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                  >
                    <Copy className="w-4 h-4" />
                    <span>Copy Link</span>
                  </button>
                  {canShareFiles && (
                    <button
                      type="button"
                      onClick={() => handleSinglePdf(true)}
                      className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>Share</span>
                    </button>
                  )}
                  {activePerson.kind === 'Student' && activePerson.student && (
                    <button
                      type="button"
                      onClick={() => exportDossierPdf(activePerson.student!, snapshot)}
                      className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                    >
                      <FileText className="w-4 h-4" />
                      <span>Dossier PDF</span>
                    </button>
                  )}
                </div>
              </div>

              {isAdmin && (activePerson.student || activePerson.teacher) && (
                <div className="no-print flex flex-wrap gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                  <button
                    type="button"
                    onClick={() =>
                      toggleCardLifecycle(
                        (activePerson.student || activePerson.teacher)!,
                        activePerson.kind,
                        'revoke',
                      )
                    }
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                    style={{color: 'var(--status-danger-text)'}}
                  >
                    <Ban className="w-4 h-4" />
                    <span>Revoke Card</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleCardLifecycle(
                        (activePerson.student || activePerson.teacher)!,
                        activePerson.kind,
                        'reissue',
                      )
                    }
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Reissue New Card</span>
                  </button>
                </div>
              )}

              <div
                id="print-show-id"
                className={`scroll-target space-y-4 print-sheet rounded-xl transition-shadow ${
                  activeTab === 'show-id' ? 'ring-2 ring-[var(--brand-accent)] p-2 -mx-2' : ''
                }`}
              >
                {!previewFaces ? (
                  <p className="text-xs py-8 text-center" style={{color: 'var(--text-muted)'}}>
                    Rendering ISO/IEC 7810 ID-1 card preview...
                  </p>
                ) : (
                  <>
                    <div>
                      <div className="text-[11px] font-bold tracking-wider mb-1.5" style={{color: 'var(--text-muted)'}}>
                        FRONT SIDE — 85.60mm × 53.98mm
                      </div>
                      <img
                        src={previewFaces.front}
                        alt="ID Card Front"
                        className="w-full max-w-[520px] rounded-[14px] ring-1 ring-slate-900/10 shadow-[0_14px_34px_-12px_rgba(11,37,69,0.28)]"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] font-bold tracking-wider mb-1.5" style={{color: 'var(--text-muted)'}}>
                        BACK SIDE — 85.60mm × 53.98mm
                      </div>
                      <img
                        src={previewFaces.back}
                        alt="ID Card Back"
                        className="w-full max-w-[520px] rounded-[14px] ring-1 ring-slate-900/10 shadow-[0_14px_34px_-12px_rgba(11,37,69,0.28)]"
                      />
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {scannerOpen && (
        <QrScannerModal
          onClose={() => setScannerOpen(false)}
          onVerified={(p) => showToast(`Verified: ${p.name} (${p.id})`)}
        />
      )}

      {editingHolder && activePerson && (
        <EnrollmentModal
          initialMode={activePerson.kind === 'Student' ? 'student' : 'teacher'}
          initialStudent={activePerson.kind === 'Student' ? activePerson.student || null : null}
          initialTeacher={activePerson.kind === 'Teacher' ? activePerson.teacher || null : null}
          defaultFolderId={folderId}
          onClose={() => setEditingHolder(false)}
        />
      )}
    </div>
  );
};

export default PrintCenterView;
