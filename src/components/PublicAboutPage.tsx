import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  GraduationCap,
  MapPin,
  QrCode,
  Send,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {getEffectiveCampusPhoto, readCachedCampusPhoto} from '../utils/campusPhoto';
import {resolveCloudflareSyncUrl} from '../utils/cloudSyncConfig';
import {SCHOOL_CREST_URL} from '../data/defaults';
import {
  OFFICIAL_TELEGRAM_BOT_HANDLE,
  OFFICIAL_TELEGRAM_BOT_URL,
} from '../utils/telegramLink';
import {useTelegramBackButton, useTelegramWebApp} from '../utils/telegramWebApp';
import {
  PublicLanguageGate,
  readExplicitUrlLang,
  replaceUrlLang,
  type PublicPortalLang,
} from './PublicLanguageGate';

type AboutLang = PublicPortalLang;

interface AboutCopy {
  back: string;
  title: string;
  localNames: string;
  location: string;
  values: string;
  overviewHeading: string;
  welcomeMessage: string;
  missionLabel: string;
  overviewBody: string;
  curriculumHeading: string;
  g910Title: string;
  g910Body: string;
  g1112NatTitle: string;
  g1112NatBody: string;
  g1112SocTitle: string;
  g1112SocBody: string;
  assessTitle: string;
  assessBody: string;
  dualCalTitle: string;
  dualCalBody: string;
  botSectionHeading: string;
  botCardTitle: string;
  botCardSub: string;
  botFeatures: string[];
  botOpenBtn: string;
  botCopyBtn: string;
  botCopiedBtn: string;
  digitalHeading: string;
  capVerifyTitle: string;
  capVerifyBody: string;
  capEnrollTitle: string;
  capEnrollBody: string;
  capCalendarTitle: string;
  capCalendarBody: string;
  capTrackTitle: string;
  capTrackBody: string;
  quickLinksHeading: string;
  guideBtn: string;
  enrollBtn: string;
  verifyBtn: string;
  footerLine: string;
}

