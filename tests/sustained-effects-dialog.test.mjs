import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  sustainedFormHtml, readAllyForm, applyAllyCap, dismissSustained, saveTrustedAllies, openSustainedEffectsDialog, sustainedEffectsMenuItem,
} from '../scripts/sustained-effects-dialog.mjs';
import { readSustaining } from '../scripts/sustained-effects.mjs';
import { flagActor } from './helpers/flag-actor.mjs';

const markEntry = (over = {}) => ({
  abilityName: 'Mark Target', actionName: 'Sustain', abilitySlug: 'mark-target', combatId: 'c1', sourceCombatantId: 'v',
  targets: [{ id: 't1', effectId: 'e1' }, { id: 't2', effectId: 'e2' }], roundsSustained: 2, maxRounds: null,
  repeatsWithoutSave: false, until: null, dismissible: true, allyDesignation: { max: 2 }, trustedAllies: ['a1'], ...over,
});
const sourceOf = (entry, extra = {}) => ({ id: 'v', name: 'Venator', actor: flagActor({ sustaining: { 'mark-target': entry } }), ...extra });
const allies = [{ tokenId: 'a1', name: 'Ally <One>' }, { tokenId: 'a2', name: 'Ally Two' }, { tokenId: 'a3', name: 'Ally Three' }];
const labels = { dismiss: 'Dismiss', allies: 'Allies', targets: 'Targets', rounds: 'Rounds', allyCap: 'cap' };

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, '&lt;').replace(/>/g, '&gt;') } };
  globalThis.game = { i18n: { localize: (k) => k } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('sustainedFormHtml (#1624 #1625)', () => {
  const html = (entry, extra = {}) => sustainedFormHtml({ entries: { 'mark-target': entry }, alliesOf: () => allies, names: { t1: 'Orc', t2: 'Troll' }, labels, ...extra });
  it('shows Dismiss only for a dismissible record', () => {
    expect(html(markEntry())).toContain('data-dismiss="mark-target"');
    expect(html(markEntry({ dismissible: false }))).not.toContain('data-dismiss');
  });
  it('shows the ally checklist only with allyDesignation', () => {
    expect(html(markEntry())).toContain('data-ally="a2"');
    expect(html(markEntry({ allyDesignation: undefined }))).not.toContain('data-ally');
  });
  it('pre-checks the current trusted allies, shows targets, rounds and counter', () => {
    const out = html(markEntry());
    expect(out).toMatch(/data-ally="a1" checked/);
    expect(out).not.toMatch(/data-ally="a2" checked/);
    expect(out).toContain('Orc, Troll');
    expect(out).toContain('2/-');
    expect(out).toContain('1/2');
  });
  it('disables unchecked boxes at the cap', () => {
    const out = html(markEntry({ trustedAllies: ['a1', 'a2'] }));
    expect(out).toMatch(/data-ally="a3" disabled/);
    expect(out).not.toMatch(/data-ally="a1"[^>]*disabled/);
    expect(html(markEntry())).not.toMatch(/data-ally="a2"[^>]*disabled/);
  });
  it('escapes names', () => {
    expect(html(markEntry())).toContain('Ally &lt;One&gt;');
  });
});

describe('readAllyForm / applyAllyCap', () => {
  const box = (id, checked) => ({ dataset: { ally: id }, checked, disabled: false, title: '' });
  it('returns checked ids in order', () => {
    const root = { querySelectorAll: () => [box('a1', true), box('a2', false), box('a3', true)] };
    expect(readAllyForm(root, 'mark-target')).toEqual(['a1', 'a3']);
  });
  it('disables further boxes at the cap and updates the counter', () => {
    const boxes = [box('a1', true), box('a2', true), box('a3', false)];
    const count = { textContent: '' };
    const fs = { dataset: { max: '2' }, querySelectorAll: () => boxes, querySelector: () => count };
    applyAllyCap({ querySelectorAll: () => [fs] }, labels);
    expect(boxes.map((b) => b.disabled)).toEqual([false, false, true]);
    expect(count.textContent).toBe('2/2');
  });
});

describe('dismissSustained (#1624)', () => {
  const mk = (over = {}) => ({
    targetOf: vi.fn((id) => ({ id, name: id })),
    removeMark: vi.fn(async () => {}),
    whisper: vi.fn(async () => {}),
    ...over,
  });
  it('removes every target mark, clears the record, whispers once', async () => {
    const src = sourceOf(markEntry());
    const deps = mk();
    const res = await dismissSustained(src, 'mark-target', deps);
    expect(res).toEqual({ ok: true, removed: 2 });
    expect(deps.removeMark).toHaveBeenCalledTimes(2);
    expect(readSustaining(src.actor)['mark-target']).toBeUndefined();
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toContain('dismissed Mark Target (2 marks)');
  });
  it('works when every target is still hostile and alive (no AI check)', async () => {
    const deps = mk();
    expect((await dismissSustained(sourceOf(markEntry()), 'mark-target', deps)).ok).toBe(true);
  });
  it('continues past a target whose effect is gone', async () => {
    const src = sourceOf(markEntry());
    const deps = mk({ removeMark: vi.fn(async (t) => { if (t.id === 't1') throw new Error('gone'); }) });
    const res = await dismissSustained(src, 'mark-target', deps);
    expect(res.ok).toBe(true);
    expect(deps.removeMark).toHaveBeenCalledTimes(2);
    expect(readSustaining(src.actor)['mark-target']).toBeUndefined();
  });
  it('returns ok:false for a missing record and when deps throw', async () => {
    expect((await dismissSustained(sourceOf(markEntry()), 'nope', mk())).ok).toBe(false);
    const bad = mk({ whisper: vi.fn(async () => { throw new Error('x'); }), targetOf: () => { throw new Error('boom'); } });
    await expect(dismissSustained(sourceOf(markEntry()), 'mark-target', bad)).resolves.toBeTypeOf('object');
    expect(await dismissSustained(null, 'mark-target', mk())).toEqual({ ok: false, removed: 0 });
  });
  it('a defeated source still dismisses', async () => {
    const src = sourceOf(markEntry(), { isDefeated: true });
    expect((await dismissSustained(src, 'mark-target', mk())).ok).toBe(true);
  });
});

describe('saveTrustedAllies (#1625)', () => {
  const mk = (over = {}) => ({
    targetOf: vi.fn((id) => ({ id, name: id })),
    extendMark: vi.fn(async () => {}),
    alliesOf: () => allies,
    whisper: vi.fn(async () => {}),
    ...over,
  });
  it('rebuilds each live target once with the capped, validated list and writes trustedAllies', async () => {
    const src = sourceOf(markEntry());
    const deps = mk();
    const res = await saveTrustedAllies(src, 'mark-target', ['a2', 'zzz', 'a3', 'a1'], deps);
    expect(res).toEqual({ ok: true, rebuilt: 2, skipped: 0 });
    expect(deps.extendMark).toHaveBeenCalledTimes(2);
    expect(deps.extendMark.mock.calls[0][3]).toEqual(['a2', 'a3']);
    const saved = readSustaining(src.actor)['mark-target'];
    expect(saved.trustedAllies).toEqual(['a2', 'a3']);
    expect(saved.roundsSustained).toBe(2);
    expect(saved.targets).toEqual(markEntry().targets);
  });
  it('skips a vanished mark with a whisper but still writes the record', async () => {
    const src = sourceOf(markEntry());
    const deps = mk({ extendMark: vi.fn(async (t) => { if (t.id === 't1') throw new Error('the mark effect is gone'); }) });
    const res = await saveTrustedAllies(src, 'mark-target', ['a2'], deps);
    expect(res).toEqual({ ok: true, rebuilt: 1, skipped: 1 });
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(readSustaining(src.actor)['mark-target'].trustedAllies).toEqual(['a2']);
  });
  it('with no live targets writes the list and rebuilds nothing', async () => {
    const src = sourceOf(markEntry());
    const deps = mk({ targetOf: () => null });
    const res = await saveTrustedAllies(src, 'mark-target', ['a2'], deps);
    expect(res).toEqual({ ok: true, rebuilt: 0, skipped: 0 });
    expect(deps.extendMark).not.toHaveBeenCalled();
    expect(readSustaining(src.actor)['mark-target'].trustedAllies).toEqual(['a2']);
  });
  it('unchecking all yields [] and still runs extendMark to strip the rules', async () => {
    const src = sourceOf(markEntry());
    const deps = mk();
    await saveTrustedAllies(src, 'mark-target', [], deps);
    expect(deps.extendMark).toHaveBeenCalledTimes(2);
    expect(deps.extendMark.mock.calls[0][3]).toEqual([]);
    expect(readSustaining(src.actor)['mark-target'].trustedAllies).toEqual([]);
  });
  it('drops a trusted ally that left the combat', async () => {
    const src = sourceOf(markEntry({ trustedAllies: ['gone'] }));
    await saveTrustedAllies(src, 'mark-target', ['gone', 'a2'], mk());
    expect(readSustaining(src.actor)['mark-target'].trustedAllies).toEqual(['a2']);
  });
  it('swallows thrown deps and returns ok:false', async () => {
    const src = sourceOf(markEntry());
    const deps = mk({ alliesOf: () => { throw new Error('boom'); } });
    expect((await saveTrustedAllies(src, 'mark-target', ['a2'], deps)).ok).toBe(false);
    expect((await saveTrustedAllies(src, 'nope', ['a2'], mk())).ok).toBe(false);
  });
  it('a defeated source can still be edited', async () => {
    const src = sourceOf(markEntry(), { isDefeated: true });
    expect((await saveTrustedAllies(src, 'mark-target', ['a2'], mk())).ok).toBe(true);
  });
});

describe('openSustainedEffectsDialog', () => {
  it('opens one dialog with the form for a source with a record, none without', async () => {
    const render = vi.fn(async () => null);
    const deps = { targetOf: () => ({ name: 'Orc' }), alliesOf: () => allies, render, isSeat: () => false };
    await openSustainedEffectsDialog(sourceOf(markEntry()), deps);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][0].content).toContain('data-dismiss="mark-target"');
    await openSustainedEffectsDialog({ id: 'x', actor: flagActor({}) }, deps);
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe('sustainedEffectsMenuItem (#1624 #1625 #1628)', () => {
  const li = { dataset: { combatantId: 'v' } };
  const gameWith = (combatant, isGM = true) => ({ user: { isGM }, combat: { combatants: { get: (id) => (id === 'v' ? combatant : undefined) } } });
  it('condition is true for a GM and a combatant with a record', () => {
    const item = sustainedEffectsMenuItem({ getGame: () => gameWith(sourceOf(markEntry())) });
    expect(item.condition(li)).toBe(true);
  });
  it('condition is false for a non-GM', () => {
    expect(sustainedEffectsMenuItem({ getGame: () => gameWith(sourceOf(markEntry()), false) }).condition(li)).toBe(false);
  });
  it('condition is false with {} or no record', () => {
    expect(sustainedEffectsMenuItem({ getGame: () => gameWith({ id: 'v', actor: flagActor({ sustaining: {} }) }) }).condition(li)).toBe(false);
    expect(sustainedEffectsMenuItem({ getGame: () => gameWith({ id: 'v', actor: flagActor({}) }) }).condition(li)).toBe(false);
  });
  it('condition is true for a defeated combatant with a record', () => {
    const item = sustainedEffectsMenuItem({ getGame: () => gameWith(sourceOf(markEntry(), { isDefeated: true })) });
    expect(item.condition(li)).toBe(true);
  });
  it('callback opens the dialog once for that combatant', async () => {
    const render = vi.fn(async () => null);
    const src = sourceOf(markEntry());
    const item = sustainedEffectsMenuItem({ getGame: () => gameWith(src), getDeps: () => ({ alliesOf: () => allies, render, isSeat: () => false }) });
    await item.callback(li);
    expect(render).toHaveBeenCalledTimes(1);
  });
  it('callback does nothing for a non-GM', async () => {
    const render = vi.fn(async () => null);
    const item = sustainedEffectsMenuItem({ getGame: () => gameWith(sourceOf(markEntry()), false), getDeps: () => ({ render, isSeat: () => false }) });
    await item.callback(li);
    expect(render).not.toHaveBeenCalled();
  });
});
