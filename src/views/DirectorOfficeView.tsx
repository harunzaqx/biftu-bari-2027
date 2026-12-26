import React, {useEffect, useMemo, useState} from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Loader2,
  Lock,
  Plus,
  Printer,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {AdminAiStrategyChat} from '../components/AdminAiStrategyChat';
import {EthiopianDateInput} from '../components/EthiopianDateInput';
import {RolloverWizardModal} from '../components/RolloverWizardModal';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import {
  requestAdminAiAssist,
  type AdminAiLanguage,
} from '../services/adminToolsService';
import type {AcademicCalendarEvent, DirectorLog, TeacherAttendanceLog} from '../types/school';
import {
  formatDateByMode,
  formatEcDdMmYyyy,
  gcToEc,
  getEthiopianHolidaysForEcYear,
  todayISO,
} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {compressImageForUpload} from '../utils/imageCompression';
import {
  APPLY_LETTER_DRAFT_EVENT,
  PENDING_LETTER_DRAFT_SS_KEY,
  type PendingLetterDraft,
} from '../utils/assistantContext';

type LetterTemplateKey =
  | 'official'
  | 'summons'
  | 'transfer'
  | 'confirmation'
  | 'recommendation'
  | 'meeting';

type LetterLanguageMode = 'om' | 'am' | 'en' | 'bilingual';

const LETTER_TEMPLATES: Record<
  LetterTemplateKey,
  {
    label: string;
    heading: Record<LetterLanguageMode, string>;
    defaultSubject: Record<LetterLanguageMode, string>;
    defaultBody: Record<LetterLanguageMode, string>;
  }
