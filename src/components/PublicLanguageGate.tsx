import React from 'react';
import {ArrowLeft, ChevronRight, Globe} from 'lucide-react';
import {SCHOOL_CREST_URL} from '../data/defaults';

export type PublicPortalLang = 'om' | 'am' | 'en';
export type PublicGateDestination = 'enroll' | 'guide' | 'about';

const DESTINATION_LABELS: Record<PublicGateDestination, string> = {
  enroll: 'Online Student Registration',
  guide: 'Online Registration Guide',
  about: 'About Our School',
};

const LANGUAGE_OPTIONS: ReadonlyArray<{
  code: PublicPortalLang;
  title: string;
  subtitle: string;
  ethiopic?: boolean;
}> = [
  {
    code: 'om',
    title: 'Afaan Oromo',
    subtitle: 'Itti fufu Afaan Oromootiin',
  },
  {
    code: 'am',
    title: 'አማርኛ (Amharic)',
    subtitle: 'በአማርኛ ይቀጥሉ',
    ethiopic: true,
  },
  {
    code: 'en',
    title: 'English',
    subtitle: 'Continue in English',
  },
];

export function readExplicitUrlLang(): PublicPortalLang | null {
  try {
    const raw = new URLSearchParams(window.location.search)
      .get('lang')
      ?.trim()
      .toUpperCase();
    if (raw === 'OM') return 'om';
    if (raw === 'AM') return 'am';
    if (raw === 'EN') return 'en';
    return null;
  } catch {
    return null;
  }
}

export function replaceUrlLang(lang: PublicPortalLang): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', lang.toUpperCase());
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // ignore history errors in restricted frames
  }
}

interface PublicLanguageGateProps {
  destination: PublicGateDestination;
  schoolLogo?: string;
  onSelect: (lang: PublicPortalLang) => void;
}

export const PublicLanguageGate: React.FC<PublicLanguageGateProps> = ({
  destination,
  schoolLogo,
  onSelect,
}) => {
  const effectiveLogo = schoolLogo || SCHOOL_CREST_URL;

  return (
    <main
      className="min-h-[100dvh] w-full bg-[#0B2545] text-white flex flex-col items-center justify-center px-4 py-8 relative overflow-hidden"
      style={{
        paddingTop: 'max(2rem, env(safe-area-inset-top))',
        paddingBottom: 'max(2rem, env(safe-area-inset-bottom))',
      }}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 15%, rgba(217, 155, 38, 0.22) 0%, rgba(11, 37, 69, 0) 58%)',
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-md space-y-5">
        <div
          className="rounded-3xl border border-[#D99B26]/55 bg-[#0F2E56]/95 shadow-2xl px-5 py-7 sm:px-7 sm:py-8 space-y-6"
          style={{boxShadow: '0 24px 60px -20px rgba(0, 0, 0, 0.55)'}}
        >
          {/* Crest & Institutional Identity */}
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-16 h-16 rounded-full p-[3px] bg-gradient-to-br from-[#F6D383] via-[#D99B26] to-[#B87D14] shadow-lg">
              <img
                src={effectiveLogo}
                alt="Biftu Bari Secondary School Crest"
                className="w-full h-full rounded-full object-cover bg-white"
              />
            </div>

            <div className="space-y-1">
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                Biftu Bari Secondary School
              </h1>
              <p className="text-[11px] font-medium text-[#F6D383]/90">
                M.B. Sad. 2ffaa Biiftuu Barii • Kore Woreda
              </p>
            </div>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#D99B26]/45 bg-[#D99B26]/15 text-[#F6D383] text-[11px] font-semibold">
              <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{DESTINATION_LABELS[destination]}</span>
            </div>
          </div>

          {/* Trilingual Heading */}
          <div className="text-center space-y-1 border-t border-white/10 pt-5">
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              Choose Your Language
            </h2>
            <p className="text-xs text-slate-300">
              Afaan keessan filadhaa •{' '}
              <span style={{fontFamily: "'Noto Sans Ethiopic', system-ui, sans-serif"}}>
                ቋንቋ ይምረጡ
              </span>
            </p>
          </div>

          {/* Three Large Full-Width Tactile Option Buttons */}
          <div className="space-y-2.5">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => onSelect(opt.code)}
                className="w-full min-h-[58px] px-4 py-3 rounded-2xl border border-[#D99B26]/55 bg-white/95 hover:bg-[#F6D383] active:bg-[#D99B26] text-[#0B2545] transition-colors flex items-center justify-between gap-3 text-left shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F6D383]"
                style={
                  opt.ethiopic
                    ? {fontFamily: "'Noto Sans Ethiopic', system-ui, sans-serif"}
                    : undefined
                }
              >
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold leading-tight text-[#0B2545]">
                    {opt.title}
                  </span>
                  <span className="block text-[11px] font-medium text-slate-700 leading-snug mt-0.5">
                    {opt.subtitle}
                  </span>
                </span>
                <ChevronRight
                  className="w-5 h-5 shrink-0 text-[#0B2545]"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>

          {/* Back Link */}
          <div className="pt-1 flex justify-center">
            <a
              href="/"
              className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white/85 hover:text-[#F6D383] transition-colors"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Back to Sign In</span>
            </a>
          </div>
        </div>

        <p className="text-center text-[11px] font-medium text-[#F6D383]/80">
          Learning • Leadership • Excellence
        </p>
      </div>
    </main>
  );
};
