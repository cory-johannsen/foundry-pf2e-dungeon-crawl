import { describe, it, expect } from 'vitest';
import { mapSuggestion, stripHtml, truncateText } from '../scripts/journal-encounter.mjs';
import { ENVIRONMENTS } from '../scripts/environments.mjs';

const known = { knownTraits: ['goblin', 'undead', 'fire', 'humanoid'], environments: ENVIRONMENTS };
const r = (value, reason = 'why') => ({ value, reason });

describe('mapSuggestion (#1719)', () => {
  it('maps a clean response to a prefill with reasons', () => {
    const out = mapSuggestion(
      { traits: [r('goblin')], excludeTraits: [r('undead')], environments: [r('cave')], boss: r(true), difficulty: r('severe') },
      known
    );
    expect(out.prefill).toEqual({ traits: ['goblin'], excludeTraits: ['undead'], environments: ['cave'], boss: true, difficulty: 'severe' });
    expect(out.reasons).toEqual(expect.arrayContaining([
      { field: 'traits', value: 'goblin', reason: 'why' },
      { field: 'excludeTraits', value: 'undead', reason: 'why' },
      { field: 'environments', value: 'cave', reason: 'why' },
      { field: 'difficulty', value: 'severe', reason: 'why' },
      { field: 'boss', value: 'true', reason: 'why' }
    ]));
    expect(out.dropped).toEqual([]);
  });

  it('drops unknown traits, environments and difficulty, and lists them', () => {
    const out = mapSuggestion(
      { traits: [r('goblin'), r('dragonkin')], excludeTraits: [], environments: [r('moon'), r('forest')], boss: null, difficulty: r('brutal') },
      known
    );
    expect(out.prefill.traits).toEqual(['goblin']);
    expect(out.prefill.environments).toEqual(['forest']);
    expect(out.prefill.difficulty).toBeNull();
    expect(out.dropped).toEqual(expect.arrayContaining(['dragonkin', 'moon', 'brutal']));
    expect(out.dropped).toHaveLength(3);
  });

  it('normalizes case to the known spelling and removes duplicates', () => {
    const out = mapSuggestion({ traits: [r('GOBLIN'), r('goblin'), r('Fire')], excludeTraits: [], environments: [r('Cave'), r('cave')] }, known);
    expect(out.prefill.traits).toEqual(['goblin', 'fire']);
    expect(out.prefill.environments).toEqual(['cave']);
    expect(out.dropped).toEqual([]);
  });

  it('drops a trait that is both included and excluded from both', () => {
    const out = mapSuggestion({ traits: [r('goblin'), r('fire')], excludeTraits: [r('goblin'), r('undead')], environments: [] }, known);
    expect(out.prefill.traits).toEqual(['fire']);
    expect(out.prefill.excludeTraits).toEqual(['undead']);
    expect(out.dropped).toContain('goblin');
    expect(out.reasons.some((x) => x.value === 'goblin')).toBe(false);
  });

  it('passes boss through only when boolean', () => {
    expect(mapSuggestion({ boss: r(false) }, known).prefill.boss).toBe(false);
    expect(mapSuggestion({ boss: r('yes') }, known).prefill.boss).toBeNull();
    expect(mapSuggestion({ boss: null }, known).prefill.boss).toBeNull();
  });

  it('returns an all-empty prefill for an empty or malformed response', () => {
    const empty = { prefill: { traits: [], excludeTraits: [], environments: [], boss: null, difficulty: null }, reasons: [], dropped: [] };
    expect(mapSuggestion({}, known)).toEqual(empty);
    expect(mapSuggestion(null, known)).toEqual(empty);
    expect(mapSuggestion({ traits: 'goblin', environments: [null, 5] }, known)).toEqual(empty);
  });
});

describe('stripHtml / truncateText', () => {
  it('strips tags and entities and collapses whitespace', () => {
    expect(stripHtml('<h1>Job</h1><p>Clear the&nbsp;cellar &amp; <b>win</b></p>')).toBe('Job Clear the cellar & win');
    expect(stripHtml(null)).toBe('');
  });
  it('truncates at 4000 by default', () => {
    expect(truncateText('a'.repeat(5000))).toHaveLength(4000);
    expect(truncateText('short')).toBe('short');
    expect(truncateText('abcdef', 3)).toBe('abc');
  });
});

import { vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ENVIRONMENTS } from '../scripts/environments.mjs';
import {
  buildJournalEncounterControls,
  generateFromJournal,
  registerJournalEncounterControl,
  extractEntryText,
  MIN_TEXT_CHARS
} from '../scripts/journal-encounter.mjs';

const LONG = '<p>The merchant guild posts a job: clear the goblin warren beneath the old mill before the harvest.</p>';
const sheetFor = (pages) => ({
  document: { name: 'Job Board', pages: pages.map((p, i) => ({ type: p.type ?? 'text', sort: i, text: { content: p.html } })) },
  pageIndex: 0
});
const okAnswer = {
  traits: [{ value: 'goblin', reason: 'goblin warren' }],
  excludeTraits: [],
  environments: [{ value: 'cave', reason: 'beneath the mill' }],
  boss: null,
  difficulty: { value: 'low', reason: 'a small job' }
};
function makeDeps(over = {}) {
  const notify = { info: vi.fn(), warn: vi.fn() };
  return {
    notify,
    generateEncounter: vi.fn(async () => {}),
    listTraits: vi.fn(async () => ['goblin', 'undead']),
    getSetting: vi.fn((k) => ({ agentServiceUrl: 'https://svc.example/', agentServiceApiKey: 'sekrit' })[k]),
    fetchImpl: vi.fn(async () => ({ ok: true, json: async () => okAnswer })),
    localize: (k) => k,
    format: (k, d) => `${k}|${JSON.stringify(d)}`,
    ...over
  };
}

describe('extractEntryText', () => {
  it('uses the viewed page when there is one, else all text pages joined', () => {
    const sheet = sheetFor([{ html: '<p>One</p>' }, { html: '<p>Two</p>' }, { type: 'image', html: 'x' }]);
    sheet.pageIndex = 1;
    expect(extractEntryText(sheet)).toBe('Two');
    sheet.pageIndex = undefined;
    expect(extractEntryText(sheet)).toBe('One Two');
  });
});

describe('buildJournalEncounterControls', () => {
  it('is empty for a non-GM and one control for a GM', () => {
    expect(buildJournalEncounterControls({ document: {}, isGM: false })).toEqual([]);
    const c = buildJournalEncounterControls({ document: {}, isGM: true, deps: makeDeps() });
    expect(c).toHaveLength(1);
    expect(c[0].action).toBe('pf2edc-journal-encounter');
    expect(typeof c[0].onClick).toBe('function');
  });
});

describe('registerJournalEncounterControl', () => {
  const run = (isGM, controls) => {
    const handlers = [];
    registerJournalEncounterControl({ on: (n, f) => handlers.push([n, f]) }, { isGM: () => isGM, ...makeDeps() });
    expect(handlers[0][0]).toBe('getHeaderControlsApplicationV2');
    handlers[0][1]({ document: { pages: [] }, pageIndex: 0 }, controls);
    return controls;
  };
  it('adds nothing for a non-GM', () => expect(run(false, [])).toEqual([]));
  it('adds once across two renders for a GM', () => {
    const handlers = [];
    registerJournalEncounterControl({ on: (n, f) => handlers.push(f) }, { isGM: () => true, ...makeDeps() });
    const controls = [];
    const app = { document: { pages: [] }, pageIndex: 0 };
    handlers[0](app, controls);
    handlers[0](app, controls);
    expect(controls.filter((c) => c.action === 'pf2edc-journal-encounter')).toHaveLength(1);
  });
});