> = {
  official: {
    label: 'Official School Letter',
    heading: {
      om: 'XALAYAA SEERA QABEESSA MANA BARUMSAA',
      am: 'የትምህርት ቤት ኦፊሴላዊ ደብዳቤ',
      en: 'OFFICIAL SCHOOL LETTER',
      bilingual: 'XALAYAA MANA BARUMSAA / OFFICIAL SCHOOL LETTER',
    },
    defaultSubject: {
      om: 'Dhimma Barnootaa fi Bulchiinsaa',
      am: 'የትምህርት እና የአስተዳደር ጉዳይ',
      en: 'Official School Correspondence',
      bilingual: 'Dhimma Seera Qabeessa / Official Correspondence',
    },
    defaultBody: {
      om: 'Kabajamaa/tuu,\n\nXalayaan kun Biiroo Daarektara Mana Barumsaa Sad. 2ffaa Biiftuu Barii irraa dhimma armaan olii ilaalchisee isiniif ergame.\n\nGalatoomaa.',
      am: 'የተከበሩ፣\n\nይህ ደብዳቤ ከቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት ዳይሬክተር ጽ/ቤት ከላይ የተጠቀሰውን ጉዳይ አስመልክቶ የተላከ ነው።\n\nእናመሰግናለን።',
      en: 'Dear Sir/Madam,\n\nPlease accept this official correspondence issued by the Office of the Director, Biftu Bari Secondary School, regarding the subject referenced above.\n\nThank you for your cooperation.',
      bilingual: 'Kabajamaa/tuu,\nXalayaan kun Biiroo Daarektara M.B. Sad. 2ffaa Biiftuu Barii irraa isiniif ergame.\n\nDear Sir/Madam,\nPlease accept this official correspondence issued by the Office of the Director, Biftu Bari Secondary School.',
    },
  },
  summons: {
    label: 'Emergency Contact / Parent Summons',
    heading: {
      om: 'WAAMICHA MAATII / QUNNAMTII BALAA TASAA',
      am: 'የወላጅ / የአደጋ ጊዜ ተጠሪ ጥሪ',
      en: 'EMERGENCY CONTACT / PARENT SUMMONS',
      bilingual: 'WAAMICHA MAATII / PARENT SUMMONS',
    },
    defaultSubject: {
      om: 'Marii Hordoffii Barataa/ttuu Ilaalchisee',
      am: 'ስለ ተማሪው የትምህርት እና የመገኘት ክትትል ውይይት',
      en: 'Consultation on Student Attendance and Progress',
      bilingual: 'Marii Barataa / Student Progress Consultation',
    },
    defaultBody: {
      om: 'Kabajamaa/tuu Maatii / Qunnamtii Balaa Tasaa,\n\nHordoffii hirmaannaa fi qabxii barataa/ttuu keessanii irratti mari\'achuuf Biiroo Daarektaraa akka dhiyaattan kabajaan isin gaafanna.\n\nGalatoomaa.',
      am: 'የተከበሩ ወላጅ / የአደጋ ጊዜ ተጠሪ፣\n\nበልጅዎ የትምህርት አፈጻጸምና መገኘት ዙሪያ ለመወያየት ወደ ዳይሬክተር ጽ/ቤት እንዲቀርቡ በአክብሮት እንጠይቃለን።\n\nእናመሰግናለን።',
      en: 'Dear Parent / Emergency Contact,\n\nYou are respectfully requested to visit the Director Office of Biftu Bari Secondary School to discuss student attendance and academic progress.\n\nThank you.',
      bilingual: 'Kabajamaa/tuu Maatii / Qunnamtii Balaa Tasaa,\nHordoffii barataa/ttuu irratti mari\'achuuf Biiroo Daarektaraa akka dhiyaattan isin gaafanna.\n\nDear Parent / Emergency Contact,\nYou are kindly requested to visit the Director Office regarding student attendance and academic progress.',
    },
  },
  transfer: {
    label: 'Transfer Clearance Certificate',
    heading: {
      om: 'Waraqaa Qulqullina Jijjiirraa Barataa/ttuu',
      am: 'የተማሪ ዝውውር ማጽደቂያ ሰርተፍኬት',
      en: 'TRANSFER CLEARANCE CERTIFICATE',
      bilingual: 'WARAQAA JIJJIIRRAA / TRANSFER CLEARANCE',
    },
    defaultSubject: {
      om: 'Ragaa Qulqullina Qabeenya Mana Barumsaa',
      am: 'የትምህርት ቤት ንብረት ማጣራት ማረጋገጫ',
      en: 'Clearance of School Property and Books',
      bilingual: 'Qulqullina Jijjiirraa / Transfer Clearance',
    },
    defaultBody: {
      om: 'Kan barbaachisu hundaaf,\n\nBarataan/ttuun maqaan isaa/ishee armaan olitti caqasame kitaabotaa fi qabeenya mana barumsaa hunda sirriitti deebisuun jijjiirraadhaaf qulqulluu ta\'uu isaa/ishee mirkaneessina.',
      am: 'ለሚመለከተው ሁሉ፣\n\nከላይ ስማቸው የተጠቀሰው ተማሪ ሁሉንም የትምህርት ቤቱን መጽሐፍት እና ንብረት መመለሳቸውንና ለዝውውር ነፃ መሆናቸውን እናረጋግጣለን።',
      en: 'To Whom It May Concern,\n\nThis certifies that the student named above has returned all school textbooks, library materials, and property, and is cleared for official transfer.',
      bilingual: 'Barataan/ttuun maqaan armaan olitti caqasame qabeenya mana barumsaa hunda deebisuun qulqulluu ta\'uu mirkaneessina.\n\nThis certifies that the student named above has returned all school property and is cleared for official transfer.',
    },
  },
  confirmation: {
    label: 'Student Confirmation / Good Standing',
    heading: {
      om: 'RAGAA BARATAA/TTUU FI AMALA GAARII',
      am: 'የተማሪነት እና መልካም ሥነ-ምግባር ማረጋገጫ',
      en: 'STUDENT CONFIRMATION / GOOD STANDING',
      bilingual: 'RAGAA BARATAA / STUDENT CONFIRMATION',
    },
    defaultSubject: {
      om: 'Mirkaneessa Barataa/ttuu Mana Barumsaa Keenyaa',
      am: 'የትምህርት ቤታችን ተማሪ መሆን ማረጋገጫ',
      en: 'Confirmation of Enrollment and Good Standing',
      bilingual: 'Mirkaneessa Barataa / Enrollment Confirmation',
    },
    defaultBody: {
      om: 'Kan barbaachisu hundaaf,\n\nBarataan/ttuun armaan olitti maqaan isaa/ishee ibsame bara barnootaa kana mana barumsaa keenya keessatti barachaa kan jiru/jirtu fi amala gaarii kan qabu/qabdu ta\'uu ni mirkaneessina.',
      am: 'ለሚመለከተው ሁሉ፣\n\nከላይ ስማቸው የተጠቀሰው ተማሪ በዚህ የትምህርት ዘመን በትምህርት ቤታችን እየተማሩ የሚገኙና መልካም ሥነ-ምግባር ያላቸው መሆኑን እናረጋግጣለን።',
      en: 'To Whom It May Concern,\n\nThis is to confirm that the student named above is currently enrolled at Biftu Bari Secondary School and remains in good academic and behavioral standing.',
      bilingual: 'Barataan/ttuun armaan olitti ibsame bara kana mana barumsaa keenya keessatti barachaa jira/jirti.\n\nThis confirms the named student is actively enrolled at Biftu Bari Secondary School in good standing.',
    },
  },
  recommendation: {
    label: 'Recommendation Letter',
    heading: {
      om: 'XALAYAA DEEGGARSAA FI YAADA GAARII',
      am: 'የምክር / የድጋፍ ደብዳቤ',
      en: 'LETTER OF RECOMMENDATION',
      bilingual: 'XALAYAA DEEGGARSAA / RECOMMENDATION',
    },
    defaultSubject: {
      om: 'Yaada Deeggarsaa Barataa/ttuu / Hojjataa',
      am: 'የድጋፍና የምክር ደብዳቤ',
      en: 'Official Letter of Recommendation',
      bilingual: 'Deeggarsa / Official Recommendation',
    },
    defaultBody: {
      om: 'Kan barbaachisu hundaaf,\n\nMana Barumsaa Sad. 2ffaa Biiftuu Barii keessatti ciminni, naamusaa fi hirmaannaan isaanii guddaa waan ta\'eef carraa itti aanuuf gammachuudhaan ni gorsina.',
      am: 'ለሚመለከተው ሁሉ፣\n\nበቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት ያሳዩትን ጠንካራ ሥራ፣ ሥነ-ምግባር እና ተሳትፎ መሠረት በማድረግ ለሚቀጥለው ዕድል በደስታ እንመክራለን።',
      en: 'To Whom It May Concern,\n\nBased on demonstrated dedication, discipline, and strong participation at Biftu Bari Secondary School, we gladly recommend the above-named individual for future opportunities.',
      bilingual: 'Ciminni fi naamusni isaanii guddaa waan ta\'eef gammachuudhaan ni gorsina.\n\nBased on demonstrated dedication and discipline at Biftu Bari Secondary School, we gladly provide this recommendation.',
    },
  },
  meeting: {
    label: 'Meeting Invitation',
    heading: {
      om: 'AFFEERRAA WALGA\'II',
      am: 'የስብሰባ ጥሪ ደብዳቤ',
      en: 'MEETING INVITATION',
      bilingual: 'AFFEERRAA WALGA\'II / MEETING INVITATION',
    },
    defaultSubject: {
      om: 'Waamicha Walga\'ii Mana Barumsaa',
      am: 'የትምህርት ቤት ስብሰባ ጥሪ',
      en: 'Invitation to Official School Meeting',
      bilingual: 'Walga\'ii / School Meeting Invitation',
    },
    defaultBody: {
      om: 'Kabajamtootaa,\n\nWalga\'ii dhimma barnootaa irratti mari\'achuuf qophaa\'e irratti yeroo isaa eegdanii akka argamtan kabajaan isin afeerra.',
      am: 'የተከበሩ፣\n\nበትምህርት ጉዳዮች ዙሪያ በሚደረገው ስብሰባ በሰዓቱ እንዲገኙ በአክብሮት እንጋብዛለን።',
      en: 'Dear Colleague / Guest,\n\nYou are cordially invited to attend an official school meeting at Biftu Bari Secondary School to discuss upcoming academic priorities.\n\nWe look forward to your presence.',
      bilingual: 'Walga\'ii dhimma barnootaa irratti mari\'achuuf qophaa\'e irratti akka argamtan kabajaan isin afeerra.\n\nYou are cordially invited to attend an official meeting at Biftu Bari Secondary School.',
    },
  },
};

const OROMO_PHRASE_CHIPS = [
  'Kabajamaa/tuu,',
  'Kan barbaachisu hundaaf,',
  'Kabajaan isin gaafanna.',
  'Gargaarsa keessaniif galatoomaa.',
  'Nagaa wajjin,',
];

type OfficeTab =
  | 'overview'
  | 'readiness'
  | 'locks'
  | 'letters'
  | 'staff'
  | 'g12'
  | 'calendar'
  | 'audit'
  | 'ai';

