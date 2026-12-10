import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCreativeProductCopy,
  HERO_STUDIO_CREATIVE_COPY,
} from './creativeProductCopy.ts';

test('returns tailored creative typographic copy for built-in product slugs', () => {
  const reportCopy = getCreativeProductCopy({
    slug: 'academic-project-report',
    title: 'Academic Project Report',
  });
  assert.equal(reportCopy.kicker, 'EDITION 01 · CAPSTONE FOLIO');
  assert.equal(reportCopy.accent, 'indigo');
  assert.equal(reportCopy.specimenLines.length, 3);

  const editCopy = getCreativeProductCopy({
    slug: 'edit-academic-document',
    title: 'Edit Document (Academic Report)',
  });
  assert.equal(editCopy.accent, 'emerald');
  assert.ok(editCopy.footerSpec.includes('FREE'));
});

test('marks maintenance services with amber muted theme and maintenance footer spec', () => {
  const paused = getCreativeProductCopy({
    slug: 'research-paper-formatting',
    title: 'Research Paper Formatting',
    isUnderMaintenance: true,
  });
  assert.equal(paused.accent, 'amber');
  assert.ok(paused.footerSpec.includes('MAINTENANCE'));
});

test('generates structured creative copy for custom admin-created services', () => {
  const custom = getCreativeProductCopy({
    slug: 'investor-pitch-dossier-9012',
    title: 'Investor Pitch Dossier',
    categoryName: 'Custom PDF Documents',
    subtitle: 'Narrative-driven 18-slide PDF deck for seed rounds',
    turnaroundDays: 5,
    priceInr: 1499,
  });
  assert.equal(custom.kicker, 'CUSTOM PDF DOCUMENTS · BESPOKE EDITION');
  assert.equal(custom.headline, 'Investor Pitch Dossier');
  assert.equal(custom.specimenLines[1], '5-Day Manual Turnaround');
  assert.equal(custom.accent, 'indigo');
});

test('returns dedicated studio copy when variant is hero', () => {
  const hero = getCreativeProductCopy({
    title: 'Project Market Studio',
    variant: 'hero',
  });
  assert.deepEqual(hero, HERO_STUDIO_CREATIVE_COPY);
});
