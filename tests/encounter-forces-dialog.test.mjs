import { describe, it, expect } from 'vitest';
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
  fitDialogToViewport,
} from '../scripts/encounter-forces-dialog.mjs';

describe('defaultForce', () => {
  it('builds force 1 with the documented defaults', () => {
    expect(defaultForce(0)).toEqual({
      id: 'f1', name: '', hostility: 'players', share: 100,
      filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: '', environments: [] },
      placement: { mode: 'nearParty' },
      pinned: [],
      tier: 'moderate',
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

describe('encounterDialogWindow', () => {
  it('is resizable, so a tall dialog can be reshaped to reach its buttons', () => {
    const w = encounterDialogWindow('Generate Encounter');
    expect(w.window.resizable).toBe(true);
    expect(w.window.title).toBe('Generate Encounter');
    // top-level: ApplicationV2 ignores `window.classes` (#1312)
    expect(w.classes).toContain('pf2edc-encounter-dialog');
    expect(w.window.classes).toBeUndefined();
    expect(w.position.width).toBe(520);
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
