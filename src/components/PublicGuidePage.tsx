import React, {useMemo, useState} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  IdCard,
  Receipt,
  Send,
  UserCheck,
  XCircle,
} from 'lucide-react';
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

type GuideLang = PublicPortalLang;

interface GuideCopy {
  back: string;
  pageTitle: string;
  pageSubtitle: string;
  heroNotice: string;
  step1Heading: string;
  step1Intro: string;
  pathGrade9Title: string;
  pathGrade9Body: string;
  pathTransferTitle: string;
  pathTransferBody: string;
  pathReturnTitle: string;
  pathReturnBody: string;
  step2Heading: string;
  step2Intro: string;
  docPortraitTitle: string;
  docPortraitBody: string;
  docEmergencyTitle: string;
  docEmergencyBody: string;
  docReceiptTitle: string;
  docReceiptBody: string;
  step3Heading: string;
  step3Items: string[];
  doTitle: string;
  doItems: string[];
  neverTitle: string;
  neverItems: string[];
  ctaBtn: string;
  aboutLink: string;
  tgBannerText: string;
  tgBannerBtn: string;
  footerLine: string;
}

const GUIDE_COPY: Record<GuideLang, GuideCopy> = {
  om: {
    back: 'Gara Seensaatti Deebi\'i',
    pageTitle: 'Qajeelfama Galmee Toora Interneetii',
    pageSubtitle: 'M.B. Sad. 2ffaa Biiftuu Barii • Aanaa Koree',
    heroNotice:
      'Barataa duraan M.B. Biiftuu Barii barattu yoo taate, "Promoted" ykn "Repeated" filadhu — gonkumaa "New" hin filatin.',
    step1Heading: 'Tarkaanfii 1: Gosa Galmee Sirrii Filadhu',
    step1Intro: 'Gosa galmee sadii keessaa haala keetiin kan walsimu qofa filadhu.',
    pathGrade9Title: 'Haaraa → Kutaa 9ffaa (Grade 9)',
    pathGrade9Body:
      'Lakk. Galmee Kutaa 8ffaa dijiitii 7 qabu (fakkeenya: 0054391, zeeroo jalqabaa osoo hin haqin) fi kaardii Ministeeraa Kutaa 8ffaa qopheeffadhu. OEB STU ID yoo qabaatte galchuu dandeessa (dirqama miti).',
    pathTransferTitle: 'Haaraa → Jijjiirraa (Transferred)',
    pathTransferBody:
      'OEB STU ID lakkoofsa qofa (qubee malee, fakkeenya: 104829537), maqaa mana barumsaa duraanii fi tiraanskriiptii mana barumsaa duraanii qopheeffadhu.',
    pathReturnTitle: 'Kan Darbe / Kan Irra Deebi\'u (Promoted / Repeated)',
    pathReturnBody:
      'ID galmee kee ENR-... galchi. Yoo irraanfatte "Forgot your ENR ID?" cuqaasuun maqaa guutuu, guyyaa dhalootaa (E.C.) fi lakk. bilbila yeroo balaa fayyadamuun barbaadi.',
    step2Heading: 'Tarkaanfii 2: Suuraa, Quunnamtii & Nagahee Qopheessi',
    step2Intro: 'Suuraawwan ifa ta\'anii fi sirrii ta\'an qofa fe\'i.',
    docPortraitTitle: 'Suuraa Fuulaa Qulqulluu',
    docPortraitBody:
      'Suuraa fuulaa fuulduraan ifatti ka\'ame qofa fe\'i. Nagaheen, suuraan duwwaan ykn fakkiiwwan biroo hin fudhataman.',
    docEmergencyTitle: 'Nama & Lakk. Bilbila Yeroo Balaa',
    docEmergencyBody:
      'Maqaa maatii ykn waardiyyaa fi lakk. bilbila hojjetu sirriitti galchi.',
    docReceiptTitle: 'Nagahee Kaffaltii CBE & Koodii FT...',
    docReceiptBody:
      'Suuraa nagahee baankii qulqulluu (hammi kaffaltii fi koodiin FT... ifatti mul\'atu) fe\'i. Koodii FT... barreeffamaan galchuun mirkaneessa saffisiisa.',
    step3Heading: 'Tarkaanfii 3: Ergi, APP-... Olkaa\'i & Mirkanaa\'uu Eegi',
    step3Items: [
      'Unka xumuriitii "Submit" cuqaasi — koodii hordoffii APP-... qabachuun olkaa\'i.',
      'Koodii APP-... ykn ENR-... fayyadamuun fuula "Track Status" irratti haala hayyamaa hordofi.',
      'Bulchiinsi mana barumsaa erga mirkaneessee booda, ID ENR-... fi jecha icciitii keetiin gara poortaaliitti seeni.',
    ],
    doTitle: 'Waan Gochuu Qabdu',
    doItems: [
      'Barataa duraan barattu yoo taate yeroo hunda Promoted ykn Repeated filadhu.',
      'Lakk. Kutaa 8ffaa (0054391) zeeroo jalqabaa wajjin guutuu galchi.',
      'OEB STU ID qubee STU- malee lakkoofsa qofa galchi.',
      'Nagahee qulqulluu maqaa fi hammi kaffaltii mul\'atu fe\'i.',
    ],
    neverTitle: 'Waan Gonkumaa Gochuu Hin Qabne',
    neverItems: [
      'ID ENR-... utuu qabduu galmee "New" gonkumaa hin jalqabin.',
      'Nagahee baankii ykn suuraa duwwaa bakka suuraa barataatti hin fe\'in.',
      'Zeeroo jalqabaa lakk. Kutaa 8ffaa keessaa hin haqin.',
      'Nagahee nama biraa ykn duraan itti fayyadame irra deebiin hin fe\'in.',
    ],
    ctaBtn: 'Galmee Toora Interneetii Amma Jalqabi',
    aboutLink: 'Waa\'ee Mana Barumsaa Dubbisi',
    tgBannerText: `Telegram filattaa? ${OFFICIAL_TELEGRAM_BOT_HANDLE} irratti galmaa'i ykn APP-... hordofi`,
    tgBannerBtn: `${OFFICIAL_TELEGRAM_BOT_HANDLE} Bani`,
    footerLine: 'Barnoota • Hoggansa • Caalmaa',
  },
  am: {
    back: 'ወደ መግቢያ ይመለሱ',
    pageTitle: 'የመስመር ላይ ምዝገባ መመሪያ',
    pageSubtitle: 'ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት • ኮሬ ወረዳ',
    heroNotice:
      'ቀድሞ በቢፍቱ ባሪ የሚማሩ ተማሪ ከሆኑ "Promoted" ወይም "Repeated" ይምረጡ — በፍጹም "New" አይምረጡ።',
    step1Heading: 'ደረጃ 1፡ ትክክለኛውን የምዝገባ አይነት ይምረጡ',
    step1Intro: 'ከሶስቱ አማራጮች ከሁኔታዎ ጋር የሚስማማውን ብቻ ይምረጡ።',
    pathGrade9Title: 'አዲስ → 9ኛ ክፍል (Grade 9)',
    pathGrade9Body:
      'ባለ 7 አሃዝ የ8ኛ ክፍል የሚኒስትሪ ኮድ (ለምሳሌ 0054391፣ የፊት ዜሮዎችን ሳይሰርዙ) እና የ8ኛ ክፍል ሚኒስትሪ ካርድ ያዘጋጁ። OEB STU ID ካለዎት ማስገባት ይችላሉ (አማራጭ)።',
    pathTransferTitle: 'አዲስ → ዝውውር (Transferred)',
    pathTransferBody:
      'ቁጥር ብቻ የሆነ OEB STU ID (ፊደል ሳይጨምሩ፣ ለምሳሌ 104829537)፣ የቀድሞ ት/ቤት ስም እና የቀድሞ ትራንስክሪፕት ያዘጋጁ።',
    pathReturnTitle: 'የታለፈ / የሚደግም (Promoted / Repeated)',
    pathReturnBody:
      'የነባር ENR-... መለያዎን ያስገቡ። ከረሱት "Forgot your ENR ID?" የሚለውን በመጫን በሙሉ ስም፣ የትውልድ ቀን (ዓ.ም.) እና የአደጋ ጊዜ ስልክ ቁጥር ያግኙት።',
    step2Heading: 'ደረጃ 2፡ ፎቶ፣ አድራሻ እና ደረሰኝ ያዘጋጁ',
    step2Intro: 'ግልጽ እና ትክክለኛ ሰነዶችን ብቻ ይጫኑ።',
    docPortraitTitle: 'ግልጽ የፊት ፎቶ',
    docPortraitBody:
      'ከፊት ለፊት የተነሳ ግልጽ የተማሪ ፎቶ ብቻ ይጫኑ። ደረሰኞች፣ ባዶ ወይም የመልክዓ ምድር ምስሎች አይቀበሉም።',
    docEmergencyTitle: 'የአደጋ ጊዜ ተጠሪ ስምና ስልክ',
    docEmergencyBody:
      'የሚሰራ የቤተሰብ/አሳዳጊ ስምና ስልክ ቁጥር በትክክል ይሙሉ።',
    docReceiptTitle: 'የCBE ደረሰኝ እና FT... ኮድ',
    docReceiptBody:
      'የክፍያ መጠን እና FT... ኮድ በግልጽ የሚታይበት የባንክ ደረሰኝ ይጫኑ። ኮዱን መጻፍ ማረጋገጫውን ያፋጥናል።',
    step3Heading: 'ደረጃ 3፡ ይላኩ፣ APP-... ያስቀምጡ እና ማጽደቅን ይጠብቁ',
    step3Items: [
      'ቅጹን አጠናቀው "Submit" ይጫኑ — የተሰጠዎትን APP-... የክትትል ኮድ ያስቀምጡ።',
      'በ "Track Status" ላይ በ APP-... ወይም ENR-... ኮድ የማመልከቻዎን ሁኔታ ይከታተሉ።',
      'ትምህርት ቤቱ ካጸደቀው በኋላ በ ENR-... መለያ እና የይለፍ ቃልዎ ወደ ፖርታል ይግቡ።',
    ],
    doTitle: 'ማድረግ ያለብዎት',
    doItems: [
      'ነባር ተማሪ ከሆኑ ሁልጊዜ Promoted ወይም Repeated ይምረጡ።',
      'ባለ 7 አሃዝ የ8ኛ ክፍል ኮድ (0054391) ከፊት ዜሮዎች ጋር ይሙሉ።',
      'OEB STU ID ያለ STU- ቅጥያ ቁጥር ብቻ ያስገቡ።',
      'ግልጽ የባንክ ክፍያ ደረሰኝ ይጫኑ።',
    ],
    neverTitle: 'በፍጹም ማድረግ የሌለብዎት',
    neverItems: [
      'ENR-... መለያ እያለዎት እንደ "New" አይመዝገቡ።',
      'ደረሰኝ ወይም ባዶ ምስል በፎቶ ቦታ አይጫኑ።',
      'የ8ኛ ክፍል ኮድ የፊት ዜሮዎችን አይሰርዙ።',
      'ቀድሞ ጥቅም ላይ የዋለ ደረሰኝ ደግመው አይጫኑ።',
    ],
    ctaBtn: 'የመስመር ላይ ምዝገባ አሁን ይጀምሩ',
    aboutLink: 'ስለ ትምህርት ቤቱ ያንብቡ',
    tgBannerText: `ቴሌግራም ይመርጣሉ? በ ${OFFICIAL_TELEGRAM_BOT_HANDLE} ይመዝገቡ ወይም APP-... ይከታተሉ`,
    tgBannerBtn: `${OFFICIAL_TELEGRAM_BOT_HANDLE} ክፈት`,
    footerLine: 'ትምህርት • አመራር • ልህቀት',
  },
  en: {
    back: 'Back to Sign In',
    pageTitle: 'Online Self-Registration Guide',
    pageSubtitle: 'Biftu Bari Secondary School • Kore Woreda',
    heroNotice:
      'Already studying at Biftu Bari Secondary School? Always choose Promoted or Repeated and enter your ENR-... ID—never choose New.',
    step1Heading: 'Step 1: Choose the Right Registration Path',
    step1Intro: 'Select only the category that matches your enrollment history.',
    pathGrade9Title: 'New → Grade 9 Admission',
    pathGrade9Body:
      'Prepare your exact 7-digit Grade 8 Ministry admission code (e.g., 0054391, keeping leading zeros) and your Grade 8 Ministry Card. OEB STU ID is optional.',
    pathTransferTitle: 'New → Transferred Student',
    pathTransferBody:
      'Prepare your permanent numeric OEB Student ID (digits only, e.g., 104829537), previous school name, and previous school transcript.',
    pathReturnTitle: 'Promoted / Repeated (Returning)',
    pathReturnBody:
      'Enter your existing ENR-... ID. If you forgot it, tap "Forgot your ENR ID?" and verify using Full Name, Ethiopian Date of Birth, and Emergency Contact Number.',
    step2Heading: 'Step 2: Prepare Portrait, Contacts & Receipt',
    step2Intro: 'Clear files help the school approve your registration faster.',
    docPortraitTitle: 'Clear Front-Facing Portrait',
    docPortraitBody:
      'Upload a centered portrait of the student with balanced headroom. Receipts, blank screens, and landscapes are automatically rejected.',
    docEmergencyTitle: 'Emergency Contact Name & Number',
    docEmergencyBody:
      'Provide a reachable parent or guardian name and mobile number.',
    docReceiptTitle: 'CBE Payment Receipt & FT... Reference',
    docReceiptBody:
      'Upload a sharp screenshot showing the paid ETB amount and FT... code. Typing the FT... code speeds up verification.',
    step3Heading: 'Step 3: Submit, Save APP-... & Sign In After Approval',
    step3Items: [
      'Complete all required fields marked * and tap Submit—save your APP-... tracking code.',
      'Check approval progress anytime on the Track Status tab using APP-... or ENR-....',
      'Once approved by the school, sign in with your ENR-... ID and portal password.',
    ],
    doTitle: 'What You Must Do',
    doItems: [
      'Returning students must select Promoted or Repeated with their ENR-... ID.',
      'Keep leading zeros when typing your 7-digit Grade 8 admission code (0054391).',
      'Enter OEB Student ID as digits only without letters or STU- prefix.',
      'Upload a clear, unedited bank receipt matching the exact ETB fee.',
    ],
    neverTitle: 'What You Must Never Do',
    neverItems: [
      'Never submit a New application if you already have an ENR-... ID.',
      'Never upload a receipt or blank image in the student portrait box.',
      'Never drop leading zeros from your 7-digit Grade 8 code.',
      'Never reuse another student’s payment screenshot or FT... reference.',
    ],
    ctaBtn: 'Start Online Registration Now',
    aboutLink: 'Read About Biftu Bari School',
    tgBannerText: `Prefer Telegram? Register or track via ${OFFICIAL_TELEGRAM_BOT_HANDLE}`,
    tgBannerBtn: `Open ${OFFICIAL_TELEGRAM_BOT_HANDLE}`,
    footerLine: 'Learning • Leadership • Excellence',
  },
};

