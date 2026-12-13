import { describe, it, expect, vi } from 'vitest';
import { lootSectionHtml } from '../scripts/encounter-loot.mjs';
import { readFileSync } from 'node:fs';
import { savePreset, readLibrary } from '../scripts/force-presets.mjs';
import { ENVIRONMENTS } from '../scripts/environments.mjs';
import {
  defaultForce,
  equalShares,
  normalizeForce,
  forceSectionHtml,
  forceSummaryText,
  toggleCollapsed,
  allCollapsed,
  setAllCollapsed,
  readForcesFromForm,
  environmentCheckboxesHtml,
  readEnvironmentChecks,
  normalizeSceneOptions,
  validateSceneChoice,
  encounterDialogWindow,
  ENCOUNTER_DIALOG_WIDTH,
  fitDialogToViewport,
  forceTierSelectHtml,
  applyBudgetMode,
  readBudgetMode,
  budgetTableHtml,
  canGenerate,
  encounterResult,
  defaultEncounterResult,
  presetsRowHtml,
  presetControlState,
  createPresetActions,
  prefillInitialState,
  prefillFirstForce,
  prefillReasonsHtml,
} from '../scripts/encounter-forces-dialog.mjs';

describe('defaultForce', () => {
  it('builds force 1 with the documented defaults', () => {
    expect(defaultForce(0)).toEqual({
      id: 'f1', name: '', hostility: 'players', share: 100,
      filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: '', environments: [] },
      placement: { mode: 'nearParty' },
      pinned: [],
      tier: 'moderate',
      retaliation: 'force',
    });
  });
  it('uses index+1 for the id and applies overrides', () => {
    const f = defaultForce(2, { name: 'Orcs', share: 40 });
    expect(f.id).toBe('f3');
    expect(f.name).toBe('Orcs');
    expect(f.share).toBe(40);
  });
});

describe('force.pinned (#1222)', () => {
  const troll = { pack: 'p', id: 't', name: 'Troll', level: 5, count: 2 };
  it('defaultForce has pinned: []', () => {
    expect(defaultForce(0).pinned).toEqual([]);
  });
  it('normalizeForce round-trips pins and sanitizes bad ones', () => {
    expect(normalizeForce({ pinned: [troll] }, 0).pinned).toEqual([troll]);
    expect(normalizeForce({ pinned: [{ pack: '', id: 'x', level: 1 }, troll] }, 0).pinned).toEqual([troll]);
    expect(normalizeForce({}, 0).pinned).toEqual([]);
    expect(normalizeForce({ pinned: 'nope' }, 0).pinned).toEqual([]);
  });
});

