import React, {useMemo, useState} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  MapPin,
  QrCode,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {getEffectiveCampusPhoto, readCachedCampusPhoto} from '../utils/campusPhoto';
import {resolveCloudflareSyncUrl} from '../utils/cloudSyncConfig';
import {SCHOOL_CREST_URL} from '../data/defaults';

type AboutLang = 'om' | 'am' | 'en';

interface AboutCopy {
  back: string;
  title: string;
  localNames: string;
  location: string;
  values: string;
  overviewHeading: string;
  overviewBody: string;
  curriculumHeading: string;
  g910Title: string;
  g910Body: string;
  g1112NatTitle: string;
  g1112NatBody: string;
  g1112SocTitle: string;
  g1112SocBody: string;
  digitalHeading: string;
  capVerifyTitle: string;
  capVerifyBody: string;
  capEnrollTitle: string;
  capEnrollBody: string;
  capCalendarTitle: string;
  capCalendarBody: string;
  capTrackTitle: string;
  capTrackBody: string;
  enrollBtn: string;
  guideBtn: string;
  footerLine: string;
}

const ABOUT_COPY: Record<AboutLang, AboutCopy> = {
  om: {
    back: 'Gara Seensaatti Deebi\'i',
    title: 'M.B. Sad. 2ffaa Biiftuu Barii',
    localNames: 'Biftu Bari Secondary School • ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    location: 'Aanaa Koree, Godina Arsii Lixaa, Oromiyaa',
    values: 'Barnoota • Hoggansa • Caalmaa',
    overviewHeading: 'Waa\'ee Mana Barumsaa Keenyaa',
    overviewBody:
      'M.B. Sad. 2ffaa Biiftuu Barii dargaggoota Aanaa Koree fi naannawa isheetiif barnoota qulqullina qabu kutaa 9ffaa hanga 12ffaatti ni kenna. Bulchiinsa ifaa, qorannoo barnootaa ammayyaa fi tajaajila dijitaalaa hawaasaaf mijatu ijaaruu irratti xiyyeeffanna.',
    curriculumHeading: 'Sagantaa Barnootaa & Dandeettii',
    g910Title: 'Kutaa 9–10 (Waliigalaa / General)',
    g910Body:
      'Barnoota bu\'uuraa saayinsii, herrega, afaanota, saayinsii hawaasaa fi ICT kan barattoota kutaa 11ffaa fi 12ffaaf qopheessu.',
    g1112NatTitle: 'Kutaa 11–12 (Saayinsii Uumamaa)',
    g1112NatBody:
      'Fiziksii, Keemistirii, Baayoloojii, Herrega Saayinsii fi barnoota deeggaraa yuunivarsiitiif qopheessu.',
    g1112SocTitle: 'Kutaa 11–12 (Saayinsii Hawaasaa)',
    g1112SocBody:
      'Seenaa, Ji\'oogiraafii, Ikoonoomiksii, Herrega Hawaasaa fi barnoota ogummaa bulchiinsaa fi seeraa.',
    digitalHeading: 'Tajaajila Kaampaasii Dijitaalaa',
    capVerifyTitle: 'Mirkaneessa Kaardii QR (?verify=1)',
    capVerifyBody:
      'Qulqullina kaardii eenyummaa barattootaa fi barsiisotaa daqiiqaa tokko keessatti QR iskaaniin mirkaneessi.',
    capEnrollTitle: 'Galmee Toora Interneetii (?enroll=1)',
    capEnrollBody:
      'Barattoonni haaraan, jijjiirraan, kan darbanii fi kan irra deebi\'an bilbila irraa salphaatti galmaa\'uu danda\'u.',
    capCalendarTitle: 'Kaalaandarii Dachaa E.C. / G.C.',
    capCalendarBody:
      'Guyyoota barnootaa, qormaataa fi taateewwan mana barumsaa lakkoofsa guyyaa Itoophiyaa fi Awurooppaatiin walfaana hordofi.',
    capTrackTitle: 'Poortaalii Hordoffii Barataa',
    capTrackBody:
      'Barattoonni ID ENR-... fi jecha icciitii isaaniin qabxii, argama daree fi haala galmee hordofuu danda\'u.',
    enrollBtn: 'Galmee Toora Interneetii',
    guideBtn: 'Qajeelfama Galmee Dubbisi',
    footerLine: 'Barnoota • Hoggansa • Caalmaa',
  },
  am: {
    back: 'ወደ መግቢያ ይመለሱ',
    title: 'ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    localNames: 'Biftu Bari Secondary School • M.B. Sad. 2ffaa Biiftuu Barii',
    location: 'ኮሬ ወረዳ፣ ምዕራብ አርሲ ዞን፣ ኦሮሚያ',
    values: 'ትምህርት • አመራር • ልህቀት',
    overviewHeading: 'ስለ ትምህርት ቤታችን',
    overviewBody:
      'ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት በኮሬ ወረዳና አካባቢው ለሚገኙ ተማሪዎች ከ9ኛ እስከ 12ኛ ክፍል ጥራት ያለው ትምህርት ይሰጣል። ግልጽ አስተዳደር፣ አስተማማኝ የትምህርት መረጃ እና ዘመናዊ ዲጂታል አገልግሎት ላይ እናተኩራለን።',
    curriculumHeading: 'የትምህርት መርሃ ግብር',
    g910Title: '9ኛ–10ኛ ክፍል (አጠቃላይ)',
    g910Body:
      'ተማሪዎችን ለ11ኛ እና 12ኛ ክፍል ዘርፎች የሚያዘጋጁ መሰረታዊ የሳይንስ፣ ሒሳብ፣ ቋንቋ እና ቴክኖሎጂ ትምህርቶች።',
    g1112NatTitle: '11ኛ–12ኛ ክፍል (የተፈጥሮ ሳይንስ)',
    g1112NatBody:
      'ለከፍተኛ ትምህርትና ምርምር የሚያዘጋጁ ፊዚክስ፣ ኬሚስትሪ፣ ባዮሎጂ እና ሒሳብ ትምህርቶች።',
    g1112SocTitle: '11ኛ–12ኛ ክፍል (ማህበራዊ ሳይንስ)',
    g1112SocBody:
      'ታሪክ፣ ጂኦግራፊ፣ ኢኮኖሚክስ፣ ሒሳብ እና የማህበረሰብ አመራር መሰረታዊ ትምህርቶች።',
    digitalHeading: 'ዲጂታል አገልግሎቶች',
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
    enrollBtn: 'የመስመር ላይ ምዝገባ',
    guideBtn: 'የምዝገባ መመሪያ ያንብቡ',
    footerLine: 'ትምህርት • አመራር • ልህቀት',
  },
  en: {
    back: 'Back to Sign In',
    title: 'Biftu Bari Secondary School',
    localNames: 'M.B. Sad. 2ffaa Biiftuu Barii • ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    location: 'Kore Woreda, West Arsi Zone, Oromia',
    values: 'Learning • Leadership • Excellence',
    overviewHeading: 'About Our School',
    overviewBody:
      'Biftu Bari Secondary School serves learners across Kore Woreda and surrounding communities with structured secondary education from Grade 9 to Grade 12. We combine strong academic standards with transparent, offline-ready digital administration.',
    curriculumHeading: 'Academic Programs',
    g910Title: 'Grades 9–10 (General)',
    g910Body:
      'Core foundation across sciences, mathematics, languages, social studies, and ICT preparing learners for senior secondary streams.',
    g1112NatTitle: 'Grades 11–12 (Natural Science)',
    g1112NatBody:
      'Focused preparation in physics, chemistry, biology, and natural-science mathematics for university pathways.',
    g1112SocTitle: 'Grades 11–12 (Social Science)',
    g1112SocBody:
      'Structured study in history, geography, economics, and social-science mathematics for civic, business, and law careers.',
    digitalHeading: 'Digital Campus Capabilities',
    capVerifyTitle: 'Verified QR ID Cards (?verify=1)',
    capVerifyBody:
      'Instant public verification of authentic student and teacher school ID cards without exposing private data.',
    capEnrollTitle: 'Online Self-Registration (?enroll=1)',
    capEnrollBody:
      'Guided mobile registration for Grade 9, Transferred, Promoted, and Repeated students with receipt uploads and status tracking.',
    capCalendarTitle: 'Dual E.C. / G.C. Calendar',
    capCalendarBody:
      'Unified school dates, timetables, and academic events synced seamlessly between Ethiopian and Gregorian calendars.',
    capTrackTitle: 'Student Portal Tracking',
    capTrackBody:
      'Approved students sign in with their ENR-... ID to track marks, attendance, and registration status.',
    enrollBtn: 'Go to Online Registration',
    guideBtn: 'Read Registration Guide',
    footerLine: 'Learning • Leadership • Excellence',
  },
};