export const DirectorOfficeView: React.FC = () => {
  const {
    snapshot,
    settings,
    isAdmin,
    updateSettings,
    addDirectorLog,
    updateDirectorLogStatus,
    deleteDirectorLog,
    toggleSemesterLockWithPassword,
    saveTeacherAttendance,
    addCalendarEvent,
    deleteCalendarEvent,
    showToast,
  } = useSchool();

  const [tab, setTab] = useState<OfficeTab>('overview');
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | null>(null);
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DirectorLog['category']>('Notice');
  const [details, setDetails] = useState('');
  const [rolloverOpen, setRolloverOpen] = useState(false);

  // Semester lock state
  const [lockTerm, setLockTerm] = useState(`${settings.academicYear}_${settings.activeSemester}`);
  const [lockPassword, setLockPassword] = useState('');
  const [lockMsg, setLockMsg] = useState('');

  // Official Letter Template state (Afaan Oromo default + trilingual support)
  const [letterLang, setLetterLang] = useState<LetterLanguageMode>('om');
  const [letterType, setLetterType] = useState<LetterTemplateKey>('official');
  const [letterRefNo, setLetterRefNo] = useState(
    `BBSS/${settings.academicYear}/${String(
      (snapshot.directorLogs || []).filter((l) => l.category === 'Letter' && !l.deletedAt).length + 1,
    ).padStart(3, '0')}`,
  );
  const [letterDate, setLetterDate] = useState(todayISO());
  const [letterRecipient, setLetterRecipient] = useState('');
  const [letterSubject, setLetterSubject] = useState('');
  const [letterCc, setLetterCc] = useState('');
  const [letterBody, setLetterBody] = useState('');
  const [includeDirectorStamp, setIncludeDirectorStamp] = useState(false);
  const [aiLetterTopic, setAiLetterTopic] = useState('');
  const [aiLetterLoading, setAiLetterLoading] = useState(false);
  const [aiLetterError, setAiLetterError] = useState('');

  // Teacher attendance date
  const [staffDate, setStaffDate] = useState(todayISO());

  // Calendar form
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState(todayISO());
  const [evCat, setEvCat] = useState<AcademicCalendarEvent['category']>('Exam');
  const [assetSizeNotes, setAssetSizeNotes] = useState<
    Partial<Record<'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature', string>>
  >({});

  // Consume one-shot Official Letter drafts prepared by Assistant (Admin Work Partner)
  useEffect(() => {
    const consumeDraft = () => {
      try {
        const raw = sessionStorage.getItem(PENDING_LETTER_DRAFT_SS_KEY);
        if (!raw) return;
        const draft = JSON.parse(raw) as PendingLetterDraft;
        sessionStorage.removeItem(PENDING_LETTER_DRAFT_SS_KEY);
        setTab('letters');
        if (draft.language) setLetterLang(draft.language);
        if (draft.letterType) {
          setLetterType(
            draft.letterType === 'cooperation'
              ? 'official'
              : (draft.letterType as LetterTemplateKey),
          );
        }
        if (draft.recipient) setLetterRecipient(draft.recipient);
        if (draft.subject) setLetterSubject(draft.subject);
        if (draft.body) setLetterBody(draft.body);
        if (draft.cc) setLetterCc(draft.cc);
        showToast('Assistant letter draft applied to composer');
      } catch {
        // ignore invalid draft payload
      }
    };
    consumeDraft();
    window.addEventListener(APPLY_LETTER_DRAFT_EVENT, consumeDraft);
    return () => window.removeEventListener(APPLY_LETTER_DRAFT_EVENT, consumeDraft);
  }, [showToast]);

  const readinessMatrix = useMemo(() => {
    const activeSubjects = snapshot.subjects.filter((s) => s.status !== 'archived');
    return snapshot.classFolders.map((folder) => {
      const studentsInFolder = snapshot.students.filter(
        (s) => !s.deletedAt && s.folderId === folder.id && s.registrationStatus === 'Active',
      );
      const cols = activeSubjects.map((sub) => {
        if (!subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id)) {
          return {subjectId: sub.id, code: sub.code, na: true, pct: 0, graded: 0, total: 0};
        }
        const graded = snapshot.marks.filter(
          (m) =>
            !m.deletedAt &&
            !m.absentSkip &&
            m.academicYear === settings.academicYear &&
            m.semester === settings.activeSemester &&
            m.folderId === folder.id &&
            m.subjectId === sub.id,
        ).length;
        const total = studentsInFolder.length;
        const pct = total > 0 ? Math.min(100, Math.round((graded / total) * 100)) : 0;
        return {subjectId: sub.id, code: sub.code, na: false, pct, graded, total};
      });
      return {folder, cols};
    });
  }, [snapshot.classFolders, snapshot.subjects, snapshot.students, snapshot.marks, settings.academicYear, settings.activeSemester]);

  const g12Candidates = useMemo(() => {
    return snapshot.students
      .filter((s) => !s.deletedAt && s.grade === 12 && s.registrationStatus === 'Active')
      .map((s) => {
        const hasFin = (s.fin || '').length === 12;
        const hasFan = (s.fan || '').length === 16;
        const hasPhoto = Boolean(s.identityPhotoRaw);
        const hasG9G10 =
          (s.previousTranscripts?.general?.length || 0) >= 2 ||
          Object.values(s.schoolYearHistory || {}).some((h) => h.grade === 9 || h.grade === 10);
        const ready = hasFin && hasFan && hasPhoto && hasG9G10;
        return {student: s, hasFin, hasFan, hasPhoto, hasG9G10, ready};
      });
  }, [snapshot.students]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-lg mx-auto">
        <p className="font-semibold">Admin Access Required</p>
        <p className="text-sm mt-1" style={{color: 'var(--text-muted)'}}>
          Director Office logs, rollover wizard, and official seals are restricted to Admin accounts.
        </p>
      </div>
    );
  }

  const handleAssetUpload = async (
    key: 'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature',
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const result = await compressImageForUpload(file, {
        kind: 'media',
        preserveAlpha: true,
      });
      updateSettings({
        media: {...settings.media, [key]: result.dataUrl},
      });
      setAssetSizeNotes((prev) => ({...prev, [key]: result.summary}));
      showToast(`Updated ${key} (${result.summary})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Could not process ${key} image.`;
      showToast(msg);
    }
  };

  const submitLog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    addDirectorLog({
      date: todayISO(),
      category,
      title: title.trim(),
      details: details.trim(),
      status: 'Open',
    });
    setTitle('');
    setDetails('');
  };

  const handleLockToggle = async (targetLock: boolean) => {
    setLockMsg('');
    const res = await toggleSemesterLockWithPassword(lockTerm, targetLock, lockPassword);
    setLockMsg(res.message);
    if (res.ok) setLockPassword('');
  };

  const activeTeachers = snapshot.teachers.filter((t) => !t.deletedAt && t.registrationStatus === 'Active');

  const getTeacherLog = (teacherId: string): TeacherAttendanceLog | undefined =>
    (snapshot.teacherAttendance || []).find(
      (l) => l.teacherId === teacherId && l.date === staffDate,
    );

  const navTabs: Array<{id: OfficeTab; label: string}> = [
    {id: 'overview', label: 'Briefing & Logs'},
    {id: 'readiness', label: 'Mark Readiness'},
    {id: 'locks', label: 'Semester Locks'},
    {id: 'letters', label: 'Official Letters'},
    {id: 'staff', label: 'Staff Attendance'},
    {id: 'g12', label: 'Grade 12 Checklist'},
    {id: 'calendar', label: 'Calendar'},
    {id: 'audit', label: 'Audit Log'},
    {id: 'ai', label: 'AI Strategy Chat'},
  ];

  const activeStudentCount = snapshot.students.filter(
    (s) => !s.deletedAt && s.registrationStatus === 'Active',
  ).length;
  const todayAtt = snapshot.attendance.filter((a) => a.date === todayISO());
  const todayRate =
    todayAtt.length > 0
      ? Math.round(
          (todayAtt.filter((a) => a.status === 'Present' || a.status === 'Late').length /
            todayAtt.length) *
            100,
        )
      : null;

  return (
    <div className="space-y-6 max-w-[1440px] mx-auto">
      {/* Rollover Banner */}
      <section className="no-print bb-card rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold">
            Active Academic Year: {settings.academicYear} E.C. ({settings.activeSemester})
          </h2>
          <p className="text-xs mt-0.5" style={{color: 'var(--text-secondary)'}}>
            Archive the closing year, open fresh Grade 9 intake sections, promote passing Grades 9–11 (stream routing for Grade 10), keep non-passing Repeating, and graduate Grade 12 to Alumni.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <Printer className="w-4 h-4" />
            <span>Print Briefing</span>
          </button>
          <button
            type="button"
            onClick={() => setRolloverOpen(true)}
            className="bb-btn-primary inline-flex items-center justify-center gap-2 text-xs whitespace-nowrap"
          >
            <GraduationCap className="w-4 h-4" />
            <span>Start New Academic Year (E.C.) & Rollover</span>
          </button>
        </div>
      </section>

      {/* Sub-navigation */}
      <div className="no-print flex flex-wrap gap-2">
        {navTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className="min-h-[42px] px-3.5 rounded-xl text-xs font-bold border transition-colors"
            style={
              tab === t.id
                ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                : {backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Overview: Executive Briefing + Seals + Director Logs */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <section className="bb-card rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">Executive Briefing — {settings.schoolName}</h3>
              <span className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                {formatDateByMode(new Date(), settings.calendarDisplayMode)}
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>Active Students</div>
                <div className="text-2xl font-bold tabular-data">{activeStudentCount}</div>
              </div>
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>Active Teachers</div>
                <div className="text-2xl font-bold tabular-data">{activeTeachers.length}</div>
              </div>
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>Today Attendance</div>
                <div className="text-2xl font-bold tabular-data">
                  {todayRate !== null ? `${todayRate}%` : '—'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>G12 Exam Ready</div>
                <div className="text-2xl font-bold tabular-data">
                  {g12Candidates.filter((c) => c.ready).length}/{g12Candidates.length}
                </div>
              </div>
            </div>
          </section>

          <section className="no-print bb-card rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold">Official School Seals & Signatures</h2>
              <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                Stored offline in IndexedDB and synced to /media when cloud sync is enabled.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {(
                [
                  {key: 'schoolLogo', label: 'School Crest Logo'},
                  {key: 'schoolStamp', label: 'Official School Stamp'},
                  {key: 'directorStamp', label: 'Director Stamp'},
                  {key: 'directorSignature', label: 'Director Signature'},
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="p-4 rounded-xl border flex flex-col items-center gap-3 text-center"
                  style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
                >
                  <div className="w-20 h-20 rounded-xl bg-white border flex items-center justify-center overflow-hidden p-1" style={{borderColor: 'var(--border-subtle)'}}>
                    {settings.media[item.key] ? (
                      <img src={settings.media[item.key]} alt={item.label} className="max-w-full max-h-full object-contain" />
                    ) : (
                      <span className="text-[11px] text-slate-400">Not uploaded</span>
                    )}
                  </div>
                  {assetSizeNotes[item.key] && (
                    <span className="text-[11px] font-semibold text-emerald-700 break-all">
                      {assetSizeNotes[item.key]}
                    </span>
                  )}
                  <div className="text-xs font-semibold">{item.label}</div>
                  <label className="bb-btn-secondary w-full inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleAssetUpload(item.key, e)}
                      className="hidden"
                    />
                  </label>
                </div>
              ))}
            </div>
          </section>

          <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={submitLog} className="lg:col-span-5 bb-card rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold">Record Director Office Log</h3>
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select value={category} onChange={(e) => setCategory(e.target.value as DirectorLog['category'])} className="bb-input w-full">
                  <option value="Notice">Notice</option>
                  <option value="Approval">Approval</option>
                  <option value="Transfer">Transfer</option>
                  <option value="Discipline">Discipline</option>
                  <option value="Audit">Audit</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Grade 11 Science Exam Notice"
                  className="bb-input w-full"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Details</label>
                <textarea
                  rows={3}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="e.g., Official summary or compliance details..."
                  className="bb-input w-full"
                />
              </div>
              <button type="submit" className="bb-btn-primary w-full inline-flex items-center justify-center gap-2">
                <Plus className="w-4 h-4" />
                <span>Add Log Entry</span>
              </button>
            </form>

            <section className="lg:col-span-7 bb-card rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold">Recent Decisions & Logs</h3>
              {snapshot.directorLogs.filter((l) => !l.deletedAt).length === 0 ? (
                <p className="text-sm" style={{color: 'var(--text-muted)'}}>No entries recorded yet.</p>
              ) : (
                <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                  {snapshot.directorLogs
                    .filter((l) => !l.deletedAt)
                    .map((log) => (
                      <div key={log.id} className="py-3.5 space-y-1.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-sm">{log.title}</div>
                            <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                              {log.date} · {log.category} · {log.createdBy}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {log.status !== 'Approved' && (
                              <button
                                type="button"
                                onClick={() => updateDirectorLogStatus(log.id, 'Approved')}
                                className="bb-btn-secondary inline-flex items-center gap-1 text-xs min-h-[36px] px-2.5"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve</span>
                              </button>
                            )}
                            {confirmDeleteLogId === log.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteDirectorLog(log.id);
                                    setConfirmDeleteLogId(null);
                                    showToast('Moved log entry to 7-day Recycle Bin');
                                  }}
                                  className="min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold border"
                                  style={{
                                    backgroundColor: 'var(--status-danger-text)',
                                    color: '#FFFFFF',
                                    borderColor: 'var(--status-danger-text)',
                                  }}
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteLogId(null)}
                                  className="bb-btn-secondary min-h-[36px] px-2 text-[11px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteLogId(log.id)}
                                aria-label="Delete log entry"
                                className="min-h-[36px] px-2 rounded-lg inline-flex items-center gap-1 text-xs font-semibold hover:bg-[var(--status-danger-bg)]"
                                style={{color: 'var(--status-danger-text)'}}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-xs whitespace-pre-line" style={{color: 'var(--text-secondary)'}}>{log.details}</p>
                        <div className="text-xs font-semibold" style={{color: log.status === 'Approved' ? 'var(--status-success-text)' : 'var(--brand-accent)'}}>
                          Status: {log.status}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Mark-Submission Readiness Matrix */}
      {tab === 'readiness' && (
        <section className="bb-card rounded-2xl overflow-x-auto">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-base font-bold">
              Class/Section × Subject Mark-Submission Readiness ({settings.academicYear} · {settings.activeSemester})
            </h3>
          </div>
          <table className="w-full text-xs min-w-[780px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4 text-left font-medium">Section</th>
                {snapshot.subjects
                  .filter((s) => s.status !== 'archived')
                  .map((s) => (
                    <th key={s.id} className="py-3 px-2 text-center font-medium">{s.code}</th>
                  ))}
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {readinessMatrix.map((row) => (
                <tr key={row.folder.id}>
                  <td className="py-2.5 px-4 font-semibold whitespace-nowrap">{row.folder.label}</td>
                  {row.cols.map((c) => (
                    <td key={c.subjectId} className="py-2 px-2 text-center tabular-data">
                      {c.na ? (
                        <span style={{color: 'var(--text-muted)'}}>—</span>
                      ) : (
                        <span
                          className="inline-block px-2 py-0.5 rounded font-bold"
                          style={{
                            backgroundColor:
                              c.pct === 100
                                ? 'var(--status-success-bg)'
                                : c.pct > 0
                                  ? 'var(--status-warning-bg)'
                                  : 'var(--status-danger-bg)',
                            color:
                              c.pct === 100
                                ? 'var(--status-success-text)'
                                : c.pct > 0
                                  ? 'var(--status-warning-text)'
                                  : 'var(--status-danger-text)',
                          }}
                        >
                          {c.pct}%
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Password-Gated Semester & Archive Locks */}
      {tab === 'locks' && (
        <section className="bb-card rounded-2xl p-6 max-w-xl space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
            Password-Gated Semester & Archive Locks
          </h3>
          <div className="space-y-3">
            <label className="block text-xs font-medium space-y-1">
              <span>Target Term / Year Key</span>
              <select value={lockTerm} onChange={(e) => setLockTerm(e.target.value)} className="bb-input w-full">
                <option value={`${settings.academicYear}_S1`}>{settings.academicYear} E.C. · Semester 1</option>
                <option value={`${settings.academicYear}_S2`}>{settings.academicYear} E.C. · Semester 2</option>
              </select>
            </label>
            <label className="block text-xs font-medium space-y-1">
              <span>Admin Password Confirmation</span>
              <input
                type="password"
                value={lockPassword}
                onChange={(e) => setLockPassword(e.target.value)}
                placeholder="Enter Admin password"
                className="bb-input w-full"
              />
            </label>
            <div className="text-xs">
              Current state:{' '}
              <strong>{settings.lockedSemesters[lockTerm] ? 'LOCKED (Read-Only)' : 'UNLOCKED (Editable)'}</strong>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleLockToggle(true)}
                className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
              >
                <Lock className="w-4 h-4" />
                <span>Lock Term</span>
              </button>
              <button
                type="button"
                onClick={() => handleLockToggle(false)}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Unlock className="w-4 h-4" />
                <span>Unlock Term</span>
              </button>
            </div>
            {lockMsg && <p className="text-xs font-medium" style={{color: 'var(--brand-primary)'}}>{lockMsg}</p>}
          </div>
        </section>
      )}

      {/* A4 Official Letters, Parent Summons, Clearance, Confirmation, Recommendation & Meeting */}
      {tab === 'letters' && (() => {
        const activeTemplate = LETTER_TEMPLATES[letterType];
        const letterDateObj = (() => {
          const [y, m, d] = (letterDate || todayISO()).split('-').map(Number);
          const dt = new Date(y, (m || 1) - 1, d || 1);
          return Number.isNaN(dt.getTime()) ? new Date() : dt;
        })();
        const letterEcFormatted = formatEcDdMmYyyy(gcToEc(letterDateObj));
        const savedLetters = snapshot.directorLogs.filter(
          (l) => l.category === 'Letter' && !l.deletedAt,
        );
        const aiLangParam: AdminAiLanguage =
          letterLang === 'am' ? 'am' : letterLang === 'en' ? 'en' : 'om';
        const ethiopicFont =
          letterLang === 'am' || letterLang === 'bilingual'
            ? "'Noto Sans Ethiopic', 'Inter', system-ui, sans-serif"
            : undefined;
        const effectiveSubject =
          letterSubject.trim() || activeTemplate.defaultSubject[letterLang];
        const effectiveBody =
          letterBody.trim() || activeTemplate.defaultBody[letterLang];

        const handleSaveLetter = () => {
          addDirectorLog({
            date: letterDate || todayISO(),
            category: 'Letter',
            title: effectiveSubject,
            details: effectiveBody,
            status: 'Open',
            letterMeta: {
              refNo: letterRefNo.trim() || `BBSS/${settings.academicYear}`,
              dateEc: letterEcFormatted,
              dateIso: letterDate || todayISO(),
              recipient: letterRecipient.trim(),
              subject: effectiveSubject,
              cc: letterCc.trim(),
              language: letterLang,
              templateKey: letterType,
              includeDirectorStamp,
            },
          });
          showToast('Official letter saved to school records');
        };

        const handleLoadLetter = (entry: DirectorLog) => {
          const meta = entry.letterMeta;
          if (meta) {
            setLetterLang(meta.language || 'om');
            setLetterType(
              (meta.templateKey in LETTER_TEMPLATES
                ? meta.templateKey
                : 'official') as LetterTemplateKey,
            );
            setLetterRefNo(meta.refNo || '');
            setLetterDate(meta.dateIso || entry.date || todayISO());
            setLetterRecipient(meta.recipient || '');
            setLetterSubject(meta.subject || entry.title || '');
            setLetterCc(meta.cc || '');
            setIncludeDirectorStamp(Boolean(meta.includeDirectorStamp));
          } else {
            setLetterSubject(entry.title || '');
            setLetterDate(entry.date || todayISO());
          }
          setLetterBody(entry.details || '');
          showToast('Loaded saved letter into editor');
        };

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <section className="no-print lg:col-span-5 bb-card rounded-2xl p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold flex items-center gap-2">
                    <FileText className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
                    <span>A4 Official Letters</span>
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        {id: 'om', label: 'OM'},
                        {id: 'am', label: 'አማ'},
                        {id: 'en', label: 'EN'},
                        {id: 'bilingual', label: 'Bilingual'},
                      ] as Array<{id: LetterLanguageMode; label: string}>
                    ).map((lang) => (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() => setLetterLang(lang.id)}
                        className="min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors"
                        style={
                          letterLang === lang.id
                            ? {
                                backgroundColor: '#0B2545',
                                color: '#FFFFFF',
                                borderColor: '#0B2545',
                              }
                            : {
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-secondary)',
                              }
                        }
                      >
                        {lang.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block text-xs font-medium space-y-1">
                  <span>Template (6 Institutional Presets)</span>
                  <select
                    value={letterType}
                    onChange={(e) => setLetterType(e.target.value as LetterTemplateKey)}
                    className="bb-input w-full text-[16px]"
                  >
                    {(Object.keys(LETTER_TEMPLATES) as LetterTemplateKey[]).map((key) => (
                      <option key={key} value={key}>
                        {LETTER_TEMPLATES[key].label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-medium space-y-1">
                    <span>Ref. No. (Lak. / ቁጥር)</span>
                    <input
                      value={letterRefNo}
                      onChange={(e) => setLetterRefNo(e.target.value)}
                      placeholder="e.g., BBSS/2019/001"
                      className="bb-input w-full text-[16px] tabular-data placeholder:italic"
                    />
                  </label>
                  <div>
                    <EthiopianDateInput
                      id="letter-date-ec"
                      label="Date (Guyyaa / ቀን)"
                      value={letterDate}
                      onChange={(iso) => setLetterDate(iso)}
                    />
                  </div>
                </div>

                <label className="block text-xs font-medium space-y-1">
                  <span>To / Recipient (Gara / ለ)</span>
                  <input
                    value={letterRecipient}
                    onChange={(e) => setLetterRecipient(e.target.value)}
                    placeholder="e.g., Emergency Contact of Student / Office"
                    className="bb-input w-full text-[16px] placeholder:italic"
                    style={{fontFamily: ethiopicFont}}
                  />
                </label>

                <label className="block text-xs font-medium space-y-1">
                  <span>Subject (Dhimmi / ጉዳዩ)</span>
                  <input
                    value={letterSubject}
                    onChange={(e) => setLetterSubject(e.target.value)}
                    placeholder={activeTemplate.defaultSubject[letterLang]}
                    className="bb-input w-full text-[16px] placeholder:italic"
                    style={{fontFamily: ethiopicFont}}
                  />
                </label>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium">
                    Letter Body
                  </label>
                  {(letterLang === 'om' || letterLang === 'bilingual') && (
                    <div className="flex flex-wrap gap-1.5" aria-label="Afaan Oromo phrase helper">
                      {OROMO_PHRASE_CHIPS.map((phrase) => (
                        <button
                          key={phrase}
                          type="button"
                          onClick={() =>
                            setLetterBody((prev) =>
                              prev ? `${prev.trimEnd()}\n${phrase}` : phrase,
                            )
                          }
                          className="min-h-[30px] px-2 rounded-md border text-[11px] font-medium hover:bg-[var(--brand-soft)] transition-colors"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--brand-primary)',
                            backgroundColor: 'var(--surface-elevated)',
                          }}
                        >
                          + {phrase}
                        </button>
                      ))}
                    </div>
                  )}
                  <textarea
                    rows={5}
                    value={letterBody}
                    onChange={(e) => setLetterBody(e.target.value)}
                    placeholder="Write official letter message..."
                    className="bb-input w-full text-[16px] placeholder:italic"
                    style={{fontFamily: ethiopicFont}}
                  />
                </div>

                <label className="block text-xs font-medium space-y-1">
                  <span>CC (Garagalcha / ግልባጭ)</span>
                  <input
                    value={letterCc}
                    onChange={(e) => setLetterCc(e.target.value)}
                    placeholder="e.g., Kore Woreda Education Office"
                    className="bb-input w-full text-[16px] placeholder:italic"
                    style={{fontFamily: ethiopicFont}}
                  />
                </label>

                <label
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <span>Include Director Stamp (optional)</span>
                  <input
                    type="checkbox"
                    checked={includeDirectorStamp}
                    onChange={(e) => setIncludeDirectorStamp(e.target.checked)}
                    className="w-5 h-5 rounded accent-[#0B2545]"
                  />
                </label>

                <div
                  className="rounded-xl border p-3.5 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold inline-flex items-center gap-1.5" style={{color: 'var(--brand-primary)'}}>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Official Letter AI Generator</span>
                    </div>
                    <span className="text-[11px] font-semibold" style={{color: 'var(--text-muted)'}}>
                      {aiLangParam.toUpperCase()}
                    </span>
                  </div>
                  <input
                    value={aiLetterTopic}
                    onChange={(e) => setAiLetterTopic(e.target.value)}
                    placeholder="General topic only (never enter names, phone numbers, or IDs)..."
                    className="bb-input w-full text-[16px] placeholder:italic"
                  />
                  {aiLetterError && (
                    <p className="text-[11px]" style={{color: 'var(--status-danger-text)'}}>
                      {aiLetterError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={aiLetterLoading}
                    onClick={async () => {
                      setAiLetterLoading(true);
                      setAiLetterError('');
                      const res = await requestAdminAiAssist(settings.cloudSync, settings.deviceId, {
                        mode: 'official_letter',
                        language: aiLangParam,
                        letterType:
                          letterType === 'summons' || letterType === 'transfer'
                            ? letterType
                            : 'official',
                        topic:
                          aiLetterTopic.trim() || activeTemplate.defaultSubject[aiLangParam],
                      });
                      setAiLetterLoading(false);
                      if (!res.ok || !res.text) {
                        setAiLetterError(res.error || 'Could not draft letter.');
                        return;
                      }
                      setLetterBody(res.text);
                    }}
                    className="bb-btn-secondary w-full inline-flex items-center justify-center gap-1.5 text-xs min-h-[44px]"
                  >
                    {aiLetterLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{aiLetterLoading ? 'Drafting...' : 'Draft Neutral Template with AI'}</span>
                  </button>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                    No student names, IDs, or emergency contact details are sent to AI.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleSaveLetter}
                    className="bb-btn-secondary w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-semibold"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save Letter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="bb-btn-primary w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-semibold"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print A4</span>
                  </button>
                </div>
              </section>

              <article
                className="lg:col-span-7 bb-card rounded-2xl p-5 sm:p-8 bg-white text-slate-900 space-y-5 print:shadow-none print:border-0"
                style={{fontFamily: ethiopicFont}}
              >
                {/* Trilingual Institutional Letterhead */}
                <header className="border-b-2 border-[#0B2545] pb-4 flex items-center justify-between gap-3">
                  <img
                    src={getEffectiveSchoolLogo(settings)}
                    alt="School Crest"
                    className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover border border-[#D99B26] shrink-0"
                  />
                  <div className="text-center flex-1 min-w-0 space-y-0.5">
                    <div className="text-xs sm:text-sm font-bold text-[#0B2545] leading-snug">
                      M.B. Sad. 2ffaa Biiftuu Barii
                    </div>
                    <div
                      className="text-xs sm:text-sm font-bold text-[#0B2545] leading-snug"
                      style={{fontFamily: "'Noto Sans Ethiopic', 'Inter', system-ui, sans-serif"}}
                    >
                      ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት
                    </div>
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0B2545] tracking-tight">
                      {settings.schoolName}
                    </h2>
                    <p className="text-[11px] text-slate-600">
                      {settings.locationLine} · {settings.regionLine}
                      {settings.schoolPhone ? ` · Tel: ${settings.schoolPhone}` : ''}
                    </p>
                  </div>
                  <div className="w-14 sm:w-16 shrink-0 hidden sm:block" aria-hidden="true" />
                </header>
                <div className="h-[2px] -mt-4 bg-[#D99B26]/85 rounded-full" aria-hidden="true" />

                {/* Ref / Date Metadata Row */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-700 border-b border-slate-200 pb-3 tabular-data">
                  <div>
                    <span className="font-bold text-[#0B2545]">Lak./ቁጥር/Ref. No.:</span>{' '}
                    <span>{letterRefNo || '____________'}</span>
                  </div>
                  <div>
                    <span className="font-bold text-[#0B2545]">Guyyaa/ቀን/Date:</span>{' '}
                    <span>{letterEcFormatted} E.C. ({letterDate})</span>
                  </div>
                </div>

                {/* Heading */}
                <h3 className="text-sm sm:text-base font-bold uppercase tracking-wide text-center underline text-[#0B2545]">
                  {activeTemplate.heading[letterLang]}
                </h3>

                {/* To / Subject */}
                <div className="space-y-1.5 text-sm">
                  <p>
                    <span className="font-bold text-[#0B2545]">Gara/ለ/To:</span>{' '}
                    <span className="font-semibold">{letterRecipient || '____________________________'}</span>
                  </p>
                  <p>
                    <span className="font-bold text-[#0B2545]">Dhimmi/ጉዳዩ/Subject:</span>{' '}
                    <span className="font-semibold underline">{effectiveSubject}</span>
                  </p>
                </div>

                {/* Body */}
                <div className="text-sm leading-relaxed whitespace-pre-line min-h-[150px] text-slate-800">
                  {effectiveBody}
                </div>

                {/* CC */}
                {letterCc.trim() && (
                  <p className="text-xs text-slate-700 pt-2">
                    <span className="font-bold text-[#0B2545]">Garagalcha/ግልባጭ/CC:</span>{' '}
                    <span>{letterCc}</span>
                  </p>
                )}

                {/* Seals & Solid-Ink Director Signature */}
                <footer className="pt-8 flex flex-wrap items-end justify-between gap-6 text-xs text-slate-700">
                  <div className="flex items-end gap-4">
                    <div className="flex flex-col items-center">
                      <div className="h-20 w-20 flex items-center justify-center">
                        {settings.media.schoolStamp ? (
                          <img
                            src={settings.media.schoolStamp}
                            alt="Official School Stamp"
                            className="max-h-20 max-w-20 object-contain"
                          />
                        ) : (
                          <div className="w-16 h-16 rounded-full border border-dashed border-slate-400" />
                        )}
                      </div>
                      <span className="mt-1 font-medium">School Stamp</span>
                    </div>

                    {includeDirectorStamp && (
                      <div className="flex flex-col items-center">
                        <div className="h-20 w-20 flex items-center justify-center">
                          {settings.media.directorStamp ? (
                            <img
                              src={settings.media.directorStamp}
                              alt="Director Stamp"
                              className="max-h-20 max-w-20 object-contain"
                            />
                          ) : (
                            <div className="w-16 h-16 rounded border border-dashed border-slate-400" />
                          )}
                        </div>
                        <span className="mt-1 font-medium">Director Stamp</span>
                      </div>
                    )}
                  </div>

                  <div className="text-center ml-auto">
                    <div className="h-14 w-44 flex items-end justify-center mb-1">
                      {settings.media.directorSignature ? (
                        <img
                          src={settings.media.directorSignature}
                          alt="Director Signature"
                          className="max-h-14 max-w-44 object-contain"
                        />
                      ) : null}
                    </div>
                    <div className="w-44 border-b border-slate-600 mb-1" />
                    <div className="font-semibold text-[#0B2545]">{settings.directorName}</div>
                    <div className="text-[11px] text-slate-600">
                      {settings.directorTitle || 'School Director'}
                    </div>
                  </div>
                </footer>
              </article>
            </div>

            {/* Saved Letters Archive */}
            <section className="no-print bb-card rounded-2xl p-4 sm:p-6 space-y-3">
              <h3 className="text-base font-bold">
                Saved Official Letters ({savedLetters.length})
              </h3>
              {savedLetters.length === 0 ? (
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  No saved letters yet. Use Save Letter above to archive a letter record.
                </p>
              ) : (
                <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                  {savedLetters.map((entry) => (
                    <div
                      key={entry.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-sm truncate">{entry.title}</div>
                        <div className="text-xs tabular-data truncate" style={{color: 'var(--text-muted)'}}>
                          {entry.letterMeta?.refNo || entry.id} · {entry.letterMeta?.dateEc || entry.date} ·{' '}
                          {(entry.letterMeta?.language || 'om').toUpperCase()}
                          {entry.letterMeta?.recipient ? ` · To: ${entry.letterMeta.recipient}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadLetter(entry)}
                          className="bb-btn-secondary min-h-[38px] px-3 text-xs font-semibold"
                        >
                          Load
                        </button>
                        {confirmDeleteLogId === entry.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                deleteDirectorLog(entry.id);
                                setConfirmDeleteLogId(null);
                                showToast('Moved letter to 7-day Recycle Bin');
                              }}
                              className="min-h-[38px] px-2.5 rounded-lg text-[11px] font-bold border"
                              style={{
                                backgroundColor: 'var(--status-danger-text)',
                                color: '#FFFFFF',
                                borderColor: 'var(--status-danger-text)',
                              }}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLogId(null)}
                              className="bb-btn-secondary min-h-[38px] px-2 text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteLogId(entry.id)}
                            aria-label="Delete saved letter"
                            className="min-h-[38px] px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold hover:bg-[var(--status-danger-bg)]"
                            style={{color: 'var(--status-danger-text)'}}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        );
      })()}

      {/* Teacher Attendance & Substitute Cover Log */}
      {tab === 'staff' && (
        <section className="bb-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold">Teacher Attendance & Substitute Cover Log</h3>
            <div className="w-full sm:w-64">
              <EthiopianDateInput
                id="staff-attendance-date"
                value={staffDate}
                onChange={(iso) => setStaffDate(iso)}
              />
            </div>
          </div>
          <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {activeTeachers.map((t) => {
              const log = getTeacherLog(t.id);
              const curStatus = log?.status || 'Present';
              return (
                <div key={t.id} className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm">{t.fullName}</div>
                    <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                      {t.id} · {t.assignedRole}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(['Present', 'Absent', 'Late', 'Leave'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          saveTeacherAttendance({
                            id: `${staffDate}_${t.id}`,
                            teacherId: t.id,
                            date: staffDate,
                            status: st,
                            substituteTeacherId: log?.substituteTeacherId,
                            note: log?.note,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className="min-h-[38px] px-3 rounded-lg text-xs font-semibold border"
                        style={
                          curStatus === st
                            ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                            : {borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}
                        }
                      >
                        {st}
                      </button>
                    ))}
                    {(curStatus === 'Absent' || curStatus === 'Leave') && (
                      <select
                        value={log?.substituteTeacherId || ''}
                        onChange={(e) =>
                          saveTeacherAttendance({
                            id: `${staffDate}_${t.id}`,
                            teacherId: t.id,
                            date: staffDate,
                            status: curStatus,
                            substituteTeacherId: e.target.value || undefined,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className="bb-input text-xs py-1.5"
                      >
                        <option value="">Assign Substitute</option>
                        {activeTeachers
                          .filter((x) => x.id !== t.id)
                          .map((x) => (
                            <option key={x.id} value={x.id}>{x.fullName}</option>
                          ))}
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Grade 12 Exam Candidate Readiness Checklist */}
      {tab === 'g12' && (
        <section className="bb-card rounded-2xl overflow-x-auto">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-base font-bold flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              Grade 12 Exam Candidate Readiness Checklist
            </h3>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              Verifies 12-digit FIN, 16-digit FAN, identity photo, and Grades 9–10 general transcripts.
            </p>
          </div>
          <table className="w-full text-xs min-w-[700px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4 text-left">Candidate</th>
                <th className="py-3 px-3 text-center">FIN (12)</th>
                <th className="py-3 px-3 text-center">FAN (16)</th>
                <th className="py-3 px-3 text-center">Photo</th>
                <th className="py-3 px-3 text-center">G9–10 Transcripts</th>
                <th className="py-3 px-4 text-right">Readiness</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {g12Candidates.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center" style={{color: 'var(--text-muted)'}}>
                    No active Grade 12 candidates found.
                  </td>
                </tr>
              ) : (
                g12Candidates.map((c) => (
                  <tr key={c.student.id}>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold">{c.student.fullName}</div>
                      <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                        {c.student.id} · {c.student.stream}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center">{c.hasFin ? 'OK' : 'Missing'}</td>
                    <td className="py-2.5 px-3 text-center">{c.hasFan ? 'OK' : 'Missing'}</td>
                    <td className="py-2.5 px-3 text-center">{c.hasPhoto ? 'OK' : 'Missing'}</td>
                    <td className="py-2.5 px-3 text-center">{c.hasG9G10 ? 'OK' : 'Missing'}</td>
                    <td
                      className="py-2.5 px-4 text-right font-bold"
                      style={{color: c.ready ? 'var(--status-success-text)' : 'var(--status-warning-text)'}}
                    >
                      {c.ready ? 'Ready' : 'Incomplete'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Academic Calendar CRUD */}
      {tab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!evTitle.trim()) return;
              addCalendarEvent({title: evTitle.trim(), date: evDate, category: evCat});
              setEvTitle('');
            }}
            className="lg:col-span-5 bb-card rounded-2xl p-6 space-y-4"
          >
            <h3 className="text-base font-bold flex items-center gap-2">
              <CalendarDays className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              Add Calendar Event / Exam
            </h3>
            <input
              required
              value={evTitle}
              onChange={(e) => setEvTitle(e.target.value)}
              placeholder="e.g., Semester 1 Final Exams"
              className="bb-input w-full"
            />
            <EthiopianDateInput
              id="calendar-event-date"
              label="Event Date (E.C.)"
              required
              value={evDate}
              calendarEvents={snapshot.calendarEvents}
              onChange={(iso) => setEvDate(iso)}
            />
            <select
              value={evCat}
              onChange={(e) => setEvCat(e.target.value as AcademicCalendarEvent['category'])}
              className="bb-input w-full"
            >
              <option value="Exam">Exam</option>
              <option value="Holiday">Holiday</option>
              <option value="Event">Event</option>
              <option value="Deadline">Deadline</option>
            </select>
            <button type="submit" className="bb-btn-primary w-full">Add Event</button>
          </form>

          <section className="lg:col-span-7 bb-card rounded-2xl p-6 space-y-5">
            <div className="space-y-3">
              <h3 className="text-base font-bold">Scheduled Events</h3>
              <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                {(snapshot.calendarEvents || []).map((ev) => (
                  <div key={ev.id} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm">{ev.title}</div>
                      <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                        {formatDateByMode(ev.date, settings.calendarDisplayMode)} · {ev.category}
                      </div>
                    </div>
                    {confirmDeleteEventId === ev.id ? (
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            deleteCalendarEvent(ev.id);
                            setConfirmDeleteEventId(null);
                          }}
                          className="min-h-[38px] px-2.5 rounded-lg text-[11px] font-bold border"
                          style={{
                            backgroundColor: 'var(--status-danger-text)',
                            color: '#FFFFFF',
                            borderColor: 'var(--status-danger-text)',
                          }}
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteEventId(null)}
                          className="bb-btn-secondary min-h-[38px] px-2 text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteEventId(ev.id)}
                        aria-label={`Delete event ${ev.title}`}
                        className="min-h-[40px] px-2.5 inline-flex items-center gap-1 text-xs font-semibold rounded-lg hover:bg-[var(--status-danger-bg)] shrink-0"
                        style={{color: 'var(--status-danger-text)'}}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Event</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t space-y-2.5" style={{borderColor: 'var(--border-subtle)'}}>
              <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                Ethiopian National Public Holidays ({gcToEc(new Date()).year} E.C.)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {getEthiopianHolidaysForEcYear(gcToEc(new Date()).year).map((h) => (
                  <div
                    key={`${h.ecMonth}-${h.ecDay}-${h.isoDate}`}
                    className="p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2"
                    style={{
                      backgroundColor: 'var(--status-warning-bg)',
                      borderColor: 'var(--status-warning-border)',
                      color: 'var(--status-warning-text)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-bold truncate">{h.title}</div>
                      <div className="text-[11px] tabular-data opacity-90">{h.ecLabel}</div>
                    </div>
                    <span className="text-[10px] font-bold tabular-data shrink-0">{h.isoDate}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Audit Log */}
      {tab === 'audit' && (
        <section className="bb-card rounded-2xl overflow-x-auto">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-base font-bold">Governance & Change Audit Log</h3>
          </div>
          <table className="w-full text-xs min-w-[680px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4 text-left">Timestamp</th>
                <th className="py-3 px-3 text-left">Actor</th>
                <th className="py-3 px-3 text-left">Action</th>
                <th className="py-3 px-4 text-left">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {(snapshot.auditLogs || []).length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center" style={{color: 'var(--text-muted)'}}>
                    No governance actions logged yet.
                  </td>
                </tr>
              ) : (
                (snapshot.auditLogs || []).map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 tabular-data">{new Date(l.timestamp).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-semibold">{l.actor}</td>
                    <td className="py-2.5 px-3">{l.action}</td>
                    <td className="py-2.5 px-4">{l.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'ai' && (
        <div className="no-print">
          <AdminAiStrategyChat />
        </div>
      )}

      {rolloverOpen && <RolloverWizardModal onClose={() => setRolloverOpen(false)} />}
    </div>
  );
};

export default DirectorOfficeView;
