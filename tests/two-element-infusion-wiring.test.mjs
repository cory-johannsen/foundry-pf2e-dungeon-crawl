// #2169: Two-Element Infusion through the REAL seams (getPendingAgentTurn entries -> vocabulary -> candidates; applyAgentDecision feat
// dispatch -> executor -> damage seam), plus the pure vocabulary/candidate builders and the source-scan of dungeon-combat.mjs (#2388).
// Only the Foundry document layer, the system's `game.pf2e.ElementalBlast` class and `DamageRoll` are faked: everything they do is
// UNVERIFIED LIVE (no two-element blast has ever run in the live world; see tests/helpers/two-element-fixture.mjs).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";
import { blastItem } from "./helpers/elemental-blast-fixture.mjs";
import { twoElementActor, fireLive, waterLive } from "./helpers/two-element-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const PAIR = "two-element-blast-fire-water-fire-cold-ranged-1-h0";
const PAIR_H1 = "two-element-blast-fire-water-fire-cold-ranged-1-h1";
class Targets extends Set { first() { return [...this].at(0) ?? null; } }
const tokenObject = (id) => ({ id, setTarget: vi.fn(function (state, opts = {}) { const t = game.user.targets; if (opts.releaseOthers) t.clear(); state ? t.add(this) : t.delete(this); }) });
class DamageRoll {
  constructor(formula) { this.formula = formula; this.instances = [...String(formula).matchAll(/\((\d+)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: Number(m[1]) })); }
  async evaluate() { this.total = this.instances.reduce((s, i) => s + i.total, 0); return this; }
}

function setup({ total = 9, outcome = "success", picks, foeGx = 4, weaknesses = [], resistances = [] } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  const log = [];
  const prior = tokenObject("prior");
  game.user.targets = new Targets([prior]);
  const foeToken = tokenObject("foe-tok");
  game.pf2e = { ElementalBlast: class {
    constructor(actor) { this.actor = actor; this.item = blastItem(); this.configs = [fireLive(), waterLive()]; }
    async attack(a) { log.push(["attack", a]); game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { degreeOfSuccess: outcome === "criticalSuccess" ? 3 : 2 }; }
    async damage(a) { log.push(["damage", a]); return { total, instances: [{ type: a.damageType }] }; }
  } };
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
  attacker.initiative = 17;
  const base = twoElementActor({ live: true });
  Object.assign(attacker.actor, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level: 6, getActiveTokens: () => [{}], getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) });
  attacker.actor.itemTypes.feat = base.itemTypes.feat;
  attacker.actor.itemTypes.action = base.itemTypes.action;
  attacker.actor.itemTypes.effect = base.itemTypes.effect;
  const foeC = makeCombatant({ id: "opp", gx: foeGx, gy: 0, disposition: 1 });
  Object.assign(foeC.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foeC.actor.attributes = { immunities: [], weaknesses, resistances, hp: { value: 20, max: 20 } };
  foeC.token.object = foeToken;
  const defaultPicks = [
    { type: "feat", slug: "two-element-infusion", targetId: null, rationale: "r" },
    { type: "feat", slug: PAIR, targetId: "opp", rationale: "r" },
    { type: "feat", slug: PAIR_H1, targetId: "opp", rationale: "r" },
    { type: "feat", slug: "elemental-blast-fire-fire-ranged-1", targetId: "opp", rationale: "r" },
  ];
  const combat = makeCombat(attacker, [foeC], { picks: picks ?? defaultPicks });
  combat.turns = [attacker, foeC];
  for (const c of [attacker, foeC]) c.parent = combat;
  attacker.actor.combat = combat;
  return { combat, attacker, foeC, log };
}
const ids = async (combat) => (await getPendingAgentTurn(combat)).candidates.map((c) => c.id);
beforeEach(() => { if (!process.env.DBG) vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); delete globalThis.CONFIG; });

describe("the pure builders", () => {
  const infusionEntry = { itemId: "tei1", slug: "two-element-infusion", name: "Two-Element Infusion", cost: 0, traits: ["infusion"], effectSummary: "free action" };
  const pairEntry = { itemId: "eb1", slug: PAIR, baseSlug: "two-element-blast", name: "Elemental Blast", cost: 1, targetId: "opp", traits: ["attack", "fire", "water"], elements: ["fire", "water"], damageTypes: ["fire", "cold"], oddHigher: 0, melee: false, rangeFeet: 60, preferred: true, effectSummary: "pair" };
  it("buildFeatVocabulary yields the two kinds with their fields", () => {
    const v = buildFeatVocabulary({ twoElementInfusionEntries: [infusionEntry], twoElementBlastEntries: [pairEntry] });
    expect(v.find((e) => e.kind === "twoElementInfusion")).toMatchObject({ itemId: "tei1", slug: "two-element-infusion", cost: 0, targetId: null });
    expect(v.find((e) => e.kind === "twoElementBlast")).toMatchObject({ slug: PAIR, baseSlug: "two-element-blast", targetId: "opp", elements: ["fire", "water"], damageTypes: ["fire", "cold"], oddHigher: 0, melee: false, rangeFeet: 60, preferred: true });
  });
  it("buildFeatCandidates gives distinct ids per variant and none without a matching opponent; the fields reach the candidate", () => {
    const v = buildFeatVocabulary({ twoElementInfusionEntries: [infusionEntry], twoElementBlastEntries: [pairEntry, { ...pairEntry, slug: PAIR_H1, oddHigher: 1, preferred: false }] });
    const picks = [{ type: "feat", slug: "two-element-infusion" }, { type: "feat", slug: PAIR, targetId: "opp" }, { type: "feat", slug: PAIR_H1, targetId: "opp" }];
    const out = buildFeatCandidates({ featVocabulary: v, picks, opponents: [{ id: "opp", name: "Foe" }] });
    expect(out.map((c) => c.id)).toEqual(["feat:tei1", `feat:eb1:opp:${PAIR}`, `feat:eb1:opp:${PAIR_H1}`]);
    expect(out[1]).toMatchObject({ kind: "twoElementBlast", slug: "two-element-blast", elements: ["fire", "water"], damageTypes: ["fire", "cold"], oddHigher: 0, melee: false, rangeFeet: 60, preferred: true, cost: 1 });
    expect(out[2].oddHigher).toBe(1);
    expect(buildFeatCandidates({ featVocabulary: v, picks, opponents: [{ id: "someone-else", name: "X" }] }).map((c) => c.id)).toEqual(["feat:tei1"]);
  });
});