describe('equalShares', () => {
  it('sums to 100 with the remainder on the first force', () => {
    expect(equalShares(1)).toEqual([100]);
    expect(equalShares(2)).toEqual([50, 50]);
    expect(equalShares(3)).toEqual([34, 33, 33]);
    for (const n of [1, 2, 3, 4, 5, 7]) expect(equalShares(n).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe('normalizeForce', () => {
  it('coerces form strings', () => {
    const f = normalizeForce({
      name: ' Orcs ', hostility: 'all', share: '40',
      filters: { traits: ['orc'], levelOffsetMin: '-1', levelOffsetMax: '', rarity: 'rare' },
      placement: { mode: 'region:abc' },
    }, 1);
    expect(f.id).toBe('f2');
    expect(f.share).toBe(40);
    expect(f.filters.levelOffsetMin).toBe(-1);
    expect(f.filters.levelOffsetMax).toBeNull();
    expect(f.filters).not.toHaveProperty('family');
    expect(f.filters.rarity).toBe('rare');
    expect(f.filters.excludeTraits).toEqual([]);
    expect(f.placement.mode).toBe('region:abc');
  });
  it('falls back for unknown hostility/rarity', () => {
    const f = normalizeForce({ hostility: 'bogus', filters: { rarity: 'mythic' } }, 0);
    expect(f.hostility).toBe('players');
    expect(f.filters.rarity).toBe('');
  });
});

describe('force environments (#1296)', () => {
  it('defaults to same-as-encounter and normalizes unknown values', () => {
    expect(defaultForce(0).filters.environments).toEqual([]);
    expect(normalizeForce({ filters: { environments: ['swamp', 'x'] } }).filters.environments).toEqual(['swamp']);
    expect(normalizeForce({ filters: { environments: ['moonbase'] } }).filters.environments).toEqual([]);
    expect(normalizeForce({}).filters.environments).toEqual([]);
    expect(normalizeForce({}).filters).not.toHaveProperty('environment');
  });
  it('renders a checkbox group with the selected boxes checked', () => {
    const html = forceSectionHtml(
      defaultForce(0, { filters: { ...defaultForce(0).filters, environments: ['swamp', 'cave'] } }),
      0,
      { environmentLabel: 'Env', environmentOptions: { swamp: 'Swamp' } },
    );
    expect(html).toContain('name="force-f1-environments"');
    expect(html).not.toContain('name="force-f1-environment"');
    expect(html).toMatch(/<input type="checkbox" name="force-f1-environments" value="swamp" checked/);
    expect(html).toMatch(/<input type="checkbox" name="force-f1-environments" value="cave" checked/);
    expect(html).not.toMatch(/value="desert" checked/);
  });
  it('environmentCheckboxesHtml marks disabled environments', () => {
    const html = environmentCheckboxesHtml({ name: 'n', selected: [], labels: {}, disabled: new Set(['swamp']) });
    expect(html).toMatch(/value="swamp"[^>]*disabled/);
    expect(html).not.toMatch(/value="cave"[^>]*disabled/);
  });
  it('readEnvironmentChecks returns the checked values', () => {
    const root = { querySelectorAll: () => [{ value: 'swamp' }, { value: 'bogus' }, { value: 'cave' }] };
    expect(readEnvironmentChecks(root, 'n')).toEqual(['swamp', 'cave']);
  });
  it('reads it from the form', () => {
    const vals = { 'force-f1-share': '100' };
    const root = {
      querySelectorAll: (sel) => (sel.startsWith('fieldset') ? [{ dataset: { force: 'f1' } }] : [{ value: 'cave' }]),
      querySelector: (sel) => {
        const n = sel.match(/name="([^"]+)"/)?.[1];
        if (sel.startsWith('input[type="hidden"]')) return { value: '' };
        return n in vals ? { value: vals[n] } : null;
      },
    };
    expect(readForcesFromForm(root)[0].filters.environments).toEqual(['cave']);
  });
});

describe('normalizeSceneOptions (#1296)', () => {
  it('coerces start and mapId', () => {
    expect(normalizeSceneOptions({ start: 'bogus' }).start).toBe('manual');
    expect(normalizeSceneOptions({ enabled: true, mapId: 'm1', start: 'auto' })).toEqual({ enabled: true, mapId: 'm1', start: 'auto' });
    expect(normalizeSceneOptions({})).toEqual({ enabled: false, mapId: null, start: 'manual' });
    expect(normalizeSceneOptions(undefined)).toEqual({ enabled: false, mapId: null, start: 'manual' });
  });
});

describe('forceSectionHtml', () => {
  const html = forceSectionHtml(
    defaultForce(0, { hostility: 'all', filters: { ...defaultForce(0).filters, rarity: 'uncommon' } }),
    0,
    { traitsLabel: 'Favor', excludeTraitsLabel: 'Exclude', chooseLabel: 'Choose' },
  );
  it('has the fieldset and named inputs', () => {
    expect(html).toContain('<fieldset data-force="f1"');
    for (const n of ['name', 'hostility', 'share', 'levelMin', 'levelMax', 'rarity', 'placement'])
      expect(html).toContain(`name="force-f1-${n}"`);
    expect(html).toContain('name="traits-f1"');
    expect(html).toContain('name="excludeTraits-f1"');
    expect(html).not.toContain('family');
  });
  it('marks selected hostility and rarity', () => {
    expect(html).toMatch(/<option value="all" selected>/);
    expect(html).toMatch(/<option value="uncommon" selected>/);
  });
});

describe('allied force control (#1443)', () => {
  it('renders an Allied with the party checkbox, checked when the force is allied', () => {
    const off = forceSectionHtml(defaultForce(0), 0, { alliedLabel: 'Allied with the party' });
    expect(off).toMatch(/<input[^>]*type="checkbox"[^>]*name="force-f1-allied"(?![^>]*checked)[^>]*>/);
    expect(off).toContain('Allied with the party');
    const on = forceSectionHtml(defaultForce(0, { allied: true }), 0, {});
    expect(on).toMatch(/name="force-f1-allied"[^>]*checked/);
  });
  it('normalizeForce keeps allied only when true', () => {
    expect(normalizeForce({ allied: true }, 0).allied).toBe(true);
    expect(normalizeForce({ allied: 'yes' }, 0)).not.toHaveProperty('allied');
    expect(normalizeForce({}, 0)).not.toHaveProperty('allied');
  });
  it('readForcesFromForm reads the checkbox', () => {
    const root = {
      querySelectorAll: () => [{ dataset: { force: 'f1' } }, { dataset: { force: 'f2' } }],
      querySelector: (sel) => {
        if (sel.includes('force-f2-allied')) return { checked: true };
        if (sel.includes('force-f1-allied')) return { checked: false };
        return { value: '' };
      },
    };
    const [a, b] = readForcesFromForm(root);
    expect(a).not.toHaveProperty('allied');
    expect(b.allied).toBe(true);
  });
});

describe('readForcesFromForm', () => {
  it('reads every fieldset', () => {
    const vals = {
      'force-f1-name': 'A', 'force-f1-hostility': 'players', 'force-f1-share': '60',
      'force-f1-levelMin': '', 'force-f1-levelMax': '1',
      'force-f1-rarity': '', 'force-f1-placement': 'nearParty',
      'force-f2-name': 'B', 'force-f2-hostility': 'all', 'force-f2-share': '40',
      'force-f2-levelMin': '-2', 'force-f2-levelMax': '',
      'force-f2-rarity': 'rare', 'force-f2-placement': 'region:r1',
      'traits-f1': 'undead,fiend',
    };
    const root = {
      querySelectorAll: () => [{ dataset: { force: 'f1' } }, { dataset: { force: 'f2' } }],
      querySelector: (sel) => {
        const m = sel.match(/name="([^"]+)"/);
        const n = m?.[1];
        if (sel.startsWith('input[type="hidden"]')) return { value: vals[n] ?? '' };
        return n in vals ? { value: vals[n] } : null;
      },
    };
    const forces = readForcesFromForm(root);
    expect(forces).toHaveLength(2);
    expect(forces[0]).toMatchObject({ id: 'f1', name: 'A', share: 60 });
    expect(forces[0].filters).toMatchObject({ traits: ['undead', 'fiend'], levelOffsetMin: null, levelOffsetMax: 1 });
    expect(forces[1]).toMatchObject({ id: 'f2', hostility: 'all', share: 40, placement: { mode: 'region:r1' } });
    expect(forces[1].filters).toMatchObject({ levelOffsetMin: -2, rarity: 'rare' });
  });
});

describe('validateSceneChoice (#1296)', () => {
  it('requires an Environment when Use Environment is chosen', () => {
    expect(validateSceneChoice({ scene: { enabled: true, mapId: null }, environments: [] })).toEqual({ ok: false, reason: 'needsEnvironment' });
  });
  it('is ok otherwise', () => {
    expect(validateSceneChoice({ scene: { enabled: true, mapId: 'm1' }, environments: [] })).toEqual({ ok: true, reason: null });
    expect(validateSceneChoice({ scene: { enabled: true, mapId: null }, environments: ['cave'] })).toEqual({ ok: true, reason: null });
    expect(validateSceneChoice({ scene: { enabled: false, mapId: null }, environments: [] })).toEqual({ ok: true, reason: null });
  });
});

describe('environment checkboxes in two columns (#2206)', () => {
  const live = Object.fromEntries(ENVIRONMENTS.map((e) => [e, `L:${e}`])); // live shape: plain Object of localized strings
  const items = (html) => [...html.matchAll(/<label class="pf2edc-env-check"><input type="checkbox" name="([^"]*)" value="([^"]*)"([^>]*)\/> ([^<]*)<\/label>/g)];

  it('wraps all 11 checkboxes in one div.pf2edc-env-checks in ENVIRONMENTS order', () => {
    const html = environmentCheckboxesHtml({ name: 'n', selected: [], labels: live });
    expect(html.startsWith('<div class="pf2edc-env-checks">')).toBe(true);
    expect(html.endsWith('</div>')).toBe(true);
    expect(html.match(/<div/g)).toHaveLength(1);
    const found = items(html);
    expect(found).toHaveLength(11);
    expect(found.map((m) => m[2])).toEqual(ENVIRONMENTS);
    expect(found.every((m) => m[1] === 'n')).toBe(true);
    expect(found.map((m) => m[4])).toEqual(ENVIRONMENTS.map((e) => `L:${e}`));
  });
  it('checks only the selected Array entries; a Set-of-disabled disables only those', () => {
    const html = environmentCheckboxesHtml({ name: 'n', selected: ['swamp'], labels: live, disabled: new Set(['cave']) });
    for (const m of items(html)) {
      expect(m[3].includes('checked')).toBe(m[2] === 'swamp');
      expect(m[3].includes('disabled')).toBe(m[2] === 'cave');
    }
  });
  it('falls back to ids for labels: {} and tolerates undefined selected/disabled', () => {
    const html = environmentCheckboxesHtml({ name: 'n', selected: undefined, labels: {}, disabled: undefined });
    expect(items(html).map((m) => m[4])).toEqual(ENVIRONMENTS);
    expect(items(html).some((m) => m[3].includes('checked') || m[3].includes('disabled'))).toBe(false);
  });
  it('does not truncate a longer label override', () => {
    const long = 'A very long custom environment label that is longer than any default';
    expect(environmentCheckboxesHtml({ name: 'n', labels: { forest: long } })).toContain(` ${long}</label>`);
  });
  it('readEnvironmentChecks over a rendered-container stub still returns the checked values', () => {
    const root = { querySelectorAll: (sel) => (sel === 'input[name="n"]:checked' ? [{ value: 'forest' }, { value: 'planar' }] : []) };
    expect(readEnvironmentChecks(root, 'n')).toEqual(['forest', 'planar']);
  });
  it('the stylesheet lays the container out as two columns with non-wrapping labels', () => {
    const css = readFileSync(new URL('../styles/dungeon.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const grid = rules.find((r) => r.sel === '.pf2edc-env-checks');
    expect(grid?.body).toMatch(/display:\s*grid/);
    expect(grid?.body).toMatch(/grid-template-columns:\s*repeat\(2/);
    expect(grid?.body).toMatch(/flex:\s*1/);
    const check = rules.find((r) => r.sel === '.pf2edc-env-checks .pf2edc-env-check');
    expect(check?.body).toMatch(/white-space:\s*nowrap/);
  });
});

describe('encounterDialogWindow', () => {
  it('is resizable, so a tall dialog can be reshaped to reach its buttons', () => {
    const w = encounterDialogWindow('Generate Encounter');
    expect(w.window.resizable).toBe(true);
    expect(w.window.title).toBe('Generate Encounter');
    // top-level: ApplicationV2 ignores `window.classes` (#1312)
    expect(w.classes).toContain('pf2edc-encounter-dialog');
    expect(w.window.classes).toBeUndefined();
    expect(w.position.width).toBe(ENCOUNTER_DIALOG_WIDTH);
  });
  it('uses a width that clears the longest Environment label in two columns (#2206)', () => {
    const en = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8'));
    const longest = Math.max(...ENVIRONMENTS.map((e) => en[`PF2EDC.Environment.${e}`].length));
    expect(longest).toBe('Underground ruin'.length);
    // Same estimate as the comment on ENCOUNTER_DIALOG_WIDTH: 8 px/char, 22 px checkbox+gap,
    // 12 px column gap, label column assumed as wide as the field column (both flex: 1), 8 px
    // form-group gap, 32 px content padding, 2 px border.
    const column = longest * 8 + 22;
    const field = 2 * column + 12;
    const min = 2 * field + 8 + 32 + 2;
    expect(ENCOUNTER_DIALOG_WIDTH).toBeGreaterThanOrEqual(min);
    expect(ENCOUNTER_DIALOG_WIDTH).toBeGreaterThan(520);
    expect(ENCOUNTER_DIALOG_WIDTH % 10).toBe(0);
    expect(ENCOUNTER_DIALOG_WIDTH - 10).toBeLessThan(min); // smallest multiple of 10
  });
});

describe('fitDialogToViewport (#1312)', () => {
  it('pulls a dialog whose bottom is off-screen back up and caps its height to what is left', () => {
    const r = fitDialogToViewport({ top: 400, height: 700, viewportHeight: 800 });
    expect(r).toEqual({ top: 90, maxHeight: 700 });
  });
  it('keeps a dialog that already fits where it is', () => {
    const r = fitDialogToViewport({ top: 100, height: 300, viewportHeight: 800 });
    expect(r).toEqual({ top: 100, maxHeight: 690 });
  });
  it('never places the top above the margin', () => {
    expect(fitDialogToViewport({ top: -50, height: 200, viewportHeight: 800 }).top).toBe(10);
  });
  it('bottom edge (top + maxHeight) never exceeds the viewport', () => {
    for (const top of [0, 50, 300, 790]) {
      const r = fitDialogToViewport({ top, height: 900, viewportHeight: 800 });
      expect(r.top + r.maxHeight).toBeLessThanOrEqual(800);
    }
  });
});

describe('collapsible forces (#1313)', () => {
  const labels = { hostilityOptions: { players: 'Party only', all: 'Everyone' } };
  it('forceSummaryText', () => {
    expect(forceSummaryText({ hostility: 'players', share: 40 }, labels)).toBe('Party only · 40%');
    expect(forceSummaryText({ hostility: 'all', share: 60 })).toBe('Everyone · 60%');
    expect(forceSummaryText({ hostility: 'zzz', share: 5 }, labels)).toBe('Party only · 5%');
    expect(forceSummaryText({ hostility: 'all', share: 5 }, { hostilityOptions: { all: 'Alle', players: 'P' } })).toBe('Alle · 5%');
  });
  it('toggleCollapsed', () => {
    const s = new Set();
    expect(toggleCollapsed(s, 'f1')).toBe(true);
    expect(s.has('f1')).toBe(true);
    expect(toggleCollapsed(s, 'f1')).toBe(false);
    expect(s.size).toBe(0);
    expect(toggleCollapsed(s, 'f1', true)).toBe(true);
    expect(toggleCollapsed(s, 'f1', true)).toBe(true);
    expect(toggleCollapsed(new Set(), 'f1', false)).toBe(false);
  });
  it('allCollapsed / setAllCollapsed', () => {
    expect(allCollapsed([], new Set())).toBe(false);
    expect(allCollapsed(['f1', 'f2'], new Set(['f1']))).toBe(false);
    expect(allCollapsed(['f1', 'f2'], new Set(['f1', 'f2', 'old']))).toBe(true);
    const s = new Set();
    setAllCollapsed(['f1', 'f2'], s, true);
    expect(allCollapsed(['f1', 'f2'], s)).toBe(true);
    setAllCollapsed(['f1', 'f2'], s, false);
    expect(s.size).toBe(0);
  });
  it('markup reflects collapsed state and keeps field names', () => {
    const f = defaultForce(0, { hostility: 'all', share: 60 });
    const open = forceSectionHtml(f, 1, {});
    const shut = forceSectionHtml(f, 1, { collapsed: true });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('▾');
    expect(open).not.toContain('pf2edc-force-collapsed');
    expect(shut).toContain('pf2edc-force-collapsed');
    expect(shut).toContain('aria-expanded="false"');
    expect(shut).toContain('▸');
    expect(shut).toContain('Everyone · 60%');
    expect(shut).toContain('pf2edc-force-remove');
    expect(forceSectionHtml(f, 0, { collapsed: true })).not.toContain('pf2edc-force-remove');
    const names = (h) => [...h.matchAll(/name="([^"]+)"/g)].map((m) => m[1]).sort();
    expect(names(shut)).toEqual(names(open));
    expect(forceSectionHtml({ ...f, name: '' }, 2, {})).toContain('force-name">#3<');
    expect(forceSectionHtml({ ...f, name: '<b>' }, 0, {})).toContain('&lt;b>');
  });
});

describe('#1226 force tier', () => {
  it('defaults to moderate and honors overrides', () => {
    expect(defaultForce(0).tier).toBe('moderate');
    expect(defaultForce(1, { tier: 'severe' }).tier).toBe('severe');
  });
  it('normalizeForce keeps valid tiers, coerces unknown ones, leaves share alone', () => {
    expect(normalizeForce({ tier: 'extreme', share: '30' }, 0)).toMatchObject({ tier: 'extreme', share: 30 });
    expect(normalizeForce({ tier: 'bogus' }, 0).tier).toBe('moderate');
    expect(normalizeForce({}, 0).tier).toBe('moderate');
  });
});

const stubSelect = (value, touched) => ({ value, dataset: touched ? { tierTouched: 'true' } : {} });
const stubRoot = ({ tiers = [], checked = null, vals = {}, forces = [] } = {}) => {
  const classes = new Set();
  return {
    classes,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    querySelectorAll: (sel) => (sel.includes('-tier') ? tiers : sel.startsWith('fieldset') ? forces : []),
    querySelector: (sel) => {
      if (sel.includes('budgetMode')) return checked ? { value: checked } : null;
      const n = sel.match(/name="([^"]+)"/)?.[1];
      return n in vals ? { value: vals[n] } : null;
    },
  };
};

describe('#1226 forceTierSelectHtml', () => {
  const labels = { tierLabel: 'Tier', tierOptions: { trivial: 'Triv', low: 'Lo', moderate: 'Mod', severe: 'Sev', extreme: 'Ext' } };
  it('renders a localized tier select named force-<id>-tier with the force tier selected', () => {
    const html = forceTierSelectHtml(defaultForce(0, { tier: 'severe' }), labels);
    expect(html).toContain('name="force-f1-tier"');
    expect(html).toMatch(/<option value="severe" selected>Sev<\/option>/);
    expect(html).toContain('>Tier<');
    expect(html).not.toContain('data-tier-touched');
  });
  it('marks a touched tier', () => {
    expect(forceTierSelectHtml(defaultForce(0), { ...labels, tierTouched: true })).toContain('data-tier-touched="true"');
  });
  it('forceSectionHtml renders it and leaves the existing fields untouched', () => {
    const html = forceSectionHtml(defaultForce(0), 0, {});
    expect(html).toContain('name="force-f1-tier"');
    expect(html).toContain('<div class="form-group"><label>Budget share (%)</label><input type="number" min="1" max="100" step="1" name="force-f1-share" value="100" /></div>');
    const names = [...html.matchAll(/name="([^"]+)"/g)].map((m) => m[1]).filter((n) => n !== 'force-f1-tier');
    expect(names).toContain('force-f1-share');
    expect(names).toContain('force-f1-hostility');
  });
});

describe('#1226 applyBudgetMode / readBudgetMode', () => {
  it('toggles the mode class on the dialog root', () => {
    const root = stubRoot();
    applyBudgetMode(root, 'perForce', { difficulty: 'moderate' });
    expect(root.classes.has('pf2edc-mode-perForce')).toBe(true);
    expect(root.classes.has('pf2edc-mode-split')).toBe(false);
    applyBudgetMode(root, 'split', { difficulty: 'moderate' });
    expect(root.classes.has('pf2edc-mode-split')).toBe(true);
    expect(root.classes.has('pf2edc-mode-perForce')).toBe(false);
  });
  it('untouched forces take the overall tier on switching to perForce; touched keep theirs', () => {
    const a = stubSelect('moderate', false);
    const b = stubSelect('extreme', true);
    applyBudgetMode(stubRoot({ tiers: [a, b] }), 'perForce', { difficulty: 'severe' });
    expect(a.value).toBe('severe');
    expect(b.value).toBe('extreme');
  });
  it('switching back to split changes no tier or share values', () => {
    const a = stubSelect('low', false);
    applyBudgetMode(stubRoot({ tiers: [a] }), 'split', { difficulty: 'severe' });
    expect(a.value).toBe('low');
  });
  it('an invalid overall difficulty leaves untouched tiers alone', () => {
    const a = stubSelect('low', false);
    applyBudgetMode(stubRoot({ tiers: [a] }), 'perForce', { difficulty: 'bogus' });
    expect(a.value).toBe('low');
  });
  it('readBudgetMode reads the checked radio, defaulting to split', () => {
    expect(readBudgetMode(stubRoot({ checked: 'perForce' }))).toBe('perForce');
    expect(readBudgetMode(stubRoot({ checked: null }))).toBe('split');
    expect(readBudgetMode(stubRoot({ checked: 'zzz' }))).toBe('split');
  });
});

describe('#1226 budgetTableHtml', () => {
  const labels = {
    combinedLabel: 'Combined',
    xpLabel: 'XP',
    tierNames: { moderate: 'Moderate', severe: 'Severe', extreme: 'Extreme' },
    beyondText: (n) => `beyond Extreme (${n})`,
    underText: 'under Trivial',
    beyondN: 160,
  };
  const model = (extra = {}) => ({
    rows: [
      { id: 'f1', name: 'Goblins', tier: 'moderate', xp: 80 },
      { id: 'f2', name: '', tier: 'severe', xp: 120 },
    ],
    combined: { xp: 200, tier: 'beyond', warning: 'beyond' },
    ...extra,
  });
  it('renders a row per force, the combined row and the beyond-Extreme warning', () => {
    const html = budgetTableHtml(model(), labels);
    expect(html).toContain('Goblins');
    expect(html).toContain('#2');
    expect(html).toContain('Moderate');
    expect(html).toContain('80 XP');
    expect(html).toContain('120 XP');
    expect(html).toContain('Combined');
    expect(html).toContain('200 XP');
    expect(html).toContain('beyond Extreme (160)');
  });
  it('shows the closest tier and no warning within range, and under-Trivial when under', () => {
    const ok = budgetTableHtml(model({ combined: { xp: 120, tier: 'severe', warning: null } }), labels);
    expect(ok).toContain('Severe');
    expect(ok).not.toContain('beyond');
    const under = budgetTableHtml(model({ combined: { xp: 0, tier: 'under', warning: 'under' } }), labels);
    expect(under).toContain('under Trivial');
  });
  it('escapes force names', () => {
    const html = budgetTableHtml(model({ rows: [{ id: 'x', name: '<b>', tier: 'low', xp: 1 }] }), labels);
    expect(html).toContain('&lt;b>');
  });
});

describe('#1226 canGenerate / encounterResult / readForcesFromForm tier', () => {
  it('perForce is never blocked by the shares total; split still is', () => {
    expect(canGenerate({ mode: 'perForce', sharesOk: false, sceneOk: true })).toBe(true);
    expect(canGenerate({ mode: 'split', sharesOk: false, sceneOk: true })).toBe(false);
    expect(canGenerate({ mode: 'split', sharesOk: true, sceneOk: true })).toBe(true);
    expect(canGenerate({ mode: 'perForce', sharesOk: true, sceneOk: false })).toBe(false);
  });
  it('readForcesFromForm reads the tier', () => {
    const root = stubRoot({
      forces: [{ dataset: { force: 'f1' } }],
      vals: { 'force-f1-tier': 'extreme', 'force-f1-share': '100' },
    });
    root.querySelectorAll = (sel) => (sel.startsWith('fieldset') ? [{ dataset: { force: 'f1' } }] : []);
    expect(readForcesFromForm(root)[0].tier).toBe('extreme');
  });
  it('#1562: the result carries the normalized loot from the coin inputs, the checkbox and the passed rows', () => {
    const rope = { name: 'Rope', type: 'equipment', uuid: 'Item.r' };
    const root = stubRoot({ vals: { lootGp: '7', lootSp: 'abc' } });
    const base = root.querySelector;
    root.querySelector = (sel) => (sel.includes('lootIncludeGear') ? { checked: true } : base(sel));
    const scene = { enabled: false, mapId: null, start: 'manual' };
    const r = encounterResult(root, scene, [{ source: rope, quantity: 3 }]);
    expect(r.loot).toEqual({ items: [{ source: rope, quantity: 3 }], coins: { pp: 0, gp: 7, sp: 0, cp: 0 }, includeNpcGear: true });
    expect(encounterResult(stubRoot({ vals: {} }), scene).loot).toEqual({ items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: false });
    expect(defaultEncounterResult().loot).toEqual({ items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: false });
  });
  it('the dialog result carries budgetMode alongside the existing keys', () => {
    const root = stubRoot({ checked: 'perForce', vals: { difficulty: 'low' } });
    root.querySelectorAll = (sel) => (sel.startsWith('fieldset') ? [] : []);
    const scene = { enabled: false, mapId: null, start: 'manual' };
    const r = encounterResult(root, scene);
    expect(r).toMatchObject({ difficulty: 'low', budgetMode: 'perForce', scene, forces: [], environments: [] });
    expect(encounterResult(stubRoot({ vals: {} }), scene).budgetMode).toBe('split');
    expect(encounterResult(stubRoot({ vals: {} }), scene).difficulty).toBe('moderate');
  });
});

describe('force.retaliation (#1225)', () => {
  it('defaultForce.retaliation is force', () => {
    expect(defaultForce(0).retaliation).toBe('force');
  });
  it('normalizeForce keeps valid values and coerces unknown/missing to force', () => {
    expect(normalizeForce({ retaliation: 'victimOnly' }, 0).retaliation).toBe('victimOnly');
    expect(normalizeForce({ retaliation: 'attackerOnly' }, 0).retaliation).toBe('attackerOnly');
    expect(normalizeForce({ retaliation: 'bogus' }, 0).retaliation).toBe('force');
    expect(normalizeForce({ id: 'old', hostility: 'players', share: 50 }, 0).retaliation).toBe('force');
  });
  it('renders the select with three options and the current value selected', () => {
    const html = forceSectionHtml(defaultForce(0, { retaliation: 'victimOnly' }), 0, {});
    expect(html).toContain('name="force-f1-retaliation"');
    expect(html).toContain('When attacked by another force');
    const sel = html.match(/<select name="force-f1-retaliation">(.*?)<\/select>/s)[1];
    expect(sel.match(/<option /g)).toHaveLength(3);
    expect(sel).toMatch(/<option value="victimOnly" selected>/);
    expect(sel).toContain('Whole forces turn hostile');
    expect(sel).toContain('Whole victim force vs that attacker');
    expect(sel).toContain('Only the creature hit');
  });
  it('uses provided labels', () => {
    const html = forceSectionHtml(defaultForce(0), 0, { retaliationLabel: 'RL', retaliationOptions: { force: 'A', attackerOnly: 'B', victimOnly: 'C' } });
    expect(html).toContain('<label>RL</label>');
    expect(html).toMatch(/<option value="force" selected>A<\/option>/);
  });
  it('reads back through readForcesFromForm and defaults when absent', () => {
    const mkRoot = (vals) => ({
      querySelectorAll: () => [{ dataset: { force: 'f1' } }],
      querySelector: (sel) => {
        const n = sel.match(/name="([^"]+)"/)?.[1];
        if (sel.startsWith('input[type="hidden"]')) return { value: vals[n] ?? '' };
        return n in vals ? { value: vals[n] } : null;
      },
    });
    expect(readForcesFromForm(mkRoot({ 'force-f1-retaliation': 'attackerOnly' }))[0].retaliation).toBe('attackerOnly');
    expect(readForcesFromForm(mkRoot({}))[0].retaliation).toBe('force');
  });
  it('leaves the other fields markup unchanged', () => {
    const html = forceSectionHtml(defaultForce(0), 0, {});
    for (const n of ['name', 'hostility', 'share', 'tier', 'levelMin', 'levelMax', 'rarity', 'placement'])
      expect(html).toContain(`name="force-f1-${n}"`);
  });
});

describe('presets row (#1223)', () => {
  const labels = { presets: 'Presets', load: 'Load', add: 'Add forces', saveAs: 'Save as...', rename: 'Rename', remove: 'Delete' };
  const lib = { version: 1, presets: [{ id: 'p1', name: 'A <b>"x"', forces: [] }, { id: 'p2', name: 'B', forces: [] }] };
  const empty = { version: 1, presets: [] };
  it('renders nothing for a non-GM', () => {
    expect(presetsRowHtml({ library: lib, labels, isGM: false })).toBe('');
  });
  it('control state reflects whether the library has presets', () => {
    expect(presetControlState(empty)).toEqual({ hasPresets: false });
    expect(presetControlState(lib)).toEqual({ hasPresets: true });
  });
  it('with an empty library everything but Save as is disabled', () => {
    const html = presetsRowHtml({ library: empty, labels, isGM: true });
    const dis = (sel) => new RegExp(`${sel}[^>]*disabled`).test(html);
    expect(dis('<select[^>]*name="presetId"')).toBe(true);
    for (const a of ['load', 'add', 'rename', 'delete']) expect(dis(`data-preset-action="${a}"`)).toBe(true);
    expect(/data-preset-action="saveAs"[^>]*disabled/.test(html)).toBe(false);
    expect(html).toContain('Save as...');
  });
  it('with presets the controls are enabled and names are escaped', () => {
    const html = presetsRowHtml({ library: lib, labels, isGM: true, selectedId: 'p2' });
    expect(html).not.toMatch(/disabled/);
    expect(html).toContain('A &lt;b>&quot;x&quot;');
    expect(html).not.toContain('<b>');
    expect(html).toMatch(/value="p2"[^>]* selected/);
  });
});

describe('preset actions (#1223)', () => {
  const pinned = [{ pack: 'p', id: 't', name: 'Troll', level: 5, count: 2 }];
  const rich = (id, over = {}) => defaultForce(Number(id.slice(1)) - 1, { name: id, tier: 'severe', retaliation: 'victimOnly', pinned, hostility: 'all', ...over });
  const labels = { loadConfirm: (n) => `load ${n}`, deleteConfirm: (n) => `del ${n}`, overwriteConfirm: (n) => `over ${n}`, namePrompt: 'Name', nameExists: 'exists', nameInvalid: 'invalid', saveFailed: 'failed', saved: 'saved', addNote: 'reset' };
  function setup({ library, forms = [defaultForce(0)], prompt = async () => 'New', confirm = async () => true, setFails = false } = {}) {
    const state = { library: library ?? { version: 1, presets: [] }, forms };
    const notify = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const setLibrary = vi.fn(async (l) => { if (setFails) throw new Error('boom'); state.library = l; });
    const confirmFn = vi.fn(confirm);
    const promptFn = vi.fn(prompt);
    const actions = createPresetActions({ getLibrary: () => state.library, setLibrary, prompt: promptFn, confirm: confirmFn, notify, readForms: () => state.forms, labels, makeId: () => 'new-id' });
    return { state, actions, notify, setLibrary, confirmFn, promptFn };
  }
  const seeded = () => savePreset({ version: 1, presets: [] }, 'Mix', [rich('f1', { share: 60 }), rich('f2', { share: 40 })], { makeId: () => 'p1' }).library;

  it('Load asks nothing when the forms are still the defaults, and replaces the forces', async () => {
    const t = setup({ library: seeded() });
    const r = await t.actions.load('p1');
    expect(t.confirmFn).not.toHaveBeenCalled();
    expect(r.forces).toEqual([rich('f1', { share: 60 }), rich('f2', { share: 40 })]);
  });
  it('Load confirms when the forms were edited; declining changes nothing', async () => {
    const t = setup({ library: seeded(), forms: [defaultForce(0, { name: 'edited' })], confirm: async () => false });
    expect(await t.actions.load('p1')).toBeNull();
    expect(t.confirmFn).toHaveBeenCalledOnce();
  });
  it('loading an empty preset leaves one default force', async () => {
    const lib = savePreset({ version: 1, presets: [] }, 'Empty', [], { makeId: () => 'e' }).library;
    const t = setup({ library: lib });
    expect((await t.actions.load('e')).forces).toEqual([defaultForce(0)]);
  });
  it('Add appends with new ids, equal shares and the note', async () => {
    const t = setup({ library: seeded(), forms: [defaultForce(0, { name: 'Mine' })] });
    const r = await t.actions.add('p1');
    expect(r.forces.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    expect(r.forces.map((f) => f.share)).toEqual([34, 33, 33]);
    expect(r.forces[1].pinned).toEqual(pinned);
    expect(r.note).toBe('reset');
  });
  it('Add of an empty preset is a no-op without a note', async () => {
    const lib = savePreset({ version: 1, presets: [] }, 'Empty', [], { makeId: () => 'e' }).library;
    const t = setup({ library: lib });
    const r = await t.actions.add('e');
    expect(r.forces).toEqual([defaultForce(0)]);
    expect(r.note).toBeUndefined();
  });
  it('Save as stores the current forms (all fields) and selects the new preset', async () => {
    const forms = [rich('f1', { share: 100 })];
    const t = setup({ forms });
    const r = await t.actions.saveAs();
    expect(r.selectedId).toBe('new-id');
    expect(t.state.library.presets[0].name).toBe('New');
    expect(t.state.library.presets[0].forces).toEqual(forms);
    expect(t.notify.info).toHaveBeenCalled();
  });
  it('Save as with an existing name asks before overwriting', async () => {
    const t = setup({ library: seeded(), prompt: async () => 'mix', confirm: async () => false });
    expect(await t.actions.saveAs()).toBeNull();
    expect(t.confirmFn).toHaveBeenCalledOnce();
    expect(t.setLibrary).not.toHaveBeenCalled();
    const t2 = setup({ library: seeded(), prompt: async () => 'mix' });
    const r = await t2.actions.saveAs();
    expect(r.selectedId).toBe('p1');
    expect(t2.state.library.presets).toHaveLength(1);
  });
  it('Save as with a blank or cancelled name saves nothing', async () => {
    const t = setup({ prompt: async () => '   ' });
    expect(await t.actions.saveAs()).toBeNull();
    expect(t.notify.warn).toHaveBeenCalled();
    const t2 = setup({ prompt: async () => null });
    expect(await t2.actions.saveAs()).toBeNull();
    expect(t2.setLibrary).not.toHaveBeenCalled();
  });
  it('Rename and Delete act on the selected preset; Delete confirms', async () => {
    const t = setup({ library: seeded(), prompt: async () => 'Renamed' });
    await t.actions.rename('p1');
    expect(t.state.library.presets[0].name).toBe('Renamed');
    const d = setup({ library: seeded(), confirm: async () => false });
    await d.actions.remove('p1');
    expect(d.state.library.presets).toHaveLength(1);
    const d2 = setup({ library: seeded() });
    await d2.actions.remove('p1');
    expect(d2.state.library.presets).toHaveLength(0);
  });
  it('a settings write failure notifies and returns null (dialog forces untouched)', async () => {
    const t = setup({ setFails: true });
    expect(await t.actions.saveAs()).toBeNull();
    expect(t.notify.error).toHaveBeenCalled();
    expect(t.state.library).toEqual({ version: 1, presets: [] });
  });
  it('Save -> Load -> Add round trip keeps pinned, tier and retaliation', async () => {
    const forms = [rich('f1', { share: 60 }), rich('f2', { share: 40, tier: 'low', retaliation: 'attackerOnly' })];
    const t = setup({ forms });
    await t.actions.saveAs();
    const persisted = readLibrary(JSON.parse(JSON.stringify(t.state.library)));
    t.state.library = persisted;
    t.state.forms = [defaultForce(0)];
    expect((await t.actions.load('new-id')).forces).toEqual(forms);
    const added = (await t.actions.add('new-id')).forces;
    expect(added.slice(1).map((f) => [f.tier, f.retaliation, f.pinned])).toEqual(forms.map((f) => [f.tier, f.retaliation, f.pinned]));
  });
});

describe('prefillInitialState (#1719)', () => {
  it('returns the unfilled defaults without a prefill', () => {
    expect(prefillInitialState()).toEqual({ difficulty: 'moderate', environments: [], traits: [], excludeTraits: [], pins: [], loot: { items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: false } });
    expect(prefillInitialState(null)).toEqual(prefillInitialState(undefined));
  });
  it('turns a prefill into difficulty, environments and force-1 trait lists', () => {
    const s = prefillInitialState({ traits: ['goblin'], excludeTraits: ['undead'], environments: ['cave'], boss: true, difficulty: 'severe' });
    expect(s).toMatchObject({ difficulty: 'severe', environments: ['cave'], traits: ['goblin'], excludeTraits: ['undead'], pins: [] });
  });
  it('ignores an invalid difficulty', () => {
    expect(prefillInitialState({ difficulty: 'brutal' }).difficulty).toBe('moderate');
  });
});

describe('prefillInitialState and prefillFirstForce: the journal Encounter block (#1733)', () => {
  const pin = { pack: 'pf2e.pathfinder-bestiary', id: 'g1', name: 'Ghoul', level: 1, count: 2 };
  const loot = { items: [{ source: { name: 'Torch', type: 'equipment', uuid: 'Compendium.pf2e.equipment-srd.Item.i2' }, quantity: 3 }], coins: { pp: 0, gp: 50, sp: 0, cp: 0 }, includeNpcGear: true };
  it('returns normalized pins and loot, junk reading as empty', () => {
    const s = prefillInitialState({ pins: [pin, { pack: '', id: 'x' }, null], loot });
    expect(s.pins).toEqual([pin]);
    expect(s.loot.items).toHaveLength(1);
    expect(s.loot.coins.gp).toBe(50);
    expect(s.loot.includeNpcGear).toBe(true);
    expect(prefillInitialState({ pins: 'nope', loot: 5 }).pins).toEqual([]);
  });
  it('puts the pins on the first force along with the trait filters', () => {
    const f = prefillFirstForce({ traits: ['undead'], excludeTraits: ['fire'], pins: [pin] });
    expect(f.pinned).toEqual([pin]);
    expect(f.filters).toMatchObject({ traits: ['undead'], excludeTraits: ['fire'] });
    expect(f.id).toBe('f1');
  });
  it('without a prefill the first force is the unfilled default', () => {
    expect(prefillFirstForce(null)).toEqual(prefillFirstForce(undefined));
    expect(prefillFirstForce(null).pinned).toEqual([]);
  });
  it('the Loot section renders the block loot: items, coins and the ticked Pay NPC gear box', () => {
    const html = lootSectionHtml({ loot: prefillInitialState({ loot }).loot, labels: { title: 'Loot', dropHint: '', quantity: 'Qty', remove: 'x', includeGear: 'Pay NPC gear', coins: { pp: 'pp', gp: 'gp', sp: 'sp', cp: 'cp' } } });
    expect(html).toContain('Torch');
    expect(html).toMatch(/value="50"/);
    expect(html).toMatch(/checked/);
  });
});

describe('prefillReasonsHtml (#1719)', () => {
  it('is empty without reasons', () => {
    expect(prefillReasonsHtml([], { header: 'H' })).toBe('');
  });
  it('lists escaped reasons under the header', () => {
    const html = prefillReasonsHtml([{ field: 'traits', value: 'goblin', reason: 'a <b>nest</b>' }], { header: 'Why' });
    expect(html).toContain('Why');
    expect(html).toContain('goblin');
    expect(html).toContain('a &lt;b>nest&lt;/b>');
    expect(html).not.toContain('<b>');
  });
});
