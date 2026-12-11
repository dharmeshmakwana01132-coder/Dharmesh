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
    kicker: string;
    rule: string;
    indexNum: string;
    footer: string;
  }
> = {
  indigo: {
    surface: 'bg-blue-50/60',
    kicker: 'text-blue-800',
    rule: 'bg-blue-200',
    indexNum: 'text-blue-700',
    footer: 'text-blue-800',
  },
  emerald: {
    surface: 'bg-emerald-50/60',
    kicker: 'text-emerald-800',
    rule: 'bg-emerald-200',
    indexNum: 'text-emerald-700',
    footer: 'text-emerald-800',
  },
  sky: {
    surface: 'bg-sky-50/65',
    kicker: 'text-sky-800',
    rule: 'bg-sky-200',
    indexNum: 'text-sky-700',
    footer: 'text-sky-800',
  },
  violet: {
    surface: 'bg-stone-100',
    kicker: 'text-stone-700',
    rule: 'bg-stone-300',
    indexNum: 'text-stone-600',
    footer: 'text-stone-700',
  },
  slate: {
    surface: 'bg-slate-100',
    kicker: 'text-slate-700',
    rule: 'bg-slate-300',
    indexNum: 'text-slate-600',
    footer: 'text-slate-700',
  },
  amber: {
    surface: 'bg-amber-50/70',
    kicker: 'text-amber-800',
    rule: 'bg-amber-200',
    indexNum: 'text-amber-700',
    footer: 'text-amber-800',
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
      className={`relative flex flex-col justify-between overflow-hidden p-5 sm:p-6 ${
        isHero ? 'bg-slate-900 text-white' : palette.surface
      } ${className}`}
    >
      <div className="relative z-10 flex items-center gap-3">
        <span
          className={`font-mono text-[10px] sm:text-[11px] font-semibold tracking-[0.16em] uppercase ${
            isHero ? 'text-slate-300' : palette.kicker
          }`}
        >
          {copy.kicker}
        </span>
        <span
          aria-hidden="true"
          className={`h-px flex-1 ${isHero ? 'bg-slate-700' : palette.rule}`}
        />
      </div>

      <div className={`relative z-10 ${isHero ? 'my-6 sm:my-8' : 'my-3.5 sm:my-4'}`}>
        <p
          className={`font-display font-bold tracking-tight [text-wrap:balance] ${
            isHero
              ? 'text-white'
              : isUnderMaintenance
                ? 'text-slate-600'
                : 'text-slate-900'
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
          className={`mt-3.5 border-t pt-3 space-y-1.5 ${
            isHero
              ? 'border-slate-800 text-xs sm:text-sm text-slate-300'
              : `border-slate-200/90 text-[11px] sm:text-xs ${
                  isUnderMaintenance ? 'text-slate-500' : 'text-slate-700'
                }`
          }`}
        >
          {copy.specimenLines.map((line, idx) => (
            <li key={line} className="flex items-baseline gap-2.5 leading-snug">
              <span
                className={`font-mono text-[10px] shrink-0 tabular-nums font-medium ${
                  isHero ? 'text-slate-400' : palette.indexNum
                }`}
              >
                0{idx + 1}
              </span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>

      <div
        className={`relative z-10 flex items-center justify-between gap-2 border-t pt-2.5 font-mono text-[10px] tracking-[0.1em] uppercase ${
          isHero ? 'border-slate-800' : 'border-slate-200/90'
        }`}
      >
        <span className={`truncate font-medium ${isHero ? 'text-slate-300' : palette.footer}`}>
          {copy.footerSpec}
        </span>
        <span
          className={`shrink-0 tabular-nums whitespace-nowrap ${
            isHero ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          A4 · PDF
        </span>
      </div>
    </div>
  );
}
