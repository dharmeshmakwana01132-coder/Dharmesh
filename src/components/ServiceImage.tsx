import {
  getCreativeProductCopy,
  type CreativeAccent,
} from '../shared/creativeProductCopy';

interface ServiceImageProps {
  src?: string;
  alt?: string;
  title: string;
  slug?: string;
  categoryName?: string;
  subtitle?: string;
  turnaroundDays?: number;
  priceInr?: number;
  isUnderMaintenance?: boolean;
  variant?: 'hero' | 'card' | 'detail';
  className?: string;
}

const ACCENT_STYLES: Record<
  CreativeAccent,
  {
    surface: string;
    glow: string;
    kicker: string;
    rule: string;
    indexNum: string;
    footer: string;
  }
> = {
  indigo: {
    surface: 'bg-gradient-to-br from-[#0B1126] via-[#111838] to-[#1A153A]',
    glow: 'bg-[radial-gradient(circle_at_85%_15%,rgba(99,102,241,0.22),transparent_55%)]',
    kicker: 'text-indigo-300',
    rule: 'bg-indigo-400/25',
    indexNum: 'text-indigo-300/90',
    footer: 'text-indigo-200/90',
  },
  emerald: {
    surface: 'bg-gradient-to-br from-[#07161B] via-[#0B1E24] to-[#0E182B]',
    glow: 'bg-[radial-gradient(circle_at_85%_15%,rgba(16,185,129,0.2),transparent_55%)]',
    kicker: 'text-emerald-300',
    rule: 'bg-emerald-400/25',
    indexNum: 'text-emerald-300/90',
    footer: 'text-emerald-200/90',
  },
  sky: {
    surface: 'bg-gradient-to-br from-[#091326] via-[#0E1C36] to-[#111A32]',
    glow: 'bg-[radial-gradient(circle_at_85%_15%,rgba(56,189,248,0.18),transparent_55%)]',
    kicker: 'text-sky-300',
    rule: 'bg-sky-400/25',
    indexNum: 'text-sky-300/90',
    footer: 'text-sky-200/90',
  },
  violet: {
    surface: 'bg-gradient-to-br from-[#111028] via-[#191538] to-[#1E1433]',
    glow: 'bg-[radial-gradient(circle_at_85%_15%,rgba(167,139,250,0.2),transparent_55%)]',
    kicker: 'text-violet-300',
    rule: 'bg-violet-400/25',
    indexNum: 'text-violet-300/90',
    footer: 'text-violet-200/90',
  },
  slate: {
    surface: 'bg-gradient-to-br from-[#0C1222] via-[#131B2E] to-[#171E33]',
    glow: 'bg-[radial-gradient(circle_at_85%_15%,rgba(148,163,184,0.16),transparent_55%)]',
    kicker: 'text-slate-300',
    rule: 'bg-slate-400/25',
    indexNum: 'text-slate-300/90',
    footer: 'text-slate-200/90',
  },
  amber: {
    surface: 'bg-gradient-to-br from-[#121119] via-[#181722] to-[#1E1A22]',
    glow: 'bg-[radial-gradient(circle_at_85%_15%,rgba(245,158,11,0.14),transparent_55%)]',
    kicker: 'text-amber-300/90',
    rule: 'bg-amber-400/20',
    indexNum: 'text-amber-300/80',
    footer: 'text-amber-200/85',
  },
};

export function ServiceImage({
  alt,
  title,
  slug,
  categoryName,
  subtitle,
  turnaroundDays,
  priceInr,
  isUnderMaintenance = false,
  variant = 'card',
  className = '',
}: ServiceImageProps) {
  const copy = getCreativeProductCopy({
    slug,
    title,
    categoryName,
    subtitle,
    turnaroundDays,
    priceInr,
    isUnderMaintenance,
    variant,
  });

  const palette = ACCENT_STYLES[copy.accent];
  const isHero = variant === 'hero';
  const isDetail = variant === 'detail';

  return (
    <div
      role="region"
      aria-label={alt || title}
      className={`relative flex flex-col justify-between overflow-hidden p-5 sm:p-6 ${palette.surface} ${className}`}
    >
      <div aria-hidden="true" className={`pointer-events-none absolute inset-0 ${palette.glow}`} />

      <div className="relative z-10 flex items-center gap-3">
        <span
          className={`font-mono text-[10px] sm:text-[11px] font-medium tracking-[0.16em] uppercase ${palette.kicker}`}
        >
          {copy.kicker}
        </span>
        <span aria-hidden="true" className={`h-px flex-1 ${palette.rule}`} />
      </div>

      <div className={`relative z-10 ${isHero ? 'my-6 sm:my-8' : 'my-3.5 sm:my-4'}`}>
        <p
          className={`font-display font-bold tracking-tight [text-wrap:balance] ${
            isUnderMaintenance ? 'text-slate-200' : 'text-white'
          } ${
            isHero
              ? 'text-2xl leading-[1.15] sm:text-[1.9rem] lg:text-[2.05rem]'
              : isDetail
                ? 'text-xl leading-[1.2] sm:text-2xl'
                : 'text-[1.15rem] leading-[1.2] sm:text-[1.3rem]'
          }`}
        >
          {copy.headline}
        </p>

        <ul
          className={`mt-3.5 border-t border-white/10 pt-3 space-y-1.5 ${
            isHero ? 'text-xs sm:text-sm' : 'text-[11px] sm:text-xs'
          } ${isUnderMaintenance ? 'text-slate-400' : 'text-slate-300'}`}
        >
          {copy.specimenLines.map((line, idx) => (
            <li key={line} className="flex items-baseline gap-2.5 leading-snug">
              <span className={`font-mono text-[10px] shrink-0 tabular-nums ${palette.indexNum}`}>
                0{idx + 1}
              </span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="relative z-10 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5 font-mono text-[10px] tracking-[0.1em] uppercase">
        <span className={`truncate ${palette.footer}`}>{copy.footerSpec}</span>
        <span className="shrink-0 text-slate-400 tabular-nums whitespace-nowrap">A4 · PDF</span>
      </div>
    </div>
  );
}