const ABOUT_COPY: Record<AboutLang, AboutCopy> = {
  om: {
    back: "Gara Seensaatti Deebi'i",
    title: 'M.B. Sad. 2ffaa Biiftuu Barii',
    localNames: 'Biftu Bari Secondary School • ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    location: 'Aanaa Koree, Godina Arsii Lixaa, Oromiyaa',
    values: 'Barnoota • Hoggansa • Caalmaa',
    overviewHeading: 'Eenyummaa & Ergama Mana Barumsaa',
    welcomeMessage:
      'Barattoota, maatii barattootaa fi barsiisota jaalatamoo baga gara kaampaasii dijitaalaa M.B. Sad. 2ffaa Biiftuu Barii nagaan dhuftan!',
    missionLabel: 'Ergama Keenya',
    overviewBody:
      'M.B. Sad. 2ffaa Biiftuu Barii Aanaa Koree, Godina Arsii Lixaa, Oromiyaa keessatti barattoota kutaa 9ffaa hanga 12ffaatti tajaajila. Ergami keenya beekumsa saayinsii fi hawaasummaa cimaa, amala gaarii, hoggansa dhalootaa fi bulchiinsa barnootaa ifaa fi dijitaalaa hawaasaaf mijatu mirkaneessuu dha.',
    curriculumHeading: 'Caasaa Barnootaa (Kutaa 9–12)',
    g910Title: 'Kutaa 9 & 10 — Sadarkaa 2ffaa Waliigalaa',
    g910Body:
      'Barnoota bu’uuraa herrega, saayinsii uumamaa, afaanota, saayinsii hawaasaa fi ICT kan barattoota damee qophaa’inaaf qopheessu.',
    g1112NatTitle: 'Kutaa 11 & 12 — Damee Saayinsii Uumamaa',
    g1112NatBody:
      'Qophaa’ina cimaa Fiziksii, Keemistirii, Baayoloojii fi Herrega Saayinsii kan qormaata biyyaalessaa ESSLCE fi yuunivarsiitiif qopheessu.',
    g1112SocTitle: 'Kutaa 11 & 12 — Damee Saayinsii Hawaasaa',
    g1112SocBody:
      'Seenaa, Ji’oogiraafii, Ikoonoomiksii fi Herrega Hawaasaa dameewwan bulchiinsaa, seeraa fi daldalaaf qopheessu.',
    assessTitle: 'Madaallii Walitti Fufiinsaa (Continuous Assessment)',
    assessBody:
      'Qabxiin barattootaa hordoffii guyyaa guyyaa, hojii manaa, yaalii, qormaata walakkaa fi xumuraa tiin sirnaan madaalama.',
    dualCalTitle: 'Sagantaa Kaalaandarii Dachaa E.C. / G.C.',
    dualCalBody:
      'Guyyoonni galmee, qormaataa fi argama daree kaalaandarii Itoophiyaa (E.C.) fi Awurooppaa (G.C.) waliin yeroo tokkotti hojjetu.',
    botSectionHeading: 'Kaampaasii Dijitaalaa & Botiin Telegram Officiaalaa',
    botCardTitle: `${OFFICIAL_TELEGRAM_BOT_HANDLE} — Gargaaraa Telegram`,
    botCardSub:
      'Barattoonni, maatiin fi barsiisonni Afaan Oromoo, Amaariffaa fi Ingiliffaan bilbila isaanii irraa saffisaan fayyadamuu danda’u.',
    botFeatures: [
      'Galmee online tarkaanfii-tarkaanfiin suuraa fi nagahee waliin (/register)',
      'Haala iyyannoo APP-... yeroo barbaaddetti hordofuu (/status)',
      'ID barataa deebi’aa ENR-... barbaaduu (/findid)',
      'Qabxii mirkanaa’ee fi yaadachiisa/hojii manaa kutaa argachuu (/marks, /tasks)',
      'Beeksisa mana barumsaa Afaan Oromoo, Amaariffaa fi Ingiliffaan argachuu (/notices)',
    ],
    botOpenBtn: `${OFFICIAL_TELEGRAM_BOT_HANDLE} Telegram Irratti Bani`,
    botCopyBtn: `Koppii ${OFFICIAL_TELEGRAM_BOT_HANDLE}`,
    botCopiedBtn: 'Koppii Ta’eera!',
    digitalHeading: 'Tajaajilaalee Dijitaalaa Dabalataa',
    capVerifyTitle: 'Mirkaneessa Kaardii QR (?verify=1)',
    capVerifyBody:
      'Qulqullina kaardii eenyummaa barattootaa fi barsiisotaa daqiiqaa tokko keessatti QR iskaaniin mirkaneessi.',
    capEnrollTitle: 'Galmee Toora Interneetii (?enroll=1)',
    capEnrollBody:
      'Barattoonni haaraan, jijjiirraan, kan darbanii fi kan irra deebi’an weebii ykn Telegram irraa galmaa’u.',
    capCalendarTitle: 'Kaalaandarii Dachaa E.C. / G.C.',
    capCalendarBody:
      'Guyyoota barnootaa, qormaataa fi taateewwan mana barumsaa walfaana hordofi.',
    capTrackTitle: 'Poortaalii Hordoffii Barataa',
    capTrackBody:
      'Barattoonni ID ENR-... fi jecha icciitii isaaniin qabxii fi argama daree hordofuu danda’u.',
    quickLinksHeading: 'Qajeelfama & Liinkiiwwan Hawaasaa',
    guideBtn: 'Qajeelfama Galmee Tarkaanfii-Tarkaanfiin',
    enrollBtn: 'Galmee Toora Interneetii (?enroll=1)',
    verifyBtn: 'Mirkaneessa ID Barataa/Hojjetaa (?verify=1)',
    footerLine: 'Barnoota • Hoggansa • Caalmaa',
  },
  am: {
    back: 'ወደ መግቢያ ይመለሱ',
    title: 'ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    localNames: 'Biftu Bari Secondary School • M.B. Sad. 2ffaa Biiftuu Barii',
    location: 'ኮሬ ወረዳ፣ ምዕራብ አርሲ ዞን፣ ኦሮሚያ',
    values: 'ትምህርት • አመራር • ልህቀት',
    overviewHeading: 'ስለ ትምህርት ቤቱ እና ተልዕኮ',
    welcomeMessage:
      'ውድ ተማሪዎች፣ ወላጆች እና መምህራን ወደ ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት ዲጂታል ካምፓስ በደህና መጡ!',
    missionLabel: 'ተልዕኳችን',
    overviewBody:
      'ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት በኦሮሚያ ክልል፣ ምዕራብ አርሲ ዞን፣ ኮሬ ወረዳ ውስጥ ከ9ኛ እስከ 12ኛ ክፍል ጥራት ያለው ትምህርት ይሰጣል። ተልዕኳችን በሳይንስና ማህበራዊ ትምህርቶች የበቁ፣ ስነ-ምግባር ያላቸው እና ለከፍተኛ ትምህርት ዝግጁ የሆኑ ተማሪዎችን ማፍራት ነው።',
    curriculumHeading: 'የትምህርት መዋቅር (9ኛ–12ኛ ክፍል)',
    g910Title: '9ኛ እና 10ኛ ክፍል — አጠቃላይ ሁለተኛ ደረጃ',
    g910Body:
      'ተማሪዎችን ለ11ኛ እና 12ኛ ክፍል የመሰናዶ ዘርፎች የሚያዘጋጁ መሰረታዊ የሳይንስ፣ ሒሳብ፣ ቋንቋ እና ICT ትምህርቶች።',
    g1112NatTitle: '11ኛ እና 12ኛ ክፍል — የተፈጥሮ ሳይንስ ዘርፍ',
    g1112NatBody:
      'ለብሔራዊ ፈተና (ESSLCE) እና ለዩኒቨርሲቲ ዝግጅት የተጠናከሩ የፊዚክስ፣ ኬሚስትሪ፣ ባዮሎጂ እና ሒሳብ ትምህርቶች።',
    g1112SocTitle: '11ኛ እና 12ኛ ክፍል — ማህበራዊ ሳይንስ ዘርፍ',
    g1112SocBody:
      'ለአስተዳደር፣ ሕግ እና ንግድ ትምህርቶች የሚያዘጋጁ የታሪክ፣ ጂኦግራፊ፣ ኢኮኖሚክስ እና ሒሳብ ትምህርቶች።',
    assessTitle: 'ቀጣይነት ያለው ምዘና (Continuous Assessment)',
    assessBody:
      'የተማሪዎች ውጤት በክፍል ተሳትፎ፣ በቤት ስራ፣ በላቦራቶሪ፣ በአጋማሽ እና በማጠቃለያ ፈተናዎች በግልጽ ይመዘገባል።',
    dualCalTitle: 'የኢትዮጵያና ግሪጎሪያን ሁለትዮሽ ቀን መቁጠሪያ',
    dualCalBody:
      'የምዝገባ ቀናት፣ ፈተናዎች እና የክፍል መርሃ ግብሮች በኢትዮጵያ (E.C.) እና በግሪጎሪያን (G.C.) አቆጣጠር ተቀናጅተዋል።',
    botSectionHeading: 'ዲጂታል ካምፓስ እና ኦፊሴላዊ የቴሌግራም ቦት',
    botCardTitle: `${OFFICIAL_TELEGRAM_BOT_HANDLE} — የቴሌግራም ረዳት`,
    botCardSub:
      'ተማሪዎች፣ ወላጆች እና መምህራን በአፋን ኦሮሞ፣ በአማርኛ እና በእንግሊዝኛ በቀጥታ በቴሌግራም መጠቀም ይችላሉ።',
    botFeatures: [
      'በፎቶና ደረሰኝ የተሟላ የመስመር ላይ ምዝገባ በቴሌግራም (/register)',
      'የማመልከቻ APP-... ሁኔታ ክትትል (/status)',
      'የነባር ተማሪ ENR-... መለያ መፈለጊያ (/findid)',
      'የተረጋገጡ ውጤቶች እና የክፍል ስራ/ማስታወሻ መልዕክቶች (/marks, /tasks)',
      'ኦፊሴላዊ የትምህርት ቤት ማስታወቂያዎች በሶስቱም ቋንቋዎች (/notices)',
    ],
    botOpenBtn: `${OFFICIAL_TELEGRAM_BOT_HANDLE} በቴሌግራም ክፈት`,
    botCopyBtn: `${OFFICIAL_TELEGRAM_BOT_HANDLE} ቅዳ`,
    botCopiedBtn: 'ተቀድቷል!',
    digitalHeading: 'ተጨማሪ ዲጂታል አገልግሎቶች',
    capVerifyTitle: 'የQR መታወቂያ ማረጋገጫ (?verify=1)',
    capVerifyBody:
      'የተማሪ እና የመምህር መታወቂያ ካርዶችን በQR ስካን በፍጥነት ያረጋግጡ።',
    capEnrollTitle: 'የመስመር ላይ ምዝገባ (?enroll=1)',
    capEnrollBody:
      'አዲስ፣ ዝውውር፣ የታለፉ እና የሚደግሙ ተማሪዎች ከስልካቸው በቀላሉ መመዝገብ ይችላሉ።',
    capCalendarTitle: 'ሁለትዮሽ ቀን መቁጠሪያ (E.C. / G.C.)',
    capCalendarBody:
      'የትምህርት ቤት ቀናትን እና መርሃ ግብሮችን በኢትዮጵያ እና በግሪጎሪያን አቆጣጠር ይከታተሉ።',
    capTrackTitle: 'የተማሪ ፖርታል ክትትል',
    capTrackBody:
      'ተማሪዎች በENR-... መለያቸው እና የይለፍ ቃላቸው ውጤት፣ ክትትል እና የምዝገባ ሁኔታቸውን ማየት ይችላሉ።',
    quickLinksHeading: 'ፈጣን የህዝብ አገልግሎቶች',
    guideBtn: 'የደረጃ በደረጃ የምዝገባ መመሪያ',
    enrollBtn: 'የመስመር ላይ ምዝገባ (?enroll=1)',
    verifyBtn: 'የተማሪ/ሰራተኛ መታወቂያ ማረጋገጫ (?verify=1)',
    footerLine: 'ትምህርት • አመራር • ልህቀት',
  },
  en: {
    back: 'Back to Sign In',
    title: 'Biftu Bari Secondary School',
    localNames: 'M.B. Sad. 2ffaa Biiftuu Barii • ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    location: 'Kore Woreda, West Arsi Zone, Oromia',
    values: 'Learning • Leadership • Excellence',
    overviewHeading: 'School Overview & Mission',
    welcomeMessage:
      'Warm welcome to students, parents, and educators visiting the digital campus of Biftu Bari Secondary School.',
    missionLabel: 'Our Mission',
    overviewBody:
      'Serving learners across Kore Woreda, West Arsi Zone, Oromia from Grade 9 through Grade 12, our mission is to cultivate strong academic foundations, civic leadership, and transparent digital-first school services accessible to every family.',
    curriculumHeading: 'Academic Structure (Grades 9–12)',
    g910Title: 'General Secondary — Grades 9 & 10',
    g910Body:
      'Comprehensive foundation in sciences, mathematics, languages, social studies, and ICT preparing students for senior streams.',
    g1112NatTitle: 'Preparatory Stream — Grades 11 & 12 Natural Science',
    g1112NatBody:
      'Rigorous study in physics, chemistry, biology, and natural-science mathematics geared toward ESSLCE national exams and university.',
    g1112SocTitle: 'Preparatory Stream — Grades 11 & 12 Social Science',
    g1112SocBody:
      'Focused preparation in history, geography, economics, and social-science mathematics for leadership, business, and law.',
    assessTitle: 'Continuous Assessment Framework',
    assessBody:
      'Student mastery is evaluated consistently through class participation, coursework, labs, midterms, and final assessments.',
    dualCalTitle: 'Ethiopian & Gregorian Dual-Calendar Scheduling',
    dualCalBody:
      'All admissions, term milestones, and attendance records synchronize accurately across E.C. and G.C. calendars.',
    botSectionHeading: 'Digital Campus & Official Telegram Companion',
    botCardTitle: `${OFFICIAL_TELEGRAM_BOT_HANDLE} — Official Telegram Bot`,
    botCardSub:
      'Built for students, parents, and teachers to complete school tasks right inside Telegram in Afaan Oromo, Amharic, and English.',
    botFeatures: [
      'Step-by-step online registration with portrait and receipt uploads (/register)',
      'Real-time APP-... application status tracking (/status)',
      'Returning-student ENR-... ID lookup (/findid)',
      'Verified student marks plus section assignments and notes alerts (/marks, /tasks)',
      'Official school notices delivered in Afaan Oromo, Amharic, and English (/notices)',
    ],
    botOpenBtn: `Open ${OFFICIAL_TELEGRAM_BOT_HANDLE} on Telegram`,
    botCopyBtn: `Copy ${OFFICIAL_TELEGRAM_BOT_HANDLE}`,
    botCopiedBtn: 'Copied!',
    digitalHeading: 'Core Digital Campus Services',
    capVerifyTitle: 'Verified QR ID Cards (?verify=1)',
    capVerifyBody:
      'Instant public verification of authentic student and teacher school ID cards without exposing private records.',
    capEnrollTitle: 'Online Self-Registration (?enroll=1)',
    capEnrollBody:
      'Guided mobile registration for Grade 9, Transferred, Promoted, and Repeated students with receipt verification.',
    capCalendarTitle: 'Dual E.C. / G.C. Calendar',
    capCalendarBody:
      'Unified school dates, timetables, and academic events synced cleanly across Ethiopian and Gregorian dates.',
    capTrackTitle: 'Student Portal Tracking',
    capTrackBody:
      'Approved students sign in with their ENR-... ID to review marks, attendance, and class announcements.',
    quickLinksHeading: 'Quick Public Portal Links',
    guideBtn: 'Step-by-Step Registration Guide (?guide=1)',
    enrollBtn: 'Online Registration (?enroll=1)',
    verifyBtn: 'Student/Staff ID Verification (?verify=1)',
    footerLine: 'Learning • Leadership • Excellence',
  },
};