export const PublicAboutPage: React.FC = () => {
  const [lang, setLang] = useState<AboutLang>('om');
  const [campusFailed, setCampusFailed] = useState(false);
  const t = ABOUT_COPY[lang];
  const ethiopicFont =
    lang === 'am' ? "'Noto Sans Ethiopic', system-ui, sans-serif" : undefined;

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
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B2545] via-[#0B2545]/75 to-[#0B2545]/60" />
          </>
        )}

        <div className="relative z-10 max-w-4xl mx-auto px-4 pt-1 pb-8 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <a
              href="/"
              className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-semibold text-white/90 hover:text-[#F6C453] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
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
                  onClick={() => setLang(code)}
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
              <p className="text-xs text-[#F6C453] font-semibold flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>{t.location}</span>
                <span aria-hidden="true">·</span>
                <span>{t.values}</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6 space-y-8">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-2 shadow-sm">
          <h2 className="text-lg font-extrabold text-[#0B2545]">{t.overviewHeading}</h2>
          <p className="text-sm leading-relaxed text-slate-700">{t.overviewBody}</p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-[#0B2545] flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#D99B26]" />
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
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-[#0B2545]">{t.digitalHeading}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <QrCode className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#0B2545]">{t.capVerifyTitle}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{t.capVerifyBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <UserPlus className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#0B2545]">{t.capEnrollTitle}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{t.capEnrollBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <Calendar className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#0B2545]">{t.capCalendarTitle}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{t.capCalendarBody}</p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 flex items-start gap-3 shadow-sm">
              <ShieldCheck className="w-5 h-5 text-[#D99B26] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[#0B2545]">{t.capTrackTitle}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{t.capTrackBody}</p>
              </div>
            </article>
          </div>
        </section>

        <section className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 pb-4">
          <a
            href="/?enroll=1"
            className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-[#0B2545] text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-[#13345e] transition-colors shadow-sm"
          >
            <span>{t.enrollBtn}</span>
            <ArrowRight className="w-4 h-4 text-[#F6C453]" />
          </a>
          <a
            href="/?guide=1"
            className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-300 bg-white text-[#0B2545] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 transition-colors"
          >
            <span>{t.guideBtn}</span>
          </a>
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
