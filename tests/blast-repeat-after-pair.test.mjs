// #4004: after the Two-Element Infusion's combined blast (1 action) a kineticist with actions left is offered a further Elemental Blast
// (PF2e RAW: 1 or 2 actions, no frequency, no per-turn limit; only the multiple attack penalty) and, when payable, the infusion again.
// Root cause: the turn's model picks are fetched once and refetched only for a vocabulary key never seen this turn (#2332). With the
// infusion pending the vocabulary is the pair blasts only, so the picks made then name no single blast; once the pair blast consumed the
// infusion the single blasts and the infusion were back in the vocabulary but already "offered", so the old picks were reused and the
// builder dropped them. These run the REAL loop, getPendingAgentTurn and applyAgentDecision; only the service fetches, the system's
// ElementalBlast class and DamageRoll are faked (the kineticist and its Two-Element Infusion item are the audited live shapes).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, runAgentDecisionLoop } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";
import { blastItem } from "./helpers/elemental-blast-fixture.mjs";
import { twoElementActor, fireLive, waterLive } from "./helpers/two-element-fixture.mjs";

const PAIR = "two-element-blast-fire-water-fire-cold-ranged-1-h0";
const PAIR2 = "two-element-blast-fire-water-fire-cold-ranged-2-h0";
const ONE = "feat:eb1:opp:elemental-blast-fire-fire-ranged-1";
const TWO = "feat:eb1:opp:elemental-blast-fire-fire-ranged-2";
class Targets extends Set { first() { return [...this].at(0) ?? null; } }
const tokenObject = (id) => ({ id, setTarget: vi.fn(function (state, opts = {}) { const t = game.user.targets; if (opts.releaseOthers) t.clear(); state ? t.add(this) : t.delete(this); }) });
class DamageRoll {
  constructor(f) { this.formula = f; this.instances = [...String(f).matchAll(/\((\d+)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: Number(m[1]) })); }
  async evaluate() { this.total = this.instances.reduce((s, i) => s + i.total, 0); return this; }
}

function setup({ actionsRemaining = 3 } = {}) {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "https://agent.example", agentServiceApiKey: "k" })[key] };
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  const attacks = [];
  game.user.targets = new Targets([tokenObject("prior")]);
  game.pf2e = { ElementalBlast: class {
    constructor(actor) { this.actor = actor; this.item = blastItem(); this.configs = [fireLive(), waterLive()]; }
    async attack(a) { attacks.push(a); game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } } }); return { degreeOfSuccess: 2 }; }
    async damage(a) { return { total: 9, instances: [{ type: a.damageType }] }; }
  } };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "fist" }))] });
  attacker.initiative = 17;
  const base = twoElementActor({ live: true });
  Object.assign(attacker.actor, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level: 6, getActiveTokens: () => [{}], getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) });
  attacker.actor.itemTypes.feat = base.itemTypes.feat;
  attacker.actor.itemTypes.action = base.itemTypes.action;
  attacker.actor.itemTypes.effect = base.itemTypes.effect;
  const foeC = makeCombatant({ id: "opp", gx: 4, gy: 0, disposition: 1 });
  Object.assign(foeC.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foeC.actor.attributes = { immunities: [], weaknesses: [], resistances: [], hp: { value: 200, max: 200 } };
  foeC.token.object = tokenObject("foe-tok");
  const combat = makeCombat(attacker, [foeC], { picks: null, actionsRemaining });
  combat.turns = [attacker, foeC];
  for (const c of [attacker, foeC]) c.parent = combat;
  attacker.actor.combat = combat;
  return { combat, attacker, foeC, attacks };
}