export const PublicAboutPage: React.FC = () => {
  const [langConfirmed, setLangConfirmed] = useState<boolean>(
    () => readExplicitUrlLang() !== null,
  );
  const [lang, setLang] = useState<AboutLang>(() => readExplicitUrlLang() ?? 'om');
  const selectLang = (next: AboutLang) => {
    setLang(next);
    replaceUrlLang(next);
    setLangConfirmed(true);
  };
  const [campusFailed, setCampusFailed] = useState(false);
  const [copiedHandle, setCopiedHandle] = useState(false);
  const t = ABOUT_COPY[lang];
  const {isTelegramMiniApp} = useTelegramWebApp();
  useTelegramBackButton(isTelegramMiniApp, () => {
    window.location.href = '/';
  });
  const ethiopicFont =
    lang === 'am' ? "'Noto Sans Ethiopic', system-ui, sans-serif" : undefined;

  useEffect(() => {
    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.setAttribute('name', 'robots');
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.setAttribute('content', 'noindex, nofollow');
  }, []);

  const {schoolLogo, campusPhoto} = useMemo(() => {
    let logo = SCHOOL_CREST_URL;
    let photo = '';
    try {
      const cachedCampus = readCachedCampusPhoto();
      photo = cachedCampus?.dataUrl || '';
      const raw = localStorage.getItem('biftu_bari_mirror_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          settings?: Parameters<typeof getEffectiveCampusPhoto>[0];
        };
        const storedLogo = parsed?.settings?.media?.schoolLogo;
        if (
          storedLogo &&
          (storedLogo.startsWith('data:image/') || storedLogo.startsWith('https://'))
        ) {
          logo = storedLogo;
        }
        if (parsed?.settings) {
          photo =
            getEffectiveCampusPhoto(
              parsed.settings,
              parsed.settings.cloudSync?.endpointUrl || resolveCloudflareSyncUrl(),
            ) || photo;
        }
      }
    } catch {
      // ignore storage errors
    }
    return {schoolLogo: logo, campusPhoto: photo};
  }, []);

  const handleCopyBotHandle = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(OFFICIAL_TELEGRAM_BOT_HANDLE);
      } else {
        const ta = document.createElement('textarea');
        ta.value = OFFICIAL_TELEGRAM_BOT_HANDLE;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedHandle(true);
      window.setTimeout(() => setCopiedHandle(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!langConfirmed) {
    return (
      <PublicLanguageGate
        destination="about"
        schoolLogo={schoolLogo}
        onSelect={selectLang}
      />
    );
  }

  return (
    <div
      className="min-h-[100dvh] bg-[#F8FAFC] text-slate-900 flex flex-col"
      style={{fontFamily: ethiopicFont}}
    >
      {/* Hero Banner with optional configured campusPhoto + navy scrim */}
      <header
        className="relative w-full bg-[#0B2545] text-white overflow-hidden shadow-md"
        style={{
          paddingTop: 'max(1rem, env(safe-area-inset-top))',
          borderBottom: '3px solid #D99B26',
        }}
      >
        {campusPhoto && !campusFailed && (
          <>
            <img
              src={campusPhoto}
              alt="Biftu Bari Secondary School campus"
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onError={() => setCampusFailed(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-35"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B2545] via-[#0B2545]/80 to-[#0B2545]/60" />
          </>
        )}

        <div className="relative z-10 max-w-4xl mx-auto px-4 pt-1 pb-8 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <a
              href="/"
              className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-semibold text-white/90 hover:text-[#F6C453] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>{t.back}</span>
            </a>

            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-white/10 border border-white/15 shrink-0"
              role="group"
              aria-label="Language switcher"
            >
              {(['om', 'am', 'en'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => selectLang(code)}
                  className="min-h-[34px] px-2.5 rounded-md text-[11px] font-bold transition-colors"
                  style={
                    lang === code
                      ? {backgroundColor: '#D99B26', color: '#0B2545'}
                      : {color: 'rgba(255,255,255,0.85)'}
                  }
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-16 h-16 rounded-full p-[2.5px] bg-[#D99B26] shrink-0 shadow-lg">
              <img
                src={schoolLogo}
                alt="Biftu Bari Secondary School Crest"
                className="w-full h-full rounded-full object-cover bg-white"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white [text-wrap:balance]">
                {t.title}
              </h1>
              <p className="text-xs sm:text-sm text-white/85">{t.localNames}</p>
              <p className="text-xs text-[#F6C453] font-semibold flex flex-wrap items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.location}</span>
                <span aria-hidden="true">·</span>
                <span>{t.values}</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6 space-y-8">
        {/* School Overview & Mission */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-3 shadow-sm">
          <div className="flex items-center gap-2 text-[#0B2545]">
            <GraduationCap className="w-5 h-5 text-[#D99B26] shrink-0" aria-hidden="true" />
            <h2 className="text-lg font-extrabold">{t.overviewHeading}</h2>
          </div>
          <p className="text-sm font-semibold text-[#0B2545] leading-relaxed">
            {t.welcomeMessage}
          </p>
          <div className="pt-2 border-t border-slate-100 space-y-1">
            <p className="text-xs font-bold uppercase tracking-wide text-[#9A3412]">
              {t.missionLabel}
            </p>
            <p className="text-sm leading-relaxed text-slate-700">{t.overviewBody}</p>
          </div>
        </section>

        {/* Academic Structure (Grades 9–12) */}
        <section className="space-y-4">
          <h2 className="text-lg font-extrabold text-[#0B2545] flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#D99B26] shrink-0" aria-hidden="true" />
            <span>{t.curriculumHeading}</span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5 shadow-sm">
              <h3 className="text-sm font-bold text-[#0B2545]">{t.g910Title}</h3>
              <p className="text-xs leading-relaxed text-slate-600">{t.g910Body}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5 shadow-sm">
              <h3 className="text-sm font-bold text-[#0B2545]">{t.g1112NatTitle}</h3>
              <p className="text-xs leading-relaxed text-slate-600">{t.g1112NatBody}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5 shadow-sm">
              <h3 className="text-sm font-bold text-[#0B2545]">{t.g1112SocTitle}</h3>
              <p className="text-xs leading-relaxed text-slate-600">{t.g1112SocBody}</p>
            </article>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <ClipboardCheck className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#0B2545]">{t.assessTitle}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{t.assessBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <Calendar className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#0B2545]">{t.dualCalTitle}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{t.dualCalBody}</p>
              </div>
            </article>
          </div>
        </section>

        {/* Highlighted Digital Campus & Official @BiftuBariSchoolBot Section */}
        <section className="space-y-4">
          <h2 className="text-lg font-extrabold text-[#0B2545]">{t.botSectionHeading}</h2>
          <div
            className="rounded-2xl p-5 sm:p-6 text-white space-y-4 border shadow-md"
            style={{
              backgroundColor: '#0B2545',
              borderColor: 'rgba(217, 155, 38, 0.75)',
            }}
          >
            <div className="flex items-start gap-3">
              <span className="w-11 h-11 rounded-xl bg-[#D99B26] text-[#0B2545] inline-flex items-center justify-center shrink-0">
                <Send className="w-5 h-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1">
                <h3 className="text-base sm:text-lg font-extrabold text-white">
                  {t.botCardTitle}
                </h3>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {t.botCardSub}
                </p>
              </div>
            </div>

            <ul className="space-y-2 pt-1 text-xs sm:text-sm text-slate-100">
              {t.botFeatures.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <CheckCircle2
                    className="w-4 h-4 text-[#F6C453] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span className="leading-relaxed">{item}</span>
                </li>
              ))}
            </ul>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
              <a
                href={OFFICIAL_TELEGRAM_BOT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#D99B26] text-[#0B2545] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 hover:bg-[#e5ab3a] transition-colors"
              >
                <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t.botOpenBtn}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={() => void handleCopyBotHandle()}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-white/25 bg-white/10 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-white/15 transition-colors"
              >
                {copiedHandle ? (
                  <Check className="w-4 h-4 text-[#F6C453] shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="w-4 h-4 text-[#F6C453] shrink-0" aria-hidden="true" />
                )}
                <span>{copiedHandle ? t.botCopiedBtn : t.botCopyBtn}</span>
              </button>
            </div>
          </div>

          <h3 className="text-sm font-bold text-[#0B2545] pt-1">{t.digitalHeading}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <QrCode className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-[#0B2545]">{t.capVerifyTitle}</h4>
                <p className="text-xs leading-relaxed text-slate-600">{t.capVerifyBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <UserPlus className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-[#0B2545]">{t.capEnrollTitle}</h4>
                <p className="text-xs leading-relaxed text-slate-600">{t.capEnrollBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <Calendar className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-[#0B2545]">{t.capCalendarTitle}</h4>
                <p className="text-xs leading-relaxed text-slate-600">{t.capCalendarBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <ShieldCheck className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-[#0B2545]">{t.capTrackTitle}</h4>
                <p className="text-xs leading-relaxed text-slate-600">{t.capTrackBody}</p>
              </div>
            </article>
          </div>
        </section>

        {/* Quick Public Portal Links */}
        <section className="space-y-3 pt-1 pb-4">
          <h2 className="text-sm font-bold text-[#0B2545] text-center">
            {t.quickLinksHeading}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <a
              href="/?guide=1"
              className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-[#0B2545] text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-slate-50 transition-colors text-center"
            >
              <BookOpen className="w-4 h-4 text-[#D99B26] shrink-0" aria-hidden="true" />
              <span>{t.guideBtn}</span>
            </a>
            <a
              href="/?enroll=1"
              className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#0B2545] text-white text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-[#13345e] transition-colors shadow-sm text-center"
            >
              <span>{t.enrollBtn}</span>
              <ArrowRight className="w-4 h-4 text-[#F6C453] shrink-0" aria-hidden="true" />
            </a>
            <a
              href="/?verify=1"
              className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-[#0B2545] text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-slate-50 transition-colors text-center"
            >
              <QrCode className="w-4 h-4 text-[#D99B26] shrink-0" aria-hidden="true" />
              <span>{t.verifyBtn}</span>
            </a>
          </div>
        </section>
      </main>

      <footer
        className="w-full bg-[#0B2545] text-[#F6C453] py-4 px-4 text-center text-[11px] font-semibold"
        style={{
          borderTop: '2.5px solid #D99B26',
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
        }}
      >
        {t.footerLine}
      </footer>
    </div>
  );
};

export default PublicAboutPage;