describe('generateFromJournal', () => {
  const sheet = () => sheetFor([{ html: LONG }]);

  it('happy path posts only the text with the bearer key and opens the prefilled builder', async () => {
    const deps = makeDeps();
    await generateFromJournal(sheet(), deps);
    const [url, init] = deps.fetchImpl.mock.calls[0];
    expect(url).toBe('https://svc.example/v1/encounter-suggestion');
    expect(init.headers.Authorization).toBe('Bearer sekrit');
    expect(JSON.parse(init.body)).toEqual({ text: expect.stringContaining('goblin warren') });
    expect(Object.keys(JSON.parse(init.body))).toEqual(['text']);
    expect(deps.generateEncounter).toHaveBeenCalledTimes(1);
    const arg = deps.generateEncounter.mock.calls[0][0];
    expect(arg.prefill).toEqual({ traits: ['goblin'], excludeTraits: [], environments: ['cave'], boss: null, difficulty: 'low' });
    expect(arg.prefillReasons.length).toBe(3);
  });

  it('truncates the text sent to 4000 characters', async () => {
    const deps = makeDeps();
    await generateFromJournal(sheetFor([{ html: `<p>${'goblin '.repeat(2000)}</p>` }]), deps);
    expect(JSON.parse(deps.fetchImpl.mock.calls[0][1].body).text).toHaveLength(4000);
  });

  const failures = {
    'service url unset': { getSetting: vi.fn(() => '') },
    'fetch rejects': { fetchImpl: vi.fn(async () => { throw new Error('down'); }) },
    'a 502': { fetchImpl: vi.fn(async () => ({ ok: false, status: 502, json: async () => ({ error: 'bad' }) })) },
    'invalid JSON': { fetchImpl: vi.fn(async () => ({ ok: true, json: async () => { throw new Error('not json'); } })) },
    'an empty answer': { fetchImpl: vi.fn(async () => ({ ok: true, json: async () => ({}) })) }
  };
  for (const [name, over] of Object.entries(failures)) {
    it(`opens the builder unfilled with a notice when ${name}`, async () => {
      const deps = makeDeps(over);
      await generateFromJournal(sheet(), deps);
      expect(deps.generateEncounter).toHaveBeenCalledTimes(1);
      expect(deps.generateEncounter).toHaveBeenCalledWith();
      expect(deps.notify.warn).toHaveBeenCalledTimes(1);
    });
  }

  it('uses distinct notices for unreachable vs invalid vs unset', async () => {
    const msg = async (over) => { const d = makeDeps(over); await generateFromJournal(sheet(), d); return d.notify.warn.mock.calls[0][0]; };
    const a = await msg(failures['fetch rejects']);
    const b = await msg(failures['invalid JSON']);
    const c = await msg(failures['service url unset']);
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('skips the fetch for text under the minimum and opens unfilled with a notice', async () => {
    expect(MIN_TEXT_CHARS).toBe(20);
    const deps = makeDeps();
    await generateFromJournal(sheetFor([{ html: '<p>Short</p>' }]), deps);
    expect(deps.fetchImpl).not.toHaveBeenCalled();
    expect(deps.generateEncounter).toHaveBeenCalledWith();
    expect(deps.notify.warn).toHaveBeenCalledTimes(1);
  });

  it('ignores a second press while a request is in flight', async () => {
    let release;
    const deps = makeDeps({ fetchImpl: vi.fn(() => new Promise((r) => { release = () => r({ ok: true, json: async () => okAnswer }); })) });
    const s = sheet();
    const first = generateFromJournal(s, deps);
    await generateFromJournal(s, deps);
    expect(deps.fetchImpl).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    await first;
    expect(deps.generateEncounter).toHaveBeenCalledTimes(1);
    deps.fetchImpl.mockImplementation(async () => ({ ok: true, json: async () => okAnswer }));
    await generateFromJournal(s, deps); // guard released afterwards
    expect(deps.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('lists dropped values in the notice and still opens prefilled', async () => {
    const answer = { ...okAnswer, traits: [{ value: 'goblin', reason: 'r' }, { value: 'dragonkin', reason: 'r' }] };
    const deps = makeDeps({ fetchImpl: vi.fn(async () => ({ ok: true, json: async () => answer })) });
    await generateFromJournal(sheet(), deps);
    expect(deps.notify.warn.mock.calls[0][0]).toContain('dragonkin');
    expect(deps.generateEncounter.mock.calls[0][0].prefill.traits).toEqual(['goblin']);
  });
});

describe('wiring', () => {
  it('module.mjs registers the control and en.json has the strings', () => {
    const src = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
    expect(src).toMatch(/safeRegister\("registerJournalEncounterControl", \(\) => registerJournalEncounterControl\(Hooks\)\);/);
    const lang = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8'));
    for (const k of ['ControlLabel', 'TooShort', 'NotConfigured', 'Unreachable', 'Invalid', 'Empty', 'Dropped', 'ReasonsHeader'])
      expect(lang[`PF2EDC.JournalEncounter.${k}`], k).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------- #1733
describe('generateFromJournal with an Encounter block (#1733)', () => {
  // the live page shape: HTML paragraphs (page.text.content, format 1)
  const blockPage = (...lines) => `<p>${LONG.replace(/<\/?p>/g, '')}</p><p>Encounter:</p>${lines.map((l) => `<p>${l}</p>`).join('')}`;
  const GHOUL = { pack: 'pf2e.pathfinder-bestiary', id: 'g1', name: 'Ghoul', level: 1 };
  const TORCH = { pack: 'pf2e.equipment-srd', id: 'i2', name: 'Torch', type: 'equipment', level: 0 };
  const docs = { 'Compendium.pf2e.equipment-srd.Item.i2': { toObject: () => ({ _id: 'i2', name: 'Torch', type: 'equipment', system: {} }) } };
  const withApi = (over = {}) => makeDeps({
    listTraits: vi.fn(async () => ['goblin', 'undead', 'fire']),
    api: async () => ({
      findCreatures: vi.fn(async ({ namePattern }) => [GHOUL].filter((c) => new RegExp(namePattern, 'i').test(c.name))),
      findItems: vi.fn(async ({ namePattern }) => [TORCH].filter((c) => new RegExp(namePattern, 'i').test(c.name))),
    }),
    resolveUuid: async (u) => docs[u] ?? null,
    ...over
  });
  const ENV = ENVIRONMENTS[0];
  const FULL = ['Traits: undead', `Environment: ${ENV}`, 'Boss: no', 'Difficulty: severe'];

  it('a block that sets all four parameters never calls the service', async () => {
    const deps = withApi();
    await generateFromJournal(sheetFor([{ html: blockPage(...FULL, 'Creatures: Ghoul x2', 'Loot: Torch x3; 50 gp', 'Pay NPC gear: yes') }]), deps);
    expect(deps.fetchImpl).not.toHaveBeenCalled();
    expect(deps.generateEncounter).toHaveBeenCalledTimes(1);
    const arg = deps.generateEncounter.mock.calls[0][0];
    expect(arg.prefill).toMatchObject({ traits: ['undead'], environments: [ENV], boss: false, difficulty: 'severe' });
    expect(arg.prefill.pins).toEqual([{ pack: GHOUL.pack, id: 'g1', name: 'Ghoul', level: 1, count: 2 }]);
    expect(arg.prefill.loot.items[0]).toMatchObject({ quantity: 3, source: { name: 'Torch', uuid: 'Compendium.pf2e.equipment-srd.Item.i2' } });
    expect(arg.prefill.loot.coins.gp).toBe(50);
    expect(arg.prefill.loot.includeNpcGear).toBe(true);
    expect(arg.prefillReasons.every((r) => r.reason === 'PF2EDC.JournalEncounter.BlockFromEntry')).toBe(true);
    expect(deps.notify.warn).not.toHaveBeenCalled();
  });

  it('a partial block calls the service and the block wins per field', async () => {
    const deps = withApi();
    await generateFromJournal(sheetFor([{ html: blockPage('Difficulty: extreme', 'Creatures: Ghoul') }]), deps);
    expect(deps.fetchImpl).toHaveBeenCalledTimes(1);
    const arg = deps.generateEncounter.mock.calls[0][0];
    expect(arg.prefill).toMatchObject({ traits: ['goblin'], environments: ['cave'], difficulty: 'extreme' });
    expect(arg.prefill.pins).toHaveLength(1);
    expect(arg.prefillReasons.find((r) => r.field === 'difficulty').reason).toBe('PF2EDC.JournalEncounter.BlockFromEntry');
    expect(arg.prefillReasons.find((r) => r.field === 'traits').reason).toBe('goblin warren');
  });

  it('the service unreachable with a block opens the builder pre-filled, plus the Unreachable notice', async () => {
    const deps = withApi({ fetchImpl: vi.fn(async () => { throw new Error('down'); }) });
    await generateFromJournal(sheetFor([{ html: blockPage('Traits: undead', 'Creatures: Ghoul') }]), deps);
    const arg = deps.generateEncounter.mock.calls[0][0];
    expect(arg.prefill).toMatchObject({ traits: ['undead'] });
    expect(arg.prefill.pins).toHaveLength(1);
    expect(deps.notify.warn).toHaveBeenCalledTimes(1);
    expect(deps.notify.warn.mock.calls[0][0]).toBe('PF2EDC.JournalEncounter.Unreachable');
  });

  it('an empty service answer is not an error when the block supplied fields', async () => {
    const deps = withApi({ fetchImpl: vi.fn(async () => ({ ok: true, json: async () => ({}) })) });
    await generateFromJournal(sheetFor([{ html: blockPage('Traits: undead') }]), deps);
    expect(deps.notify.warn).not.toHaveBeenCalled();
    expect(deps.generateEncounter.mock.calls[0][0].prefill.traits).toEqual(['undead']);
  });

  it('works with no agent service configured when the block sets everything', async () => {
    const deps = withApi({ getSetting: vi.fn(() => '') });
    await generateFromJournal(sheetFor([{ html: blockPage(...FULL) }]), deps);
    expect(deps.generateEncounter.mock.calls[0][0].prefill.difficulty).toBe('severe');
    expect(deps.notify.warn).not.toHaveBeenCalled();
  });

  it('one combined notice lists every unusable part', async () => {
    const deps = withApi();
    await generateFromJournal(sheetFor([{ html: blockPage(...FULL, 'Traits: fluffy', 'Creatures: Dragon, Ghoul', 'Loot: Vorpal Sword', 'Foo: bar') }]), deps);
    const notices = deps.notify.warn.mock.calls.map((c) => c[0]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('BlockNotice');
    for (const part of ['Foo (unknown key)', 'fluffy', 'Dragon (creature not found)', 'Vorpal Sword (item not found)']) expect(notices[0]).toContain(part);
  });

  it('a marker with nothing readable is one notice and the existing flow runs', async () => {
    const deps = withApi();
    await generateFromJournal(sheetFor([{ html: `${LONG}<p>Encounter:</p><p>and then some long prose without a key value shape at all.</p>` }]), deps);
    expect(deps.notify.warn.mock.calls.map((c) => c[0])).toEqual(['PF2EDC.JournalEncounter.BlockEmpty']);
    expect(deps.fetchImpl).toHaveBeenCalledTimes(1);
    expect(deps.generateEncounter.mock.calls[0][0].prefill).toEqual({ traits: ['goblin'], excludeTraits: [], environments: ['cave'], boss: null, difficulty: 'low' });
  });

  it('an unavailable lookup keeps the block\'s parameters and lists its creatures and items as not found', async () => {
    const deps = withApi({ api: async () => { throw new Error('no api'); } });
    await generateFromJournal(sheetFor([{ html: blockPage(...FULL, 'Creatures: Ghoul', 'Loot: Torch') }]), deps);
    const arg = deps.generateEncounter.mock.calls[0][0];
    expect(arg.prefill).toMatchObject({ traits: ['undead'], difficulty: 'severe' });
    expect(arg.prefill.pins).toEqual([]);
    expect(deps.notify.warn.mock.calls[0][0]).toContain('Ghoul (creature not found)');
  });

  it('no block behaves exactly as before: no pins or loot keys in the prefill', async () => {
    const deps = withApi();
    await generateFromJournal(sheetFor([{ html: LONG }]), deps);
    expect(Object.keys(deps.generateEncounter.mock.calls[0][0].prefill).sort()).toEqual(['boss', 'difficulty', 'environments', 'excludeTraits', 'traits']);
  });
});