/** The candidates call picks every vocabulary entry it is shown (what the model can only do: pick from what it was shown); the decision call follows `script`. */
function services(script) {
  const shown = [];
  const decisions = [];
  const fetchCandidates = vi.fn(async ({ vocabulary }) => {
    shown.push(vocabulary.map((v) => v.slug));
    return { picks: vocabulary.map((v) => ({ type: v.type, slug: v.slug, targetId: v.targetId ?? null })), meta: {} };
  });
  const fetchDecision = vi.fn(async ({ context }) => {
    decisions.push(context.candidates.map((c) => c.id));
    return script.shift() ?? { candidateId: "endTurn", rationale: "done" };
  });
  return { shown, decisions, fetchCandidates, fetchDecision };
}
const run = (s, svc) => runAgentDecisionLoop(s.combat, s.attacker, { fetchCandidates: svc.fetchCandidates, fetchDecision: svc.fetchDecision, armTimeout: vi.fn() });
const pairThenStop = () => [{ candidateId: "feat:tei1", rationale: "r" }, { candidateId: `feat:eb1:opp:${PAIR}`, rationale: "r" }];

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "log").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); delete globalThis.CONFIG; });

describe("a further blast after the pair blast (#4004)", () => {
  it("after the infusion and a 1-action pair blast (2 actions left) the next decision offers the 1- and 2-action blasts and the infusion", async () => {
    const s = setup();
    const svc = services(pairThenStop());
    await run(s, svc);
    // decisions: 0 = first action, 1 = after the free infusion (pair blasts), 2 = after the pair blast
    const after = svc.decisions[2];
    expect(after).toEqual(expect.arrayContaining([ONE, TWO, "feat:tei1"]));
  });
  it("the further single blast is taken at the second-attack penalty (-5) and leaves a fourth decision with 1 action", async () => {
    const s = setup();
    const svc = services([...pairThenStop(), { candidateId: ONE, rationale: "r" }]);
    await run(s, svc);
    expect(s.attacks.map((a) => a.mapIncreases)).toEqual([0, 1]);
    expect(svc.decisions.length).toBe(4); // a fourth decision, with the 1 action the two blasts left (the script then ends the turn)
  });
  it("with 1 action left a 1-action blast (and the infusion) is offered, a 2-action blast is not", async () => {
    const s = setup();
    const svc = services([...pairThenStop(), { candidateId: ONE, rationale: "r" }]);
    await run(s, svc);
    const last = svc.decisions[3];
    expect(last).toContain(ONE);
    expect(last).toContain("feat:tei1");
    expect(last).not.toContain(TWO);
    expect(last.some((id) => id.includes(PAIR2))).toBe(false);
  });
  it("after the infusion the offered pair blast leaves the single blasts out (unchanged)", async () => {
    const s = setup();
    const svc = services(pairThenStop());
    await run(s, svc);
    expect(svc.decisions[1]).toContain(`feat:eb1:opp:${PAIR}`);
    expect(svc.decisions[1]).not.toContain(ONE);
  });
  it("the first decision is unchanged: the single blasts and the infusion, no pair blast", async () => {
    const s = setup();
    const svc = services([]);
    await run(s, svc);
    expect(svc.decisions[0]).toEqual(expect.arrayContaining([ONE, TWO, "feat:tei1"]));
    expect(svc.decisions[0].some((id) => id.includes("two-element-blast"))).toBe(false);
  });
  it("with no actions left nothing is offered (the turn ends)", async () => {
    const s = setup({ actionsRemaining: 1 });
    const svc = services(pairThenStop());
    await run(s, svc);
    expect(turnState(s.combat)).toMatchObject({ actionsRemaining: 0 });
    expect(svc.decisions.length).toBe(2); // the free infusion, the pair blast; no decision with 0 actions
  });
  it("a different action taken with the infusion pending (a wasted infusion) also brings the blasts back to the picks", async () => {
    const s = setup();
    const svc = services([{ candidateId: "feat:tei1", rationale: "r" }, { candidateId: "stride:approach:opp", rationale: "r" }]);
    await run(s, svc);
    expect(svc.decisions[2]).toEqual(expect.arrayContaining([ONE, "feat:tei1"]));
  });
});
