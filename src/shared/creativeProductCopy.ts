export type CreativeAccent = 'indigo' | 'emerald' | 'sky' | 'violet' | 'slate' | 'amber';

export interface CreativeProductCopy {
  kicker: string;
  headline: string;
  specimenLines: [string, string, string];
  footerSpec: string;
  accent: CreativeAccent;
}

export interface CreativeCopyInput {
  slug?: string;
  title: string;
  categoryName?: string;
  subtitle?: string;
  turnaroundDays?: number;
  priceInr?: number;
  isUnderMaintenance?: boolean;
  variant?: 'hero' | 'card' | 'detail';
}

const SLUG_COPY_MAP: Record<string, CreativeProductCopy> = {
  'academic-project-report': {
    kicker: 'EDITION 01 · CAPSTONE FOLIO',
    headline: 'Code, circuits & findings — bound into thesis clarity.',
    specimenLines: [
      'Abstract, Literature Survey & Methodology',
      'Custom UML & System Architecture Schematics',
      '40–60 Pages · A4 University-Ready Vector PDF',
    ],
    footerSpec: 'ORIGINAL PROSE · OWNER APPROVED',
    accent: 'indigo',
  },
  'edit-academic-document': {
    kicker: 'EDITION 02 · REVISION PASS',
    headline: 'Refine every chapter without spending a rupee.',
    specimenLines: [
      'Targeted Updates to Delivered Reports',
      'Diagram Corrections & Citation Alignment',
      'Verified Owner Sign-Off Before Release',
    ],
    footerSpec: 'FREE SERVICE (₹0) · RECEIVED ORDERS',
    accent: 'emerald',
  },
  'research-paper-formatting': {
    kicker: 'EDITION 03 · MANUSCRIPT',
    headline: 'Publication geometry calibrated for peer review.',
    specimenLines: [
      'Double-Column IEEE, Springer & Elsevier Grids',
      'Equation Typesetting & Vector Data Tables',
      'Normalized BibTeX & DOI References',
    ],
    footerSpec: 'CAMERA-READY · JOURNAL COMPLIANT',
    accent: 'sky',
  },
  'professional-resume': {
    kicker: 'EDITION 04 · EXECUTIVE CV',
    headline: 'Career impact distilled into crisp, readable ink.',
    specimenLines: [
      'ATS-Parseable Selectable Vector Typography',
      'Quantified Achievement Hierarchy',
      '1–2 Pages · Zero Graphic Clutter',
    ],
    footerSpec: 'EXECUTIVE LAYOUT · HIRING READY',
    accent: 'slate',
  },
  'portfolio-pdf': {
    kicker: 'EDITION 05 · MONOGRAPH',
    headline: 'Every project framed like an architectural dossier.',
    specimenLines: [
      'Curated Case-Study Spreads & Grids',
      'Clickable External Index & Bookmarks',
      '12–24 Pages · Screen & Print Exports',
    ],
    footerSpec: 'INTERACTIVE PDF · CURATED SPREADS',
    accent: 'violet',
  },
  'custom-pdf-document': {
    kicker: 'EDITION 06 · BESPOKE SPEC',
    headline: 'Whitepapers, manuals & briefs typeset by hand.',
    specimenLines: [
      'Custom Grid Calibrated to Brand Palette',
      'Structured Data Tables & Callout Blocks',
      'Interactive Table of Contents & Bookmarks',
    ],
    footerSpec: 'BESPOKE TYPESETTING · CUSTOM SCOPE',
    accent: 'indigo',
  },
};

export const HERO_STUDIO_CREATIVE_COPY: CreativeProductCopy = {
  kicker: 'PROJECT MARKET · TYPESETTING STUDIO',
  headline: 'Every page drafted, typeset & signed off by hand.',
  specimenLines: [
    '01. Structured Brief & Reference Intake',
    '02. Manual Authoring, Schematics & Layout',
    '03. Owner Inspection & Device-Ready PDF',
  ],
  footerSpec: 'ACADEMIC REPORTS ₹999 · EDITS FREE (₹0)',
  accent: 'indigo',
};

export function getCreativeProductCopy(input: CreativeCopyInput): CreativeProductCopy {
  if (input.variant === 'hero') {
    return HERO_STUDIO_CREATIVE_COPY;
  }

  const normalizedSlug = (input.slug || '').trim().toLowerCase();
  const base = SLUG_COPY_MAP[normalizedSlug];
  if (base) {
    if (input.isUnderMaintenance) {
      return {
        ...base,
        accent: 'amber',
        footerSpec: 'PAUSED · UNDER MAINTENANCE',
      };
    }
    return base;
  }

  const categoryLabel = (input.categoryName || 'CUSTOM PDF STUDIO').trim().toUpperCase();
  const days = typeof input.turnaroundDays === 'number' && input.turnaroundDays > 0
    ? `${input.turnaroundDays}-Day Manual Turnaround`
    : 'Manual Specialist Fulfilment';

  return {
    kicker: `${categoryLabel} · BESPOKE EDITION`,
    headline: input.title.trim() || 'Custom Document Edition',
    specimenLines: [
      input.subtitle?.trim() || 'Manually authored and structured to your brief',
      days,
      'Owner Quality Gate Before Final Delivery',
    ],
    footerSpec: input.isUnderMaintenance
      ? 'PAUSED · UNDER MAINTENANCE'
      : input.priceInr === 0
        ? 'FREE EDITION (₹0) · VERIFIED DELIVERY'
        : 'VECTOR PDF · MANUAL APPROVAL',
    accent: input.isUnderMaintenance ? 'amber' : input.priceInr === 0 ? 'emerald' : 'indigo',
  };
}
