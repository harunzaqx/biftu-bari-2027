import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {jsPDF} from 'jspdf';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Download,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  fetchAdminCbeSmsLog,
  fetchAdminEnrollments,
  type ForwardedCbeSmsAlertItem,
} from '../services/onlineEnrollmentService';
import type {OnlineEnrollmentApplication, StudentRecord} from '../types/school';
import {formatDualDate} from '../utils/ethiopianDate';
import {savePdfCrossPlatform} from '../utils/idCardPdf';
import {resolveDirectorSignatory} from '../utils/identity';
import {buildStudentVerificationUrl} from '../utils/qrVerify';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

type FeeCategory = 'Registration' | 'Semester' | 'ID / Transcript';
type FeeStatus = 'Paid' | 'Partial' | 'Exempt' | 'Balance Due';

interface FeeLedgerEntry {
  id: string;
  receiptNo: string;
  studentId: string;
  category: FeeCategory;
  termLabel: string;
  expectedEtb: number;
  paidEtb: number;
  status: FeeStatus;
  cbeTxRef?: string;
  paidAt: string;
  note?: string;
  updatedAt: string;
}

const STORAGE_KEY = 'bb_finance_ledger_v1';

function loadLedgerEntries(): FeeLedgerEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLedgerEntries(entries: FeeLedgerEntry[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function computeStatus(expectedEtb: number, paidEtb: number, manualExempt: boolean): FeeStatus {
  if (manualExempt) return 'Exempt';
  if (expectedEtb <= 0 || paidEtb >= expectedEtb) return 'Paid';
  if (paidEtb > 0) return 'Partial';
  return 'Balance Due';
}

function formatEtb(value: number): string {
  return `${Math.round(value || 0).toLocaleString()} ETB`;
}

function nextReceiptNo(existing: FeeLedgerEntry[]): string {
  const year = new Date().getFullYear();
  let maxSeq = 0;
  for (const e of existing) {
    const m = /BB-RCP-\d{4}-(\d+)/i.exec(e.receiptNo || '');
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]) || 0);
  }
  return `BB-RCP-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
}

function formatImgForPdf(
  raw: string | undefined,
): Promise<{dataUrl: string; format: 'PNG' | 'JPEG'} | null> {
  if (!raw) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        const scale = Math.min(1, 360 / Math.max(img.width || 1, img.height || 1));
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        const ctx = c.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve({dataUrl: c.toDataURL('image/png'), format: 'PNG'});
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = raw;
  });
}

export const FinanceLedgerView: React.FC = () => {
  const {snapshot, settings, isAdmin, showToast, session} = useSchool();
  const [entries, setEntries] = useState<FeeLedgerEntry[]>(() => loadLedgerEntries());
  const [cbeSmsItems, setCbeSmsItems] = useState<ForwardedCbeSmsAlertItem[]>([]);
  const [applications, setApplications] = useState<OnlineEnrollmentApplication[]>([]);
  const [syncingCloud, setSyncingCloud] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | FeeStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | FeeCategory>('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [category, setCategory] = useState<FeeCategory>('Registration');
  const [termLabel, setTermLabel] = useState(settings.academicYear || '2026/27 (2019 E.C.)');
  const [expectedEtb, setExpectedEtb] = useState('500');
  const [paidEtb, setPaidEtb] = useState('500');
  const [isExempt, setIsExempt] = useState(false);
  const [cbeTxRef, setCbeTxRef] = useState('');
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');

  const [receiptEntry, setReceiptEntry] = useState<FeeLedgerEntry | null>(null);
  const [receiptQrUrl, setReceiptQrUrl] = useState('');

  const activeStudents = useMemo(
    () =>
      snapshot.students
        .filter((s) => !s.deletedAt && s.registrationStatus === 'Active')
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [snapshot.students],
  );

  const studentMap = useMemo(() => {
    const m = new Map<string, StudentRecord>();
    for (const s of snapshot.students) {
      if (!s.deletedAt) m.set(s.id, s);
    }
    return m;
  }, [snapshot.students]);

  const folderMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of snapshot.classFolders) {
      m.set(f.id, f.label);
    }
    return m;
  }, [snapshot.classFolders]);

  const persistEntries = useCallback((next: FeeLedgerEntry[]) => {
    setEntries(next);
    saveLedgerEntries(next);
  }, []);

  const refreshCloudPayments = useCallback(async () => {
    if (!isAdmin || !settings.cloudSync?.endpointUrl) return;
    setSyncingCloud(true);
    try {
      const [smsRes, appsRes] = await Promise.all([
        fetchAdminCbeSmsLog(settings.cloudSync, settings.deviceId).catch(() => ({
          ok: false,
          items: [] as ForwardedCbeSmsAlertItem[],
        })),
        fetchAdminEnrollments(settings.cloudSync, settings.deviceId, 12000).catch(() => ({
          ok: false,
          applications: [] as OnlineEnrollmentApplication[],
        })),
      ]);
      if (smsRes.ok) setCbeSmsItems(smsRes.items);
      if (appsRes.ok && Array.isArray(appsRes.applications)) {
        setApplications(appsRes.applications);
      }
      if (smsRes.ok || appsRes.ok) {
        showToast(
          `Synced ${smsRes.items.length} CBE SMS alerts & ${(appsRes.applications || []).length} applications.`,
        );
      }
    } finally {
      setSyncingCloud(false);
    }
  }, [isAdmin, settings.cloudSync, settings.deviceId, showToast]);

  useEffect(() => {
    if (isAdmin && settings.cloudSync?.endpointUrl) {
      void refreshCloudPayments();
    }
  }, [isAdmin, settings.cloudSync?.endpointUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!receiptEntry) {
      setReceiptQrUrl('');
      return;
    }
    const st = studentMap.get(receiptEntry.studentId);
    const verifyUrl = st
      ? `${buildStudentVerificationUrl(st)}&receipt=${encodeURIComponent(receiptEntry.receiptNo)}`
      : `${window.location.origin}/?receipt=${encodeURIComponent(receiptEntry.receiptNo)}`;
    let active = true;
    QRCode.toDataURL(verifyUrl, {
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    })
      .then((url) => {
        if (active) setReceiptQrUrl(url);
      })
      .catch(() => {
        if (active) setReceiptQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [receiptEntry, studentMap]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-xl mx-auto">
        <p className="text-sm font-bold" style={{color: 'var(--text-primary)'}}>
          Admin Access Required
        </p>
        <p className="text-xs mt-1" style={{color: 'var(--text-muted)'}}>
          The Student Fees &amp; CBE Receipts Ledger is restricted to school administrators.
        </p>
      </div>
    );
  }

  const autoMatchCbeSms = () => {
    const appByCode = new Map<string, OnlineEnrollmentApplication>();
    const appByTx = new Map<string, OnlineEnrollmentApplication>();
    for (const app of applications) {
      if (app.applicationCode) appByCode.set(app.applicationCode.toUpperCase(), app);
      const tx = app.paymentTxRef?.trim().toUpperCase();
      if (tx) appByTx.set(tx, app);
    }

    const usedTx = new Set(
      entries.map((e) => (e.cbeTxRef || '').trim().toUpperCase()).filter(Boolean),
    );

    const added: FeeLedgerEntry[] = [];
    const working = [...entries];

    for (const sms of cbeSmsItems) {
      const txUpper = sms.txRef.trim().toUpperCase();
      if (!txUpper || usedTx.has(txUpper)) continue;

      const matchedApp =
        (sms.matchedApplicationCode &&
          appByCode.get(sms.matchedApplicationCode.toUpperCase())) ||
        appByTx.get(txUpper);
      if (!matchedApp) continue;

      // Resolve student by assignedEnrollmentId or exact name match
      const student =
        (matchedApp.assignedEnrollmentId &&
          studentMap.get(matchedApp.assignedEnrollmentId)) ||
        activeStudents.find(
          (s) =>
            s.fullName.trim().toLowerCase() ===
            (matchedApp.applicant?.fullName || '').trim().toLowerCase(),
        );
      if (!student) continue;

      const now = new Date().toISOString();
      const amount = Number(sms.amountEtb) || 0;
      const entry: FeeLedgerEntry = {
        id: `FEE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        receiptNo: nextReceiptNo(working),
        studentId: student.id,
        category: 'Registration',
        termLabel: settings.academicYear || '2026/27 (2019 E.C.)',
        expectedEtb: amount,
        paidEtb: amount,
        status: 'Paid',
        cbeTxRef: txUpper,
        paidAt: (sms.paidAt || sms.receivedAt || now).slice(0, 10),
        note: `Auto-matched from CBE SMS (${matchedApp.applicationCode})`,
        updatedAt: now,
      };
      working.unshift(entry);
      added.push(entry);
      usedTx.add(txUpper);
    }

    // Also link unmatched manual entries whose cbeTxRef wasn't filled yet by matching application tx_ref
    let linkedCount = 0;
    const updated = working.map((entry) => {
      if (entry.cbeTxRef?.trim()) return entry;
      const st = studentMap.get(entry.studentId);
      if (!st) return entry;
      const matchedApp = applications.find(
        (a) =>
          a.assignedEnrollmentId === st.id ||
          (a.applicant?.fullName || '').trim().toLowerCase() === st.fullName.trim().toLowerCase(),
      );
      const tx = matchedApp?.paymentTxRef?.trim().toUpperCase();
      if (tx && cbeSmsItems.some((s) => s.txRef.trim().toUpperCase() === tx)) {
        linkedCount += 1;
        return {...entry, cbeTxRef: tx, updatedAt: new Date().toISOString()};
      }
      return entry;
    });

    if (added.length === 0 && linkedCount === 0) {
      showToast('No new unmatched CBE SMS references found for enrolled students.');
      return;
    }

    persistEntries(updated);
    showToast(
      `Auto-matched ${added.length} new CBE receipt(s) and linked ${linkedCount} existing record(s).`,
    );
  };

  const openNewEntry = () => {
    setEditingEntryId(null);
    setSelectedStudentId(activeStudents[0]?.id || '');
    setCategory('Registration');
    setTermLabel(settings.academicYear || '2026/27 (2019 E.C.)');
    setExpectedEtb('500');
    setPaidEtb('500');
    setIsExempt(false);
    setCbeTxRef('');
    setPaidAt(new Date().toISOString().slice(0, 10));
    setNote('');
    setFormOpen(true);
  };

  const openEditEntry = (entry: FeeLedgerEntry) => {
    setEditingEntryId(entry.id);
    setSelectedStudentId(entry.studentId);
    setCategory(entry.category);
    setTermLabel(entry.termLabel);
    setExpectedEtb(String(entry.expectedEtb));
    setPaidEtb(String(entry.paidEtb));
    setIsExempt(entry.status === 'Exempt');
    setCbeTxRef(entry.cbeTxRef || '');
    setPaidAt(entry.paidAt);
    setNote(entry.note || '');
    setFormOpen(true);
  };

  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentId) {
      showToast('Select a student.');
      return;
    }
    const expNum = Math.max(0, Number(expectedEtb) || 0);
    const paidNum = isExempt ? 0 : Math.max(0, Number(paidEtb) || 0);
    const status = computeStatus(expNum, paidNum, isExempt);
    const now = new Date().toISOString();
    const cleanTx = cbeTxRef.trim().toUpperCase() || undefined;

    if (editingEntryId) {
      const next = entries.map((item) =>
        item.id === editingEntryId
          ? {
              ...item,
              studentId: selectedStudentId,
              category,
              termLabel: termLabel.trim() || 'Academic Year',
              expectedEtb: expNum,
              paidEtb: paidNum,
              status,
              cbeTxRef: cleanTx,
              paidAt: paidAt || now.slice(0, 10),
              note: note.trim() || undefined,
              updatedAt: now,
            }
          : item,
      );
      persistEntries(next);
      showToast('Fee record updated.');
    } else {
      const created: FeeLedgerEntry = {
        id: `FEE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        receiptNo: nextReceiptNo(entries),
        studentId: selectedStudentId,
        category,
        termLabel: termLabel.trim() || 'Academic Year',
        expectedEtb: expNum,
        paidEtb: paidNum,
        status,
        cbeTxRef: cleanTx,
        paidAt: paidAt || now.slice(0, 10),
        note: note.trim() || undefined,
        updatedAt: now,
      };
      persistEntries([created, ...entries]);
      showToast(`Recorded receipt ${created.receiptNo}.`);
    }
    setFormOpen(false);
  };

  const handleDeleteEntry = (entryId: string) => {
    const next = entries.filter((item) => item.id !== entryId);
    persistEntries(next);
    showToast('Fee record removed from ledger.');
  };

  const exportReceiptPdf = async (entry: FeeLedgerEntry) => {
    const student = studentMap.get(entry.studentId);
    const pdf = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a5'});
    const pageW = 148;
    const margin = 10;
    const logoImg = await formatImgForPdf(getEffectiveSchoolLogo(settings));
    const director = resolveDirectorSignatory(snapshot);

    pdf.setDrawColor(11, 37, 69);
    pdf.setLineWidth(0.7);
    pdf.rect(6, 6, pageW - 12, 198, 'S');
    pdf.setLineWidth(0.25);
    pdf.rect(8, 8, pageW - 16, 194, 'S');

    if (logoImg) {
      pdf.addImage(logoImg.dataUrl, logoImg.format, margin, 12, 16, 16);
    }
    pdf.setTextColor(11, 37, 69);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11.5);
    pdf.text(settings.schoolName.toUpperCase(), pageW / 2, 17, {align: 'center'});
    pdf.setFontSize(8.5);
    pdf.setTextColor(30, 58, 138);
    pdf.text('OFFICIAL SCHOOL FEE RECEIPT', pageW / 2, 22.5, {align: 'center'});
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(71, 85, 105);
    pdf.text(`Receipt No: ${entry.receiptNo}   |   Date: ${formatDualDate(new Date(entry.paidAt))}`, pageW / 2, 27.5, {align: 'center'});

    pdf.setDrawColor(11, 37, 69);
    pdf.line(margin, 31, pageW - margin, 31);

    let y = 39;
    pdf.setTextColor(15, 23, 42);
    pdf.setFontSize(8.5);
    const metaRows: Array<[string, string]> = [
      ['Student Name', student?.fullName || entry.studentId],
      ['Enrollment ID', entry.studentId],
      ['Section / Grade', student ? folderMap.get(student.folderId) || `Grade ${student.grade} ${student.section}` : '—'],
      ['Fee Category', `${entry.category} (${entry.termLabel})`],
      ['Payment Status', entry.status.toUpperCase()],
      ['CBE Tx Reference', entry.cbeTxRef || 'Cash / Manual Entry'],
    ];
    for (const [label, val] of metaRows) {
      pdf.setFont('helvetica', 'bold');
      pdf.text(`${label}:`, margin + 2, y);
      pdf.setFont('helvetica', 'normal');
      pdf.text(val, margin + 40, y);
      y += 7.5;
    }

    // Fee Breakdown Box
    y += 3;
    pdf.setFillColor(241, 245, 249);
    pdf.rect(margin, y, pageW - margin * 2, 28, 'F');
    pdf.setDrawColor(148, 163, 184);
    pdf.rect(margin, y, pageW - margin * 2, 28, 'S');
    const balance = entry.status === 'Exempt' ? 0 : Math.max(0, entry.expectedEtb - entry.paidEtb);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text('Expected Amount:', margin + 4, y + 8);
    pdf.text(formatEtb(entry.expectedEtb), pageW - margin - 4, y + 8, {align: 'right'});
    pdf.text('Amount Paid:', margin + 4, y + 16);
    pdf.setTextColor(21, 128, 61);
    pdf.text(formatEtb(entry.paidEtb), pageW - margin - 4, y + 16, {align: 'right'});
    pdf.setTextColor(balance > 0 ? 185 : 11, balance > 0 ? 28 : 37, balance > 0 ? 28 : 69);
    pdf.text('Balance Due:', margin + 4, y + 24);
    pdf.text(formatEtb(balance), pageW - margin - 4, y + 24, {align: 'right'});

    if (entry.note) {
      pdf.setTextColor(71, 85, 105);
      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(7.5);
      pdf.text(`Note: ${entry.note.slice(0, 80)}`, margin + 2, y + 36);
    }

    // QR verification badge
    const verifyUrl = student
      ? `${buildStudentVerificationUrl(student)}&receipt=${encodeURIComponent(entry.receiptNo)}`
      : `${window.location.origin}/?receipt=${encodeURIComponent(entry.receiptNo)}`;
    const qrData = await QRCode.toDataURL(verifyUrl, {
      width: 180,
      margin: 1,
      color: {dark: '#0B2545', light: '#FFFFFF'},
    });
    pdf.addImage(qrData, 'PNG', margin + 2, 146, 26, 26);
    pdf.setTextColor(71, 85, 105);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.5);
    pdf.text('Scan QR to verify receipt', margin + 15, 175.5, {align: 'center'});

    // Sign-off lines
    pdf.setTextColor(11, 37, 69);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text(`Cashier / Admin: ${session.displayName || 'Registrar'}`, pageW - margin - 2, 158, {
      align: 'right',
    });
    pdf.text(`Principal: ${director.fullName}`, pageW - margin - 2, 168, {align: 'right'});
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.text('Signature & Official Stamp: ___________________', pageW - margin - 2, 180, {
      align: 'right',
    });

    const blob = pdf.output('blob');
    await savePdfCrossPlatform(blob, `BiftuBari_Receipt_${entry.receiptNo}.pdf`);
    showToast(`Exported receipt ${entry.receiptNo}.pdf`);
  };

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter !== 'ALL' && entry.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && entry.category !== categoryFilter) return false;
      if (!q) return true;
      const st = studentMap.get(entry.studentId);
      return (
        entry.receiptNo.toLowerCase().includes(q) ||
        entry.studentId.toLowerCase().includes(q) ||
        (entry.cbeTxRef || '').toLowerCase().includes(q) ||
        (st?.fullName || '').toLowerCase().includes(q)
      );
    });
  }, [entries, statusFilter, categoryFilter, searchQuery, studentMap]);

  const totals = useMemo(() => {
    let collected = 0;
    let due = 0;
    let paidCount = 0;
    let exemptCount = 0;
    for (const e of entries) {
      collected += Number(e.paidEtb) || 0;
      if (e.status === 'Exempt') exemptCount += 1;
      else {
        due += Math.max(0, (Number(e.expectedEtb) || 0) - (Number(e.paidEtb) || 0));
        if (e.status === 'Paid') paidCount += 1;
      }
    }
    return {collected, due, paidCount, exemptCount};
  }, [entries]);

  const statusBadgeStyle = (st: FeeStatus): React.CSSProperties => {
    if (st === 'Paid') {
      return {backgroundColor: '#DCFCE7', color: '#166534', borderColor: '#86EFAC'};
    }
    if (st === 'Partial') {
      return {backgroundColor: '#FEF3C7', color: '#92400E', borderColor: '#FCD34D'};
    }
    if (st === 'Exempt') {
      return {backgroundColor: '#E0F2FE', color: '#075985', borderColor: '#7DD3FC'};
    }
    return {backgroundColor: '#FEE2E2', color: '#991B1B', borderColor: '#FCA5A5'};
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bb-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1
            className="text-lg sm:text-xl font-extrabold flex items-center gap-2"
            style={{color: 'var(--text-primary)'}}
          >
            <Wallet className="w-5 h-5" style={{color: 'var(--brand-primary)'}} />
            <span>Student Fee &amp; CBE Receipt Ledger</span>
          </h1>
          <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
            Track registration, semester, and ID/transcript fees, auto-match forwarded CBE SMS
            references (FT...), and print official receipts with QR verification.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncingCloud}
            onClick={() => void refreshCloudPayments()}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
            <span>Refresh CBE SMS</span>
          </button>
          <button
            type="button"
            onClick={autoMatchCbeSms}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Auto-Match CBE ({cbeSmsItems.length})</span>
          </button>
          <button
            type="button"
            onClick={openNewEntry}
            className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Record Fee Payment</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bb-card rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--text-muted)'}}>
            Total Collected
          </p>
          <p className="text-xl font-black mt-1" style={{color: '#15803D'}}>
            {formatEtb(totals.collected)}
          </p>
        </div>
        <div className="bb-card rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--text-muted)'}}>
            Balance Due
          </p>
          <p className="text-xl font-black mt-1" style={{color: '#B91C1C'}}>
            {formatEtb(totals.due)}
          </p>
        </div>
        <div className="bb-card rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--text-muted)'}}>
            Paid Receipts
          </p>
          <p className="text-xl font-black mt-1" style={{color: 'var(--text-primary)'}}>
            {totals.paidCount}
          </p>
        </div>
        <div className="bb-card rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--text-muted)'}}>
            Exempt / Scholarship
          </p>
          <p className="text-xl font-black mt-1" style={{color: 'var(--brand-primary)'}}>
            {totals.exemptCount}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bb-card rounded-2xl p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
            style={{color: 'var(--text-muted)'}}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search student, ENR ID, receipt #, or CBE FT ref..."
            className="bb-input w-full pl-9 text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | FeeCategory)}
          className="bb-input text-xs"
        >
          <option value="ALL">All Categories</option>
          <option value="Registration">Registration</option>
          <option value="Semester">Semester</option>
          <option value="ID / Transcript">ID / Transcript</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | FeeStatus)}
          className="bb-input text-xs"
        >
          <option value="ALL">All Statuses</option>
          <option value="Paid">Paid</option>
          <option value="Partial">Partial</option>
          <option value="Balance Due">Balance Due</option>
          <option value="Exempt">Exempt</option>
        </select>
      </div>

      {/* Ledger Table */}
      <div className="bb-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr style={{backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)'}}>
                <th className="px-3 py-2.5 text-left font-bold">Receipt #</th>
                <th className="px-3 py-2.5 text-left font-bold">Student</th>
                <th className="px-3 py-2.5 text-left font-bold">Category</th>
                <th className="px-3 py-2.5 text-right font-bold">Expected</th>
                <th className="px-3 py-2.5 text-right font-bold">Paid</th>
                <th className="px-3 py-2.5 text-left font-bold">Status</th>
                <th className="px-3 py-2.5 text-left font-bold">CBE TX Ref</th>
                <th className="px-3 py-2.5 text-right font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center" style={{color: 'var(--text-muted)'}}>
                    No fee ledger entries yet. Click <strong>Record Fee Payment</strong> or{' '}
                    <strong>Auto-Match CBE</strong> to get started.
                  </td>
                </tr>
              ) : (
                filteredEntries.map((entry) => {
                  const st = studentMap.get(entry.studentId);
                  return (
                    <tr key={entry.id}>
                      <td className="px-3 py-2.5 font-mono font-bold" style={{color: 'var(--text-primary)'}}>
                        {entry.receiptNo}
                        <div className="text-[10px] font-normal" style={{color: 'var(--text-muted)'}}>
                          {entry.paidAt}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-bold" style={{color: 'var(--text-primary)'}}>
                          {st?.fullName || entry.studentId}
                        </div>
                        <div className="text-[10px] font-mono" style={{color: 'var(--text-muted)'}}>
                          {entry.studentId}
                          {st ? ` · ${folderMap.get(st.folderId) || `G${st.grade}-${st.section}`}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div>{entry.category}</div>
                        <div className="text-[10px]" style={{color: 'var(--text-muted)'}}>
                          {entry.termLabel}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">{formatEtb(entry.expectedEtb)}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold" style={{color: '#15803D'}}>
                        {formatEtb(entry.paidEtb)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className="inline-flex px-2 py-0.5 rounded-md border text-[10px] font-bold"
                          style={statusBadgeStyle(entry.status)}
                        >
                          {entry.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        {entry.cbeTxRef ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            {entry.cbeTxRef}
                          </span>
                        ) : (
                          <span style={{color: 'var(--text-muted)'}}>—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setReceiptEntry(entry)}
                            className="px-2 py-1 rounded-lg border text-[11px] font-bold hover:opacity-80"
                            style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-primary)'}}
                          >
                            Receipt
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditEntry(entry)}
                            className="px-2 py-1 rounded-lg border text-[11px] font-semibold"
                            style={{borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteEntry(entry.id)}
                            className="p-1.5 rounded-lg border text-red-600"
                            style={{borderColor: 'var(--border-subtle)'}}
                            title="Delete entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Fee Entry Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={handleSaveEntry}
            className="bb-card rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold" style={{color: 'var(--text-primary)'}}>
                {editingEntryId ? 'Edit Fee Record' : 'Record Student Fee Payment'}
              </h2>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold mb-1">Student</label>
                <select
                  value={selectedStudentId}
                  onChange={(e) => setSelectedStudentId(e.target.value)}
                  className="bb-input w-full text-xs"
                  required
                >
                  <option value="">Select student...</option>
                  {activeStudents.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.fullName} ({st.id} · {folderMap.get(st.folderId) || `G${st.grade}-${st.section}`})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Fee Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FeeCategory)}
                  className="bb-input w-full text-xs"
                >
                  <option value="Registration">Registration</option>
                  <option value="Semester">Semester</option>
                  <option value="ID / Transcript">ID / Transcript</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Term / Academic Year</label>
                <input
                  type="text"
                  value={termLabel}
                  onChange={(e) => setTermLabel(e.target.value)}
                  className="bb-input w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Expected Fee (ETB)</label>
                <input
                  type="number"
                  min={0}
                  value={expectedEtb}
                  onChange={(e) => setExpectedEtb(e.target.value)}
                  className="bb-input w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Amount Paid (ETB)</label>
                <input
                  type="number"
                  min={0}
                  disabled={isExempt}
                  value={isExempt ? '0' : paidEtb}
                  onChange={(e) => setPaidEtb(e.target.value)}
                  className="bb-input w-full text-xs disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Payment Date</label>
                <input
                  type="date"
                  value={paidAt}
                  onChange={(e) => setPaidAt(e.target.value)}
                  className="bb-input w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">CBE Transaction Ref (FT...)</label>
                <input
                  type="text"
                  value={cbeTxRef}
                  onChange={(e) => setCbeTxRef(e.target.value)}
                  placeholder="Optional e.g. FT25123ABCD"
                  className="bb-input w-full text-xs font-mono"
                />
              </div>
              <div className="sm:col-span-2 flex items-center gap-2">
                <input
                  id="fee-exempt-toggle"
                  type="checkbox"
                  checked={isExempt}
                  onChange={(e) => setIsExempt(e.target.checked)}
                />
                <label htmlFor="fee-exempt-toggle" className="text-xs font-semibold">
                  Mark as Fee Exempt / Scholarship
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold mb-1">Note (optional)</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Receipt verified by finance office"
                  className="bb-input w-full text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="bb-btn-secondary text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="bb-btn-primary text-xs">
                {editingEntryId ? 'Save Changes' : 'Save Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Official Receipt Preview Modal */}
      {receiptEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white text-[#0B2545] rounded-2xl w-full max-w-md p-6 shadow-2xl border-2 border-[#0B2545] space-y-4">
            <div className="flex items-start justify-between border-b-2 border-[#0B2545] pb-3">
              <div>
                <h3 className="text-sm font-black uppercase">{settings.schoolName}</h3>
                <p className="text-[11px] font-bold text-[#1E3A8A]">OFFICIAL SCHOOL FEE RECEIPT</p>
                <p className="text-[10px] font-mono text-slate-600 mt-0.5">
                  {receiptEntry.receiptNo} · {receiptEntry.paidAt}
                </p>
              </div>
              <button type="button" onClick={() => setReceiptEntry(null)} className="no-print p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs space-y-1.5">
              <p>
                <strong>Student:</strong>{' '}
                {studentMap.get(receiptEntry.studentId)?.fullName || receiptEntry.studentId}
              </p>
              <p>
                <strong>ENR ID:</strong> <span className="font-mono">{receiptEntry.studentId}</span>
              </p>
              <p>
                <strong>Category:</strong> {receiptEntry.category} ({receiptEntry.termLabel})
              </p>
              <p>
                <strong>CBE TX Ref:</strong>{' '}
                <span className="font-mono">{receiptEntry.cbeTxRef || 'Cash / Manual'}</span>
              </p>
              <p>
                <strong>Status:</strong> {receiptEntry.status}
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-300 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span>Expected Amount</span>
                <span className="font-mono font-bold">{formatEtb(receiptEntry.expectedEtb)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>Amount Paid</span>
                <span className="font-mono">{formatEtb(receiptEntry.paidEtb)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-300 pt-1 font-bold">
                <span>Balance Due</span>
                <span className="font-mono">
                  {formatEtb(
                    receiptEntry.status === 'Exempt'
                      ? 0
                      : Math.max(0, receiptEntry.expectedEtb - receiptEntry.paidEtb),
                  )}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              {receiptQrUrl ? (
                <img src={receiptQrUrl} alt="Receipt QR" className="w-16 h-16 border rounded" />
              ) : (
                <div className="w-16 h-16 border rounded bg-slate-100" />
              )}
              <div className="text-right text-[10px] text-slate-600 space-y-1">
                <p>Cashier: {session.displayName || 'Registrar'}</p>
                <p>Principal: {resolveDirectorSignatory(snapshot).fullName}</p>
                <p className="pt-2">Signature: _______________</p>
              </div>
            </div>

            <div className="no-print flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => void exportReceiptPdf(receiptEntry)}
                className="bb-btn-primary text-xs inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="bb-btn-secondary text-xs inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
