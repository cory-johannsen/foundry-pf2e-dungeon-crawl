// tests/willing-signal.test.mjs
// #3244: the GM-set "willing" flag, its API call, its token-HUD toggle and the combat-end clear.
//
// LIVE SHAPE: UNVERIFIED LIVE (Task 1 Step 1 could not be read: the open scene had no tokens). Foundry v14
// semantics are assumed: for an UNLINKED token `token.actor` is the token's synthetic actor (isToken true, its own
// flags); for a LINKED token it is the base actor; `setFlag` on `token.actor` writes to that actor. Both shapes are
// tested below with fixtures. The ops-verifier checks where the HUD toggle's write lands.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { WILLING_FLAG, isWilling, setWilling, handleWillingHud, clearWillingAtCombatEnd, registerWillingHooks } from '../scripts/willing-signal.mjs';

const MODULE = 'pf2e-dungeon-crawl';

/** A live-shaped actor: getFlag/setFlag/unsetFlag over its own flag store. */
function actor(flags = {}, { isToken = false, failUpdate = false } = {}) {
  const store = { ...flags };
  return {
    isToken,
    flags: { [MODULE]: store },
    getFlag: (scope, key) => (scope === MODULE ? store[key] : undefined),
    setFlag: vi.fn(async (scope, key, v) => { if (failUpdate) throw new Error('boom'); store[key] = v; }),
    unsetFlag: vi.fn(async (scope, key) => { if (failUpdate) throw new Error('boom'); delete store[key]; }),
  };
}
const tokenOf = (a, id = 't') => ({ id, actor: a });

describe('isWilling', () => {
  it('is true only for exactly true', () => {
    expect(isWilling(actor({ [WILLING_FLAG]: true }))).toBe(true);
    for (const v of [false, undefined, 'true', 1, null]) expect(isWilling(actor({ [WILLING_FLAG]: v })), String(v)).toBe(false);
  });
  it('is false for a missing actor and for an actor whose flag read throws or is missing', () => {
    expect(isWilling(null)).toBe(false);
    expect(isWilling(undefined)).toBe(false);
    expect(isWilling({})).toBe(false);
    expect(isWilling({ getFlag: () => { throw new Error('x'); } })).toBe(false);
  });
  it('the flag key is "willing"', () => expect(WILLING_FLAG).toBe('willing'));
});

describe('setWilling', () => {
  it('a GM sets and clears the flag on token.actor and returns true', async () => {
    const a = actor();
    expect(await setWilling(tokenOf(a), true, { isGM: () => true })).toBe(true);
    expect(isWilling(a)).toBe(true);
    expect(await setWilling(tokenOf(a), false, { isGM: () => true })).toBe(true);
    expect(isWilling(a)).toBe(false);
  });
  it('a non-GM does nothing and returns false', async () => {
    const a = actor();
    expect(await setWilling(tokenOf(a), true, { isGM: () => false })).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
    expect(isWilling(a)).toBe(false);
  });
  it('false for a missing token/actor or a failing write (logged, never thrown)', async () => {
    const log = { error: vi.fn() };
    expect(await setWilling(null, true, { isGM: () => true, log })).toBe(false);
    expect(await setWilling({ id: 'x' }, true, { isGM: () => true, log })).toBe(false);
    expect(await setWilling(tokenOf(actor({}, { failUpdate: true })), true, { isGM: () => true, log })).toBe(false);
    expect(log.error).toHaveBeenCalled();
  });
  it('unlinked tokens of one base actor resolve per token: only the flagged one is willing', async () => {
    const base = actor();
    const synthA = actor({}, { isToken: true });
    const synthB = actor({}, { isToken: true });
    await setWilling(tokenOf(synthA, 'a'), true, { isGM: () => true });
    expect(isWilling(synthA)).toBe(true);
    expect(isWilling(synthB)).toBe(false);
    expect(isWilling(base)).toBe(false);
  });
  it('a linked token writes the base actor (token.actor is the base)', async () => {
    const base = actor();
    await setWilling(tokenOf(base, 'linked'), true, { isGM: () => true });
    expect(isWilling(base)).toBe(true);
  });
  it('accepts a TokenDocument-shaped argument and reads the game user by default', async () => {
    globalThis.game = { user: { isGM: true } };
    const a = actor();
    expect(await setWilling({ document: undefined, actor: a }, true)).toBe(true);
    globalThis.game = { user: { isGM: false } };
    expect(await setWilling({ actor: a }, false)).toBe(false);
    delete globalThis.game;
  });
});

