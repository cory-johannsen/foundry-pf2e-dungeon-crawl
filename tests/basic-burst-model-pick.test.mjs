// tests/cloak-of-high-tide-burst.test.mjs
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { validateBasicBurstTable, basicBurstEntryFor, setBasicBurstTable, entryForMode, modeApplies } from '../scripts/npc-basic-burst.mjs';
import { basicBurstEntries, executeBasicBurst } from '../scripts/npc-basic-burst-execute.mjs';
import { CLOAK_OPTION } from '../scripts/cloak-of-high-tide.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

// #3729: Tine and Tide reads the Cloak of High Tide state: a 15-foot cone or 5-foot burst (within 100 feet) while the cloak is inactive, a 30-foot cone or
// 10-foot burst while it is active (pf2e 8.7.2, Tide Giant, pathfinder-monster-core-2). Each mode carries `when: { cloak: boolean }`. The state is read from
// the live shape, `actor.rollOptions.all` (a plain record, the key present only while on).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const data = checkPf2eDataDir();
const PACK = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/tide-giant.json`, 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const { entries: TABLE, problems: TABLE_PROBLEMS } = validateBasicBurstTable(RAW);
const packItem = (name) => structuredClone(PACK.items.find((i) => i.name === name));
const dmg = [{ formula: '9d8', type: 'bludgeoning' }];
const base = () => ({ name: 'X', descriptionHash: '0123456789abcd', save: { type: 'reflex', dc: 33 } });
const CONE = { shape: 'cone', size: [{ feet: 15 }], damage: dmg };
const BURST = { shape: 'burst', rangeFeet: 100, size: [{ feet: 5 }], damage: dmg };
const row = (modes) => ({ ...base(), modes });
const check = (r) => validateBasicBurstTable({ entries: [r] });

// ---- the offer and the execution ----
const G = 100;
const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G) * 5;
let created, saves, coneCalls;
beforeEach(() => {
  setBasicBurstTable(TABLE);
  created = []; saves = []; coneCalls = [];
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; created.push(f); } async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10; return this; } async toMessage() {} }] } };
  globalThis.game = { pf2e: { Modifier: class {} } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.CONFIG; delete globalThis.game; });

const mk = (id, gx, gy) => ({ id, name: id, isDefeated: false, actor: { id, name: id, type: 'npc', system: { traits: { value: ['humanoid'] } }, saves: { reflex: {}, fortitude: {}, will: {} } }, token: { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, disposition: 0 } });
function arena({ foes, on = false }) {
  const item = { ...packItem('Tine and Tide'), id: 'tine', slug: 'tine-and-tide', uuid: 'Actor.user.Item.tine', toMessage: vi.fn(async () => {}) };
  const user = mk('user', 0, 0);
  user.actor.items = [item];
  user.actor.rollOptions = { all: on ? { [CLOAK_OPTION]: true } : {} };
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy));
  const combat = { id: 'cb', round: 3, scene: { grid: { size: G, distance: 5 }, environment: { darknessLevel: 0 }, lights: [], tokens: [], regions: [] }, combatants: [user, ...foeCs], getFlag: () => undefined };
  const core = {
    combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => []), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
    computeAreaPlacements: vi.fn(async (_c, centers, foes2, _a, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius).map((f) => ({ id: f.id, name: f.name })), affectedAllies: [] }))),
    computeConePlacements: vi.fn(async (_c, _tok, foes2, feet) => { coneCalls.push(feet); return foes2.map((f) => ({ centerType: 'opponent', centerId: f.id, affected: foes2.filter((g) => feetBetween(user.token, g.token) <= feet).map((g) => ({ id: g.id, name: g.name })), affectedAllies: [] })); }),
    rollSaveWithReactions: vi.fn(async (_c, _caster, victim, type, dc, opts) => { saves.push({ victim: victim.id, type, dc, area: opts?.area }); return 'failure'; }),
    saveAreaFor: vi.fn((_c, _caster, shape) => ({ shape })),
    applyBasicSaveDamage: vi.fn(async () => {}),
    actionItemSlug: (i) => i.slug, featGatingTraits: () => [],
    isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(), whisperGmContent: vi.fn(), strideByPosture: vi.fn(), applyDegree: vi.fn(),
  };
  return { combat, user, item, core };
}
const offers = (w) => basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);


// #3877: the executor's candidate is what buildNpcSelfVocabulary + buildNpcSelfCandidates keep of the raw offer entry (two whitelists), not the raw entry.
// modeIndex (which alternative area) and damageActions (which action count's damage) must survive both, and the mode is part of the candidate id so
// the alternatives of one ability and target stay separate candidates.
const live = async (w, pickTarget, picks = null) => {
  const raw = await offers(w);
  const vocab = buildNpcSelfVocabulary({ npcSelfEntries: raw });
  const cands = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: picks ?? [{ type: 'npcSelf', slug: 'tine-and-tide', targetId: pickTarget }] });
  return { raw, vocab, cands };
};
describe('Tine and Tide through the REAL projection (the live candidate shape)', () => {
  it('cloak OFF: both modes survive as separate candidates (modes 0 and 1)', async () => {
    const { vocab, cands } = await live(arena({ foes: { e1: [3, 0] }, on: false }), 'e1');
    expect(vocab.map((v) => v.modeIndex)).toEqual([0, 1]);
    expect(cands.map((c) => c.modeIndex)).toEqual([0, 1]);
    expect(new Set(cands.map((c) => c.id)).size).toBe(2);
  });
  it('cloak ON: both cloak modes survive (modes 2 and 3) and each performs its own area', async () => {
    const w = arena({ foes: { e1: [3, 0] }, on: true });
    const { cands } = await live(w, 'e1');
    expect(cands.map((c) => c.modeIndex)).toEqual([2, 3]);
    expect((await executeBasicBurst(w.combat, w.user, w.item, cands[0], w.core)).text).toMatch(/30-foot cone/);
    expect((await executeBasicBurst(w.combat, w.user, w.item, cands[1], w.core)).text).toMatch(/10-foot burst/);
  });
  it('cloak OFF: the burst candidate (mode 1) performs the 5-foot burst, not mode 0', async () => {
    const w = arena({ foes: { e1: [3, 0] }, on: false });
    const { cands } = await live(w, 'e1');
    const r = await executeBasicBurst(w.combat, w.user, w.item, cands[1], w.core);
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/5-foot burst/);
  });
});

describe('the builders carry the burst fields (a damage-by-actions entry)', () => {
  const entry = { itemId: 'i', slug: 'rain', name: 'Rain', family: 'basicBurst', cost: 2, targetId: 'f1', centerId: 'f1', affectedIds: ['f1'], modeIndex: 1, damageActions: 2, traits: [], summary: 's' };
  const other = { ...entry, damageActions: 3, cost: 3 };
  it('the vocabulary and the candidate keep modeIndex and damageActions, and two action counts stay two candidates', () => {
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [entry, other] });
    expect(vocab.map((v) => [v.modeIndex, v.damageActions])).toEqual([[1, 2], [1, 3]]);
    const cands = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'rain', targetId: 'f1' }] });
    expect(cands.map((c) => [c.modeIndex, c.damageActions])).toEqual([[1, 2], [1, 3]]);
    expect(new Set(cands.map((c) => c.id)).size).toBe(2);
  });
  it('an entry with neither field is unchanged (no stray keys, the same id as before)', () => {
    const plain = { itemId: 'i', slug: 'x', name: 'X', family: 'selfBuff', cost: 1, targetId: null, traits: [], summary: 's' };
    const [v] = buildNpcSelfVocabulary({ npcSelfEntries: [plain] });
    expect('modeIndex' in v || 'damageActions' in v).toBe(false);
    const [c] = buildNpcSelfCandidates({ npcSelfVocabulary: [v], picks: [{ type: 'npcSelf', slug: 'x', targetId: null }] });
    expect(c.id).toBe('npcSelf:i');
    expect('modeIndex' in c || 'damageActions' in c).toBe(false);
  });
});