export const PublicGuidePage: React.FC = () => {
  const [langConfirmed, setLangConfirmed] = useState<boolean>(
    () => readExplicitUrlLang() !== null,
  );
  const [lang, setLang] = useState<GuideLang>(() => readExplicitUrlLang() ?? 'om');
  const selectLang = (next: GuideLang) => {
    setLang(next);
    replaceUrlLang(next);
    setLangConfirmed(true);
  };
  const t = GUIDE_COPY[lang];
  const {isTelegramMiniApp} = useTelegramWebApp();
  useTelegramBackButton(isTelegramMiniApp, () => {
    window.location.href = '/';
  });
  const ethiopicFont =
    lang === 'am' ? "'Noto Sans Ethiopic', system-ui, sans-serif" : undefined;

  const schoolLogo = useMemo(() => {
    try {
      const raw = localStorage.getItem('biftu_bari_mirror_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {settings?: {media?: {schoolLogo?: string}}};
        const logo = parsed?.settings?.media?.schoolLogo;
        if (logo && (logo.startsWith('data:image/') || logo.startsWith('https://'))) {
          return logo;
        }
      }
    } catch {
      // ignore storage errors
    }
    return SCHOOL_CREST_URL;
  }, []);

  if (!langConfirmed) {
    return (
      <PublicLanguageGate
        destination="guide"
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
      {/* Clean Navy & Gold Public Header */}
      <header
        className="w-full bg-[#0B2545] text-white px-4 pt-4 pb-6 shadow-md"
        style={{
          paddingTop: 'max(1rem, env(safe-area-inset-top))',
          borderBottom: '3px solid #D99B26',
        }}
      >
        <div className="max-w-4xl mx-auto space-y-4">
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

          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-full p-[2px] bg-[#D99B26] shrink-0">
              <img
                src={schoolLogo}
                alt="Biftu Bari Secondary School Crest"
                className="w-full h-full rounded-full object-cover bg-white"
              />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white [text-wrap:balance]">
                {t.pageTitle}
              </h1>
              <p className="text-xs text-[#F6C453] font-medium mt-0.5">{t.pageSubtitle}</p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6 space-y-8">
        {/* Returning Student Priority Notice */}
        <section
          className="rounded-2xl p-4 sm:p-5 border text-sm font-semibold text-[#0B2545] flex items-start gap-3"
          style={{
            backgroundColor: 'rgba(217, 155, 38, 0.14)',
            borderColor: 'rgba(217, 155, 38, 0.6)',
          }}
        >
          <UserCheck className="w-5 h-5 shrink-0 mt-0.5 text-[#0B2545]" aria-hidden="true" />
          <p className="leading-relaxed">{t.heroNotice}</p>
        </section>

        {/* Compact @BiftuBariSchoolBot Companion Link */}
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0 text-xs font-semibold text-[#0B2545]">
            <Send className="w-4 h-4 text-[#D99B26] shrink-0" aria-hidden="true" />
            <span className="leading-snug">{t.tgBannerText}</span>
          </div>
          <a
            href={OFFICIAL_TELEGRAM_BOT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-4 rounded-xl bg-[#0B2545] text-[#F6C453] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[#13345e] transition-colors shrink-0 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.tgBannerBtn}</span>
          </a>
        </section>

        {/* Visual Flow Diagram (Vector SVG — zero external assets) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm">
          <svg
            viewBox="0 0 760 118"
            className="w-full h-auto"
            role="img"
            aria-label="Three-step online registration flow"
          >
            <rect x="6" y="14" width="220" height="90" rx="14" fill="#0B2545" />
            <circle cx="38" cy="44" r="14" fill="#D99B26" />
            <text x="38" y="49" textAnchor="middle" fill="#0B2545" fontSize="13" fontWeight="800">
              1
            </text>
            <text x="64" y="48" fill="#FFFFFF" fontSize="13" fontWeight="700">
              Category &amp; ID
            </text>
            <text x="24" y="76" fill="#F6C453" fontSize="11" fontWeight="600">
              G9: 0054391 · Transfer: STU
            </text>
            <text x="24" y="92" fill="#CBD5E1" fontSize="10.5">
              Returning: ENR-...
            </text>

            <path
              d="M236 59 L262 59 M254 51 L263 59 L254 67"
              stroke="#D99B26"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />

            <rect x="270" y="14" width="220" height="90" rx="14" fill="#0B2545" />
            <circle cx="302" cy="44" r="14" fill="#D99B26" />
            <text x="302" y="49" textAnchor="middle" fill="#0B2545" fontSize="13" fontWeight="800">
              2
            </text>
            <text x="328" y="48" fill="#FFFFFF" fontSize="13" fontWeight="700">
              Portrait &amp; Receipt
            </text>
            <text x="288" y="76" fill="#F6C453" fontSize="11" fontWeight="600">
              Clear Selfie + Emergency #
            </text>
            <text x="288" y="92" fill="#CBD5E1" fontSize="10.5">
              CBE Receipt + FT... Ref
            </text>

            <path
              d="M500 59 L526 59 M518 51 L527 59 L518 67"
              stroke="#D99B26"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />

            <rect x="534" y="14" width="220" height="90" rx="14" fill="#0B2545" />
            <circle cx="566" cy="44" r="14" fill="#D99B26" />
            <text x="566" y="49" textAnchor="middle" fill="#0B2545" fontSize="13" fontWeight="800">
              3
            </text>
            <text x="592" y="48" fill="#FFFFFF" fontSize="13" fontWeight="700">
              Submit &amp; Track
            </text>
            <text x="552" y="76" fill="#F6C453" fontSize="11" fontWeight="600">
              Save APP-... Code
            </text>
            <text x="552" y="92" fill="#CBD5E1" fontSize="10.5">
              Sign in with ENR-... when approved
            </text>
          </svg>
        </section>

        {/* Step 1 */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#0B2545]">{t.step1Heading}</h2>
            <p className="text-sm text-slate-600 mt-0.5">{t.step1Intro}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm">
              <div className="text-xs font-bold text-[#0B2545] flex items-center gap-2">
                <IdCard className="w-4 h-4 text-[#D99B26] shrink-0" />
                <span>{t.pathGrade9Title}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">{t.pathGrade9Body}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm">
              <div className="text-xs font-bold text-[#0B2545] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#D99B26] shrink-0" />
                <span>{t.pathTransferTitle}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">{t.pathTransferBody}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm">
              <div className="text-xs font-bold text-[#0B2545] flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#D99B26] shrink-0" />
                <span>{t.pathReturnTitle}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">{t.pathReturnBody}</p>
            </article>
          </div>
        </section>

        {/* Step 2 */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-extrabold text-[#0B2545]">{t.step2Heading}</h2>
            <p className="text-sm text-slate-600 mt-0.5">{t.step2Intro}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm">
              <div className="text-xs font-bold text-[#0B2545]">{t.docPortraitTitle}</div>
              <p className="text-xs leading-relaxed text-slate-600">{t.docPortraitBody}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm">
              <div className="text-xs font-bold text-[#0B2545]">{t.docEmergencyTitle}</div>
              <p className="text-xs leading-relaxed text-slate-600">{t.docEmergencyBody}</p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm">
              <div className="text-xs font-bold text-[#0B2545] flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-[#D99B26] shrink-0" />
                <span>{t.docReceiptTitle}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">{t.docReceiptBody}</p>
            </article>
          </div>
        </section>

        {/* Step 3 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-sm">
          <h2 className="text-lg font-extrabold text-[#0B2545]">{t.step3Heading}</h2>
          <ol className="space-y-2.5 text-sm text-slate-700">
            {t.step3Items.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#0B2545] text-[#F6C453] text-xs font-extrabold inline-flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                  {idx + 1}
                </span>
                <span className="leading-relaxed">{item}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* Do vs Never Do Cards */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>{t.doTitle}</span>
            </h3>
            <ul className="space-y-2 text-xs text-emerald-950 leading-relaxed">
              {t.doItems.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-bold text-emerald-700 mt-0.5">✓</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-red-200 bg-red-50/70 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-red-900 flex items-center gap-2">
              <XCircle className="w-5 h-5 text-red-600 shrink-0" />
              <span>{t.neverTitle}</span>
            </h3>
            <ul className="space-y-2 text-xs text-red-950 leading-relaxed">
              {t.neverItems.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-bold text-red-700 mt-0.5">✕</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Bottom Primary CTA */}
        <section className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 pb-4">
          <a
            href="/?enroll=1"
            className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-[#0B2545] text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-[#13345e] transition-colors shadow-sm"
          >
            <span>{t.ctaBtn}</span>
            <ArrowRight className="w-4 h-4 text-[#F6C453]" />
          </a>
          <a
            href="/?about=1"
            className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-300 bg-white text-[#0B2545] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 transition-colors"
          >
            <span>{t.aboutLink}</span>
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

export default PublicGuidePage;