describe('handleWillingHud', () => {
  function fakeHud() {
    const children = [];
    const col = { append(el) { children.push(el); } };
    const root = {
      querySelector(sel) {
        if (sel === '.col.right') return col;
        if (sel === 'button[data-action="pf2edc-willing-toggle"]') return children[children.length - 1] ?? null;
        return null;
      },
    };
    return { root, children };
  }
  beforeEach(() => {
    globalThis.document = {
      createElement: () => {
        const el = { dataset: {}, attrs: {}, listeners: {}, classList: { toggle() {} }, remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute(k, v) { el.attrs[k] = v; } };
        return el;
      },
    };
    globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k } };
  });
  const appFor = (a) => ({ object: { document: { id: 'tok', actor: a } } });

  it('adds one button for a GM, labelled, aria-pressed matching the flag', () => {
    const { root, children } = fakeHud();
    handleWillingHud(appFor(actor({ [WILLING_FLAG]: true })), root, { run: vi.fn() });
    expect(children).toHaveLength(1);
    expect(children[0].attrs['aria-pressed']).toBe('true');
    expect(children[0].attrs['aria-label']).toBe('PF2EDC.Willing.ToggleButton');
    const off = fakeHud();
    handleWillingHud(appFor(actor()), off.root, { run: vi.fn() });
    expect(off.children[0].attrs['aria-pressed']).toBe('false');
  });
  it('adds none for a player or a token with no actor', () => {
    globalThis.game.user.isGM = false;
    let h = fakeHud();
    handleWillingHud(appFor(actor()), h.root, { run: vi.fn() });
    expect(h.children).toHaveLength(0);
    globalThis.game.user.isGM = true;
    h = fakeHud();
    handleWillingHud(appFor(null), h.root, { run: vi.fn() });
    expect(h.children).toHaveLength(0);
  });
  it('removes a stale button before re-adding (no duplicates on re-render)', () => {
    const { root, children } = fakeHud();
    handleWillingHud(appFor(actor()), root, { run: vi.fn() });
    handleWillingHud(appFor(actor()), root, { run: vi.fn() });
    expect(children[0].removed).toBe(true);
    expect(children).toHaveLength(2);
  });
  it('clicking runs with the opposite of the current value', () => {
    const run = vi.fn();
    let h = fakeHud();
    handleWillingHud(appFor(actor()), h.root, { run });
    h.children[0].listeners.click({ preventDefault() {} });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tok' }), true);
    h = fakeHud();
    handleWillingHud(appFor(actor({ [WILLING_FLAG]: true })), h.root, { run });
    h.children[0].listeners.click({ preventDefault() {} });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tok' }), false);
  });
  it('the default run calls setWilling (writes the token actor flag)', async () => {
    const a = actor();
    const { root, children } = fakeHud();
    handleWillingHud(appFor(a), root);
    children[0].listeners.click({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(isWilling(a)).toBe(true);
  });
  it('accepts an array-like (jQuery) element too and never throws', () => {
    const { root, children } = fakeHud();
    expect(() => handleWillingHud(appFor(actor()), [root], { run: vi.fn() })).not.toThrow();
    expect(children).toHaveLength(1);
    expect(() => handleWillingHud(null, null)).not.toThrow();
  });
});