describe("the real seams", () => {
  it("offers the infusion and the single blasts, not the pair blasts, until the infusion is used", async () => {
    const list = await ids(setup().combat);
    expect(list).toContain("feat:tei1");
    expect(list).toContain("feat:eb1:opp:elemental-blast-fire-fire-ranged-1");
    expect(list.some((i) => i.includes("two-element-blast"))).toBe(false);
  });
  it("the free action records the pending infusion, spends no action, and swaps the single blasts for the pair blasts", async () => {
    const s = setup();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    expect(turnState(s.combat)).toMatchObject({ actionsRemaining: 3, pendingInfusion: { slug: "two-element-infusion", setAtAction: 1 } });
    const list = await ids(s.combat);
    expect(list).toContain(`feat:eb1:opp:${PAIR}`);
    expect(list).not.toContain("feat:eb1:opp:elemental-blast-fire-fire-ranged-1");
    expect(list).not.toContain("feat:tei1");
  });
  it("the pair blast after the infusion: one attack, one base damage, a two-instance roll applied, the record consumed, 1 action and 1 MAP step spent", async () => {
    const s = setup({ total: 9 });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", `feat:eb1:opp:${PAIR_H1}`, "r");
    expect(s.log.map((l) => l[0])).toEqual(["attack", "damage"]);
    expect(s.log[0][1]).toEqual({ element: "water", damageType: "cold", melee: false, mapIncreases: 0 });
    expect(s.log[1][1]).toMatchObject({ element: "water", damageType: "cold", outcome: "success", actionCost: 1 });
    expect(s.foeC.actor.applyDamage).toHaveBeenCalledTimes(1);
    const roll = s.foeC.actor.applyDamage.mock.calls[0][0].damage;
    expect(roll.formula).toBe("(4)[fire],(5)[cold]");
    expect(roll.instances).toEqual([{ type: "fire", total: 4 }, { type: "cold", total: 5 }]);
    expect(turnState(s.combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 1, pendingInfusion: null });
    expect([...game.user.targets].map((t) => t.id)).toEqual(["prior"]);
  });
  it("a critical hit doubles each part of the split", async () => {
    const s = setup({ total: 9, outcome: "criticalSuccess" });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", `feat:eb1:opp:${PAIR}`, "r");
    expect(s.foeC.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("(10)[fire],(8)[cold]");
  });
  it("a combined blast that drops the enemy to 0 HP runs the defeat seam (the dispatcher's defeat step reached the executor)", async () => {
    const s = setup({ total: 9 });
    s.foeC.actor.applyDamage = vi.fn(async () => { s.foeC.actor.system.attributes.hp.value = 0; });
    s.foeC.toggleDefeated = vi.fn(async () => {});
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", `feat:eb1:opp:${PAIR}`, "r");
    expect(s.foeC.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.foeC.toggleDefeated).toHaveBeenCalledTimes(1);
  });
  it("any other action after the infusion drops it: nothing is gained and the single blasts return", async () => {
    const s = setup();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "endTurn", "r");
    expect(turnState(s.combat).pendingInfusion).toBeNull();
  });
  it("a pair blast that cannot start (out of range) spends nothing and keeps the pending infusion", async () => {
    const s = setup({ foeGx: 4 });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:tei1", "r");
    await getPendingAgentTurn(s.combat);
    s.foeC.token.x = 200 * 100; // far beyond both ranges by the time it runs
    await applyAgentDecision(s.combat, "atk", `feat:eb1:opp:${PAIR}`, "r");
    expect(s.log).toEqual([]);
    expect(turnState(s.combat)).toMatchObject({ actionsRemaining: 3, pendingInfusion: { slug: "two-element-infusion" } });
  });
});

describe("dungeon-combat.mjs keeps only the call-throughs (#2388)", () => {
  const src = readCombatSource().split("\n");
  const hits = src.filter((l) => /two-element|blastVocabulary|executeTwoElement|twoElement/.test(l));
  it("has one import, one entries spread and two dispatch lines, each a single line", () => {
    expect(hits.length).toBe(4);
    expect(hits.filter((l) => /^import /.test(l)).length).toBe(1);
    expect(hits.filter((l) => /\.\.\.blastVocabulary\(combatant\.actor, featTargetOpponents, turnState, gridDistanceFt(, \{ hiddenOpponents: hiddenFacts\.featTargets \})?\)/.test(l)).length).toBe(1);
    expect(hits.filter((l) => /candidate\.kind === "twoElementInfusion".*executeTwoElementInfusion\(/.test(l)).length).toBe(1);
    expect(hits.filter((l) => /candidate\.kind === "twoElementBlast".*executeTwoElementBlast\(/.test(l)).length).toBe(1);
  });
});

describe("the form-state kind map", () => {
  it("lists both kinds as 'other'", () => {
    const text = readFileSync(new URL("../scripts/form-state.mjs", import.meta.url), "utf8");
    expect(text).toMatch(/twoElementInfusion: "other"/);
    expect(text).toMatch(/twoElementBlast: "other"/);
  });
});