describe('clearWillingAtCombatEnd', () => {
  const moduleCombat = (combatants = [], tokens = []) => ({
    flags: { [MODULE]: { dungeonSlot: 1 } },
    combatants,
    scene: { tokens },
  });
  const deps = (over = {}) => ({ isModuleCombat: (c) => !!c.flags?.[MODULE], isActiveGm: () => true, log: { error: vi.fn() }, ...over });

  it('clears flagged combatant actors and scene-token actors, skips others, counts them', async () => {
    const pc = actor({ [WILLING_FLAG]: true });
    const synth = actor({ [WILLING_FLAG]: true }, { isToken: true });
    const plain = actor();
    const combat = moduleCombat([{ actor: pc }, { actor: plain }], [tokenOf(synth, 's'), tokenOf(plain, 'p')]);
    expect(await clearWillingAtCombatEnd(combat, deps())).toBe(2);
    expect(isWilling(pc)).toBe(false);
    expect(isWilling(synth)).toBe(false);
    expect(plain.unsetFlag).not.toHaveBeenCalled();
  });
  it('clears a flagged scene actor that was NOT a combatant of this combat', async () => {
    const bystander = actor({ [WILLING_FLAG]: true });
    expect(await clearWillingAtCombatEnd(moduleCombat([], [tokenOf(bystander)]), deps())).toBe(1);
    expect(isWilling(bystander)).toBe(false);
  });
  it('an actor reachable twice is cleared once', async () => {
    const a = actor({ [WILLING_FLAG]: true });
    expect(await clearWillingAtCombatEnd(moduleCombat([{ actor: a }], [tokenOf(a)]), deps())).toBe(1);
    expect(a.unsetFlag).toHaveBeenCalledTimes(1);
  });
  it('ignores a non-module combat and does nothing on a non-active-GM client', async () => {
    const a = actor({ [WILLING_FLAG]: true });
    expect(await clearWillingAtCombatEnd({ flags: {}, combatants: [{ actor: a }], scene: { tokens: [] } }, deps())).toBe(0);
    expect(await clearWillingAtCombatEnd(moduleCombat([{ actor: a }]), deps({ isActiveGm: () => false }))).toBe(0);
    expect(isWilling(a)).toBe(true);
  });
  it('survives a failing update on one actor and clears the rest', async () => {
    const bad = actor({ [WILLING_FLAG]: true }, { failUpdate: true });
    const good = actor({ [WILLING_FLAG]: true });
    const d = deps();
    expect(await clearWillingAtCombatEnd(moduleCombat([{ actor: bad }, { actor: good }]), d)).toBe(1);
    expect(isWilling(good)).toBe(false);
    expect(d.log.error).toHaveBeenCalled();
  });
  it('never throws on a combat with no scene or combatants', async () => {
    expect(await clearWillingAtCombatEnd(null, deps())).toBe(0);
    expect(await clearWillingAtCombatEnd({ flags: { [MODULE]: {} } }, deps())).toBe(0);
  });
});

describe('registerWillingHooks', () => {
  it('registers renderTokenHUD and deleteCombat', () => {
    const on = vi.fn();
    registerWillingHooks({ on }, { isModuleCombat: () => true, isActiveGm: () => true });
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(['deleteCombat', 'renderTokenHUD']);
  });
  it('the deleteCombat hook clears the flag', async () => {
    const hooks = {};
    registerWillingHooks({ on: (n, f) => { hooks[n] = f; } }, { isModuleCombat: () => true, isActiveGm: () => true });
    const a = actor({ [WILLING_FLAG]: true });
    await hooks.deleteCombat({ combatants: [{ actor: a }], scene: { tokens: [] } });
    expect(isWilling(a)).toBe(false);
  });
});

describe('module.mjs wiring (source pin)', () => {
  const src = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
  it('registers the hooks with the combat predicate and the active-GM check', () => {
    expect(src).toMatch(/registerWillingHooks\(Hooks, \{ isModuleCombat, isActiveGm: isActiveGmClient \}\)/);
  });
  it('exposes setWilling on the module api', () => {
    expect(src).toMatch(/setWilling: \(token, value\) => setWilling\(token, value\)/);
  });
  it('the HUD label key exists in lang/en.json', () => {
    const lang = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8'));
    expect(typeof lang['PF2EDC.Willing.ToggleButton']).toBe('string');
  });
});
