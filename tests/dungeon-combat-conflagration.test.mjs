/**
 * #2168: Walk Through the Conflagration through the real entries -- the reviewed allowlist entry and its text pin, the audit row,
 * the vocabulary entries (computeConflagrationEntries via getPendingAgentTurn), the executor (applyAgentDecision: the real displace
 * move and the whorl), and the AI turn card (recordAgentAction). The feat is the real pf2e 8.7.2 pack item; stubs only for the
 * Foundry document layer, each branch in the plain AND the live shape.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { classifyImpulseState, IMPULSE_STATE_REASONS } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { computeTargetedActionVocabularyEntries, applyAgentDecision, getPendingAgentTurn, computeKineticAuraEntries } from "../scripts/dungeon-combat.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { computeConflagrationEntries, executeConflagrationFeat } from "../scripts/conflagration-walk-feat.mjs";
import { shapedUnlocks, resetShapedUnlocks } from "../scripts/kinetic-aura-unlock.mjs";
import { CONFLAGRATION_HASH } from "../scripts/conflagration-walk.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { spellAreaRegion } from "./helpers/reaction-wiring-stubs.mjs";

const data = checkPf2eDataDir();
const FEAT_FILE = `${data.packsDir}/feats/class/kineticist/level-14/walk-through-the-conflagration.json`;
const realFeat = () => JSON.parse(readFileSync(FEAT_FILE, "utf8"));
const REQUIRES = [{ type: "auraActive" }, { type: "elementIs", element: "fire" }];
const SLUG = "walk-through-the-conflagration";

function featItem(over = {}) {
  const doc = realFeat();
  const sys = doc.system;
  return {
    id: "cf1", type: "feat", slug: SLUG, name: doc.name, uuid: "Actor.k.Item.cf1", img: "x.webp",
    traits: new Set(sys.traits.value), // live: a Set beside system.traits.value, an Array
    system: {
      slug: SLUG, actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value },
      frequency: null, selfEffect: null, rules: [], description: { value: over.description ?? sys.description.value },
    },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
  };
}
const slugItem = (slug, type = "feat") => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } } });
const collectionOf = (list) => {
  const m = new Map(list.map((i) => [i.id ?? i.slug, i]));
  return { get: (id) => m.get(id) ?? null, find: (f) => list.find(f), filter: (f) => list.filter(f), some: (f) => list.some(f), map: (f) => list.map(f), contents: list, [Symbol.iterator]: () => list[Symbol.iterator]() };
};
const persistent = (damageType) => ({ id: `pd-${damageType}`, type: "condition", slug: "persistent-damage", name: "Persistent Damage", system: { slug: "persistent-damage", persistent: { damageType, formula: "1d6", dc: 15 } } });

function kineticActor({ aura = true, level = 14, elements = ["fire"], feat = featItem(), live = false, type = "character" } = {}) {
  const feats = [...["kinetic-gate", "kinetic-aura", ...elements.map((e) => `${e}-gate`)].map((s) => slugItem(s)), feat];
  const effectItems = aura ? [slugItem("effect-kinetic-aura", "effect")] : [];
  const all = [...feats, ...effectItems];
  return {
    id: "k", uuid: "Actor.k", type, level,
    items: live ? collectionOf(all) : all,
    itemTypes: { feat: feats, action: [], effect: effectItems },
    flags: { pf2e: { kineticist: { elements } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": elements.length === 1 } },
    combat: { round: 2 }, getFlag: () => undefined, setFlag: vi.fn(async () => {}), getActiveTokens: () => [{}], system: { actions: [] },
  };
}
const turn = (actionsRemaining = 3) => ({ actionsRemaining, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

describe.skipIf(!data.ok)("the shipped entry against the real 8.7.2 pack item (#2168)", () => {
  it("is allowlisted for the kineticist with reviewed requires and the hash pin", () => {
    expect(FEAT_ALLOWLIST.kineticist.has(SLUG)).toBe(true);
    expect(FEAT_STATE_META[SLUG]).toEqual({ requires: REQUIRES, conflagration: { hash: CONFLAGRATION_HASH } });
    expect(featStateMeta(SLUG)).not.toBeNull();
  });
  it("a malformed conflagration pin never half-applies", () => {
    const saved = FEAT_STATE_META[SLUG];
    try {
      for (const bad of [{ hash: "xyz" }, {}, { hash: 5 }, null]) {
        FEAT_STATE_META[SLUG] = { requires: REQUIRES, conflagration: bad };
        expect(featStateMeta(SLUG), JSON.stringify(bad)).toBeNull();
      }
    } finally { FEAT_STATE_META[SLUG] = saved; }
  });
  it("the real feat (2 actions, not 1) parses to a conflagration descriptor with the item's own cost", () => {
    expect(parseTargetedFeat(featItem())).toMatchObject({ shape: "conflagration", cost: 2, requires: REQUIRES, params: { hash: CONFLAGRATION_HASH } });
  });
  it("a metadata hash that is not the reviewed one disables the entry", () => {
    const meta = { requires: REQUIRES, conflagration: { hash: "00000000000000" } };
    expect(explainTargetedFeat(featItem(), { stateMeta: meta }).reason).toBe("conflagration metadata disagrees with the feat text");
  });
  it("any change to the text disables the entry (the hash is the pin)", () => {
    const real = realFeat().system.description.value;
    for (const drifted of [real.replace("120 feet", "60 feet"), real.replace("Level (+3)", "Level (+2)"), real + "<p>Extra.</p>"]) {
      expect(explainTargetedFeat(featItem({ description: drifted })).descriptor).toBeNull();
      expect(explainTargetedFeat(featItem({ description: drifted })).reason).toBe("conflagration metadata disagrees with the feat text");
    }
  });
  it("the audit classifier reduces the real row to parses-with-state; a drifted row stays impulse-state with the drift reason", () => {
    const doc = realFeat();
    const entry = (description) => ({ type: "feat", slug: SLUG, name: doc.name, actionType: "action", actions: 2, traits: doc.system.traits.value, frequency: null, description });
    expect(classifyImpulseState(entry(doc.system.description.value))).toMatchObject({ outcome: "parses-with-state", shape: "conflagration", requires: REQUIRES });
    const drift = classifyImpulseState(entry(doc.system.description.value.replace("120 feet", "60 feet")));
    expect(drift).toMatchObject({ outcome: "impulse-state", reason: IMPULSE_STATE_REASONS[SLUG] });
    expect(IMPULSE_STATE_REASONS[SLUG]).toContain("#2168");
    expect(IMPULSE_STATE_REASONS[SLUG]).not.toContain("needs open-flame detection");
  });
});

/** One world: the kineticist atk at (2,5), a foe A beside it, a foe B beside the destination, a lit torch at (10,5). */
function world({ live = false, level = 14, aura = true, actionsRemaining = 3, torch = "tagged", burning = null, walls = [], feat = featItem(), degrees = {}, picks = [{ type: "feat", slug: `${SLUG}:depart`, targetId: null, rationale: "r" }, { type: "feat", slug: `${SLUG}:arrive`, targetId: null, rationale: "r" }], torchAt = { gx: 10, gy: 5 }, type = "character", classDc = 34, extras = [], selfBurning = false } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  const log = [];
  class DamageRoll {
    constructor(formula) { this.formula = formula; this.total = 11; log.push(`roll:${formula}`); }
    async evaluate() { return this; }
    async alter(mult) { const r = new DamageRoll(`${this.formula}*${mult}`); log.pop(); return r; }
  }
  globalThis.CONFIG = { ...globalThis.CONFIG, Dice: { rolls: [DamageRoll] } };
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 2, gy: 5, disposition: -1, type, actions: [makeStrike(weapon)] });
  attacker.initiative = 17;
  const base = kineticActor({ aura, level, feat, live, type });
  const a = attacker.actor;
  Object.assign(a, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level, getActiveTokens: () => [{}] });
  a.itemTypes.feat = base.itemTypes.feat;
  a.itemTypes.effect = base.itemTypes.effect;
  a.classDC = { dc: { value: classDc } };
  a.system.attributes = { ...a.system.attributes, classDC: { dc: classDc } };
  a.getFlag = () => undefined; a.setFlag = vi.fn(async () => {}); a.unsetFlag = vi.fn(async () => {});
  const foeAt = (id, gx, gy, disposition = 1, defeated = false) => {
    const f = makeCombatant({ id, gx, gy, disposition });
    f.isDefeated = defeated;
    Object.assign(f.actor, {
      conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false,
      saves: { reflex: { mod: 5, roll: vi.fn(async () => ({ degreeOfSuccess: degrees[id] ?? 1, total: 20, dice: [{ total: 10 }] })) } },
    });
    f.actor.applyDamage = vi.fn(async ({ damage, outcome }) => { log.push(`damage:${id}:${outcome}:${damage.formula}`); });
    return f;
  };
  const foeA = foeAt("foeA", 3, 5);
  const foeB = foeAt("foeB", 9, 5);
  const foeC = foeAt("foeC", 4, 5); // two squares from the origin: outside the 5-foot whorl
  const ally = foeAt("ally", 1, 5, -1);
  const others = [foeA, foeB, foeC, ally, ...extras.map((e) => foeAt(e.id, e.gx, e.gy, e.disposition ?? 1, e.defeated === true))];
  a.saves = { reflex: { mod: 5, roll: vi.fn(async () => ({ degreeOfSuccess: 1, total: 20, dice: [{ total: 10 }] })) } };
  if (selfBurning) { a.conditions = [persistent("fire")]; a.itemTypes.condition = [persistent("fire")]; }
  if (burning) {
    const b = foeAt("burner", burning.gx, burning.gy);
    b.actor.conditions = live ? { [Symbol.iterator]: () => new Set([persistent(burning.type ?? "fire")]).values() } : [persistent(burning.type ?? "fire")];
    b.actor.itemTypes.condition = [persistent(burning.type ?? "fire")];
    others.push(b);
  }
  const combat = makeCombat(attacker, others, { picks, actionsRemaining, width: 40 });
  combat.scene.height = 12 * G;
  const tokenDocs = [];
  const px = { x: torchAt.gx * G, y: torchAt.gy * G, width: 1, height: 1 };
  const tagged = (lit) => (live
    ? { id: "torch1", ...px, getFlag: (m, k) => (m === MODULE_ID && k === "fireSource" ? { kind: "torch", lit } : undefined) }
    : { id: "torch1", ...px, flags: { [MODULE_ID]: { fireSource: { kind: "torch", lit } } } });
  if (torch === "tagged") tokenDocs.push(tagged(true));
  if (torch === "unlit") tokenDocs.push(tagged(false));
  if (torch === "light") tokenDocs.push({ id: "torch1", ...px, light: { dim: 20, bright: 10, color: live ? { valueOf: () => 0xff9329 } : "#ff9329", animation: { type: "torch" } } });
  if (torch === "plain-light") tokenDocs.push({ id: "torch1", ...px, light: { dim: 20, bright: 10, color: "#3366ff", animation: { type: "torch" } } });
  for (const doc of tokenDocs) doc.getFlag ??= () => undefined; // every live token document has getFlag (livingCoverTokens reads it)
  combat.scene.tokens = live ? collectionOf(tokenDocs) : tokenDocs;
  combat.scene.tiles = [];
  if (torch === "region") {
    const region = spellAreaRegion({ id: "fire1", traits: ["fire"], x0: torchAt.gx, y0: torchAt.gy, x1: torchAt.gx, y1: torchAt.gy });
    region.getFlag = () => undefined;
    region.bounds = { x: torchAt.gx * G, y: torchAt.gy * G, width: G, height: G };
    combat.scene.regions = live ? collectionOf([region]) : [region];
  }
  combat.scene.walls = { contents: walls.map((w) => ({ c: w, move: 20, door: 0, ds: 0 })) };
  combat.turns = [attacker, ...others];
  for (const c of [attacker, ...others]) c.parent = combat;
  a.combat = combat;
  attacker.token.move.mockImplementation(async function ({ x, y }) { log.push(`move:${x},${y}`); Object.assign(this, { x, y }); });
  return { attacker, combat, foeA, foeB, foeC, ally, log, extras: Object.fromEntries(others.filter((c) => extras.some((e) => e.id === c.id)).map((c) => [c.id, c])) };
}
const ids = async (combat) => (await getPendingAgentTurn(combat)).candidates.filter((c) => c.kind === "conflagration").map((c) => c.id);
const pickSlug = (whorl) => [{ type: "feat", slug: `${SLUG}:${whorl}`, targetId: null, rationale: "r" }];

describe.skipIf(!data.ok)("offering Walk Through the Conflagration (#2168)", () => {
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    for (const torch of ["tagged", "light", "region"]) {
      it(`is offered as two candidates (depart, arrive) next to a lit ${torch} flame (${shape})`, async () => {
        const w = world({ live, torch });
        const entries = computeConflagrationEntries(w.combat, w.attacker, turn());
        expect(entries.map((e) => e.slug)).toEqual([`${SLUG}:depart`, `${SLUG}:arrive`]);
        expect(entries[0]).toMatchObject({ itemId: "cf1", baseSlug: SLUG, cost: 2, choice: { value: "depart" } });
        expect(await ids(w.combat)).toEqual(["feat:cf1:depart", "feat:cf1:arrive"]);
      });
    }
    it(`is offered next to a creature taking persistent fire damage even with no flame (${shape})`, async () => {
      const w = world({ live, torch: "none", burning: { gx: 12, gy: 7 } });
      expect(await ids(w.combat)).toEqual(["feat:cf1:depart", "feat:cf1:arrive"]);
    });
    it(`is not offered with no flame, an unlit flame, a blue torch light, or persistent acid (${shape})`, async () => {
      for (const over of [{ torch: "none" }, { torch: "unlit" }, { torch: "plain-light" }, { torch: "none", burning: { gx: 12, gy: 7, type: "acid" } }]) {
        expect(await ids(world({ live, ...over }).combat), JSON.stringify(over)).toEqual([]);
      }
    });
  }
  it("is not offered to a non-character, with the aura down, with 1 action left, with a drifted text, or for another element", async () => {
    expect(await ids(world({ type: "npc" }).combat)).toEqual([]);
    expect(await ids(world({ aura: false }).combat)).toEqual([]);
    expect(await ids(world({ actionsRemaining: 1 }).combat)).toEqual([]);
    expect(await ids(world({ feat: featItem({ description: realFeat().system.description.value + " x" }) }).combat)).toEqual([]);
    const w = world();
    w.attacker.actor.itemTypes.feat = w.attacker.actor.itemTypes.feat.filter((f) => f.slug !== "fire-gate").concat(slugItem("water-gate"));
    w.attacker.actor.items = w.attacker.actor.items.filter((f) => f.slug !== "fire-gate").concat(slugItem("water-gate"));
    w.attacker.actor.flags = { pf2e: { kineticist: { elements: ["water"] } } };
    expect(await ids(w.combat)).toEqual([]);
    expect(computeConflagrationEntries(w.combat, null, turn())).toEqual([]);
  });
  it("is not offered when the flame is out of range (125 ft), behind a wall, or its neighbours are occupied", async () => {
    expect(await ids(world({ torchAt: { gx: 28, gy: 5 } }).combat), "26 squares away").toEqual([]);
    expect(await ids(world({ torchAt: { gx: 27, gy: 5 } }).combat), "neighbours 24 squares away: offered").toEqual(["feat:cf1:depart", "feat:cf1:arrive"]);
    expect(await ids(world({ walls: [[600, 0, 600, 1200]] }).combat), "a wall between").toEqual([]);
  });
  it("is not offered when the only flame sits in a corner whose in-scene neighbours are all occupied (nothing off the map)", async () => {
    const blockers = [{ id: "b1", gx: 1, gy: 0 }, { id: "b2", gx: 0, gy: 1 }, { id: "b3", gx: 1, gy: 1 }];
    expect(await ids(world({ torchAt: { gx: 0, gy: 0 }, extras: blockers }).combat)).toEqual([]);
    expect(await ids(world({ torchAt: { gx: 0, gy: 0 }, extras: blockers.slice(0, 2) }).combat)).toEqual(["feat:cf1:depart", "feat:cf1:arrive"]);
  });
  it("the kineticist itself taking persistent fire damage is not an anchor", async () => {
    expect(await ids(world({ torch: "none", selfBurning: true }).combat)).toEqual([]);
  });
  it("the nearest valid cell is chosen; an occupied nearest cell is skipped", () => {
    const w = world();
    const [depart] = computeConflagrationEntries(w.combat, w.attacker, turn());
    expect(depart.cell).toEqual({ gx: 9, gy: 4 });
    w.foeB.token.x = 9 * G; w.foeB.token.y = 4 * G; // foe B takes the lowest-row neighbour
    expect(computeConflagrationEntries(w.combat, w.attacker, turn())[0].cell).toEqual({ gx: 9, gy: 5 });
  });
  it("is not part of the generic targeted-action vocabulary; buildFeatVocabulary and buildFeatCandidates carry the entries; the kind is classified", () => {
    const w = world();
    const opponents = [{ id: "foeA", name: "foeA", hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, tokenUuid: "Scene.s.Token.foeA", actor: w.foeA.actor }];
    expect(computeTargetedActionVocabularyEntries(w.attacker.actor, opponents, turn())).toEqual([]);
    const entries = computeConflagrationEntries(w.combat, w.attacker, turn());
    const vocab = buildFeatVocabulary({ conflagrationEntries: entries, turnState: turn() });
    expect(vocab.map((v) => [v.kind, v.slug, v.targetId])).toEqual([["conflagration", `${SLUG}:depart`, null], ["conflagration", `${SLUG}:arrive`, null]]);
    const cands = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: `${SLUG}:arrive`, targetId: null, rationale: "go" }], opponents: [] });
    expect(cands).toHaveLength(1);
    expect(cands[0]).toMatchObject({ id: "feat:cf1:arrive", kind: "conflagration", slug: SLUG, cost: 2, choice: { value: "arrive" } });
    expect(FEAT_KIND_CLASS.conflagration).toBe("other");
  });
});

describe.skipIf(!data.ok)("executing Walk Through the Conflagration through the real entries (#2168)", () => {
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`depart: the whorl hits the creatures around the origin first (not the far ones), then the token is displaced (${shape})`, async () => {
      const w = world({ live, picks: pickSlug("depart") });
      await getPendingAgentTurn(w.combat);
      await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
      const events = w.log.filter((e) => !e.startsWith("roll:"));
      expect(events.at(-1)).toBe("move:900,400");
      expect(events.filter((e) => e.startsWith("damage:")).map((e) => e.split(":")[1]).sort()).toEqual(["ally", "foeA"]);
      expect(w.attacker.token.move).toHaveBeenCalledWith({ x: 900, y: 400, action: "displace" });
      expect(w.foeB.actor.saves.reflex.roll).not.toHaveBeenCalled();
      expect(w.foeC.actor.saves.reflex.roll).not.toHaveBeenCalled();
      expect(w.attacker.actor.applyDamage).not.toHaveBeenCalled(); // never the kineticist itself
      expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 1 });
    });
    it(`arrive: the token is displaced first, then the whorl hits the creatures around the destination (${shape})`, async () => {
      const w = world({ live, picks: pickSlug("arrive") });
      await getPendingAgentTurn(w.combat);
      await applyAgentDecision(w.combat, "atk", "feat:cf1:arrive", "r");
      const events = w.log.filter((e) => !e.startsWith("roll:"));
      expect(events[0]).toBe("move:900,400");
      expect(events.filter((e) => e.startsWith("damage:")).map((e) => e.split(":")[1])).toEqual(["foeB"]);
      expect(w.foeA.actor.saves.reflex.roll).not.toHaveBeenCalled();
      expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 1 });
    });
  }
  it("rolls each creature's Reflex save against the class DC with the area-effect traits", async () => {
    const w = world({ picks: pickSlug("depart") });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    const roll = w.foeA.actor.saves.reflex.roll;
    expect(roll).toHaveBeenCalledTimes(1);
    expect(roll.mock.calls[0][0].dc).toEqual({ value: 34 });
    expect(roll.mock.calls[0][0].extraRollOptions).toEqual(expect.arrayContaining(["area-effect", "fire"]));
  });
  it("one damage roll is made for the whole area (PF2e rolls area damage once), at the level-based dice: 4d6 at 14, 5d6 at 17, 6d6 at 20", async () => {
    for (const [level, dice] of [[14, "4d6[fire]"], [17, "5d6[fire]"], [20, "6d6[fire]"]]) {
      const w = world({ level, picks: pickSlug("depart") });
      await getPendingAgentTurn(w.combat);
      await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
      expect(w.log.filter((e) => e.startsWith("roll:")), `level ${level}`).toEqual([`roll:${dice}`]);
    }
  });
  it("basic save outcomes: success halves, critical success none, failure full, critical failure double", async () => {
    const w = world({ picks: pickSlug("depart"), degrees: { foeA: 2, ally: 3 } });
    w.foeC.token.x = 3 * G; w.foeC.token.y = 6 * G; // beside the origin too
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    const outcome = (c) => c.actor.applyDamage.mock.calls[0]?.[0];
    expect(outcome(w.foeA)).toMatchObject({ outcome: "success", damage: { formula: "4d6[fire]*0.5" } });
    expect(outcome(w.ally)).toBeUndefined(); // critical success: no damage call
    expect(w.ally.actor.saves.reflex.roll).toHaveBeenCalled();
    expect(outcome(w.foeC)).toMatchObject({ outcome: "failure", damage: { formula: "4d6[fire]" } });
  });
  it("a critical failure doubles", async () => {
    const w = world({ picks: pickSlug("depart"), degrees: { foeA: 0 } });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    expect(w.foeA.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "criticalFailure", damage: { formula: "4d6[fire]*2" } });
  });
  it("the whorl never reaches the kineticist, a defeated creature, or one two squares away; an ally next to it is hit", async () => {
    const w = world({ picks: pickSlug("depart"), extras: [{ id: "down", gx: 1, gy: 4, defeated: true }] });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    expect(w.attacker.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(w.extras.down.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(w.foeC.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(w.ally.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("a wall between the whorl's centre and an adjacent creature blocks only that creature (line of effect)", async () => {
    const w = world({ picks: pickSlug("depart"), extras: [{ id: "walled", gx: 2, gy: 6 }], walls: [[200, 600, 300, 600]] });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    expect(w.attacker.token.move).toHaveBeenCalled();
    expect(w.extras.walled.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(w.foeA.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("executeConflagrationFeat refuses a candidate with no or an unknown whorl timing and missing helpers", async () => {
    const w = world();
    const deps = { rollNpcAbilitySave: vi.fn(async () => "failure"), applyBasicSaveDamage: vi.fn(async () => {}) };
    for (const choice of [undefined, { value: "sideways" }, { value: "toString" }, { value: undefined }]) {
      expect(await executeConflagrationFeat(w.combat, w.attacker, { itemId: "cf1", choice }, deps), JSON.stringify(choice)).toEqual({ performed: false });
    }
    expect(await executeConflagrationFeat(w.combat, w.attacker, { itemId: "cf1", choice: { value: "depart" } }, {})).toEqual({ performed: false });
    expect(w.attacker.token.move).not.toHaveBeenCalled();
    expect(await executeConflagrationFeat(w.combat, w.attacker, { itemId: "cf1", choice: { value: "depart" } }, deps)).toMatchObject({ performed: true });
  });
  it("#3385: the whorl is an emanation, so its damage passes the area-damage roll option", async () => {
    const w = world();
    const deps = { rollNpcAbilitySave: vi.fn(async () => "failure"), applyBasicSaveDamage: vi.fn(async () => {}) };
    expect(await executeConflagrationFeat(w.combat, w.attacker, { itemId: "cf1", choice: { value: "depart" } }, deps)).toMatchObject({ performed: true });
    expect(deps.applyBasicSaveDamage).toHaveBeenCalled();
    for (const call of deps.applyBasicSaveDamage.mock.calls) expect(call[4]).toEqual({ rollOptions: ["area-damage"] });
  });
  it("a throwing save for one creature is logged and the others still resolve", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = world({ picks: pickSlug("depart") });
    w.foeA.actor.saves.reflex.roll = vi.fn(async () => { throw new Error("boom"); });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    expect(w.ally.actor.saves.reflex.roll).toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
    expect(w.attacker.token.move).toHaveBeenCalled();
  });
  it("a destination that became occupied after the offer spends nothing: no move, no damage", async () => {
    const w = world({ picks: pickSlug("arrive") });
    await getPendingAgentTurn(w.combat);
    w.foeB.token.x = 9 * G; w.foeB.token.y = 4 * G;
    w.foeC.token.x = 9 * G; w.foeC.token.y = 6 * G;
    // the flame is still there and a free neighbour (9,5) remains, so the use is re-planned there
    await applyAgentDecision(w.combat, "atk", "feat:cf1:arrive", "r");
    expect(w.attacker.token.move).toHaveBeenCalledWith({ x: 900, y: 500, action: "displace" });
    const gone = world({ picks: pickSlug("arrive") });
    await getPendingAgentTurn(gone.combat);
    gone.combat.scene.tokens = [];
    await applyAgentDecision(gone.combat, "atk", "feat:cf1:arrive", "r");
    expect(gone.attacker.token.move).not.toHaveBeenCalled();
    expect(gone.log.filter((e) => e.startsWith("damage:"))).toEqual([]);
    expect(turnState(gone.combat).actionsRemaining).toBe(3);
  });
  it("arrive: a failed move deals no whorl and spends nothing; depart: the whorl already happened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const arrive = world({ picks: pickSlug("arrive") });
    arrive.attacker.token.move = vi.fn(async () => { throw new Error("blocked"); });
    await getPendingAgentTurn(arrive.combat);
    await applyAgentDecision(arrive.combat, "atk", "feat:cf1:arrive", "r");
    expect(arrive.log.filter((e) => e.startsWith("damage:"))).toEqual([]);
    expect(turnState(arrive.combat).actionsRemaining).toBe(3);
    const depart = world({ picks: pickSlug("depart") });
    depart.attacker.token.move = vi.fn(async () => { throw new Error("blocked"); });
    await getPendingAgentTurn(depart.combat);
    await applyAgentDecision(depart.combat, "atk", "feat:cf1:depart", "r");
    expect(depart.log.filter((e) => e.startsWith("damage:")).length).toBeGreaterThan(0);
  });
  it("the overflow seam covers the walk: the round is recorded and the aura effect deleted (a pin on #2915's afterOverflowImpulse)", async () => {
    const w = world({ picks: pickSlug("depart") });
    const a = w.attacker.actor;
    const store = {};
    a.getFlag = (scope, key) => (scope === MODULE_ID ? store[key] : undefined);
    a.setFlag = vi.fn(async (scope, key, v) => { store[key] = v; });
    a.deleteEmbeddedDocuments = vi.fn(async (_type, idList) => {
      a.itemTypes.effect = a.itemTypes.effect.filter((e) => !idList.includes(e.id));
    });
    a.itemTypes.effect = [{ id: "aura1", type: "effect", slug: "effect-kinetic-aura", system: { slug: "effect-kinetic-aura" } }];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:depart", "r");
    expect(store.overflowRound).toBe(w.combat.round);
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["aura1"]);
    expect(a.itemTypes.effect.some((e) => e.slug === "effect-kinetic-aura")).toBe(false);
    const [record] = w.combat.getFlag(MODULE_ID, "agentLog");
    expect(record.gmNote ?? null).toBeNull();
  });
  it("a second overflow impulse the same round is not offered (the aura back up after Channel Elements)", async () => {
    const w = world();
    w.attacker.actor.getFlag = (scope, key) => (scope === MODULE_ID && key === "overflowRound" ? w.combat.round : undefined);
    w.attacker.actor.combat = w.combat;
    expect(await ids(w.combat)).toEqual([]);
    w.attacker.actor.getFlag = () => undefined;
    expect(await ids(w.combat)).toEqual(["feat:cf1:depart", "feat:cf1:arrive"]);
  });
  it("the card names the whorl timing, the destination, the DC and that another creature would make it fail", async () => {
    const w = world({ picks: pickSlug("arrive"), degrees: { foeB: 2 } });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:cf1:arrive", "r");
    const [record] = w.combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toMatch(/Walk Through the Conflagration/);
    expect(record.result.text).toMatch(/after arriving/i);
    expect(record.result.text).toMatch(/foeB/);
    expect(record.result.text).toMatch(/DC 34/);
    expect(record.result.text).toMatch(/another creature/i);
    expect(record.result.tone).toBe("success");
  });
});

describe.skipIf(!data.ok)("Channel Elements unlocks Walk Through the Conflagration (#2168)", () => {
  const channel = () => ({ id: "ce1", type: "action", slug: "channel-elements", name: "Channel Elements", system: { slug: "channel-elements", actions: { value: 1 } }, flags: { pf2e: { rulesSelections: {} } } });
  /** The world with the aura down and Channel Elements on the sheet; the actor sees its own combat (as actor.combat does live). */
  function down(over = {}) {
    const w = world({ ...over, aura: false });
    const a = w.attacker.actor;
    a.itemTypes.action = [channel()];
    a.items = over.live ? collectionOf([...a.itemTypes.feat, ...a.itemTypes.action]) : [...a.itemTypes.feat, ...a.itemTypes.action];
    return { ...w, actor: a };
  }
  const offered = (w, actions = 3) => computeKineticAuraEntries(w.actor, [], turn(actions)).map((e) => e.slug);
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`offers Channel Elements with the aura down when only the conflagration walk would unlock (${shape})`, () => {
      expect(offered(down({ live }))).toEqual(["channel-elements"]);
    });
    it(`offers nothing when the walk could not be paid for after Channel Elements, or no flame is near (${shape})`, () => {
      expect(offered(down({ live }), 2)).toEqual([]);
      expect(offered(down({ live, torch: "none" }))).toEqual([]);
    });
    it(`offers nothing to a kineticist lacking the feat or of another element (${shape})`, () => {
      const noFeat = down({ live });
      noFeat.actor.itemTypes.feat = noFeat.actor.itemTypes.feat.filter((f) => f.slug !== SLUG);
      expect(offered(noFeat)).toEqual([]);
      const water = down({ live });
      water.actor.itemTypes.feat = water.actor.itemTypes.feat.filter((f) => f.slug !== "fire-gate").concat(slugItem("water-gate"));
      const list = [...water.actor.items].filter((f) => f.slug !== "fire-gate").concat(slugItem("water-gate"));
      water.actor.items = live ? collectionOf(list) : list;
      water.actor.flags = { pf2e: { kineticist: { elements: ["water"] } } };
      expect(offered(water)).toEqual([]);
    });
  }
  it("offers nothing when an overflow impulse already ran this round (one per round)", () => {
    const w = down();
    w.actor.getFlag = (scope, key) => (scope === MODULE_ID && key === "overflowRound" ? w.combat.round : undefined);
    expect(offered(w)).toEqual([]);
  });
  it("the registered probe's entries carry the aura requirement and survive a registry reset", () => {
    const w = down();
    globalThis.game.combat = w.combat;
    resetShapedUnlocks();
    const entries = shapedUnlocks(w.actor, turn(2)).filter((e) => e.baseSlug === SLUG);
    expect(entries.length).toBe(2);
    for (const e of entries) expect(e.requires).toEqual([{ type: "auraActive" }]);
  });
});

// #4393: a troop caught in the whorl saves once per segment inside the 5-foot emanation, each by its own token.
describe("Walk Through the Conflagration against a troop (#4393)", async () => {
  const { troopCombatant } = await import("./helpers/troop-fixture.mjs");
  it("two adjacent segments each roll, the segment two squares out does not; each result line is named by segment", async () => {
    const w = world();
    const t = troopCombatant("tr", [[3, 4], [3, 6], [6, 5]], { size: 1 });
    t.combatant.parent = w.combat;
    w.combat.combatants.push(t.combatant);
    const rolled = [];
    const deps = { rollNpcAbilitySave: vi.fn(async (_c, target) => { rolled.push(target.segmentTokenId ?? target.id); return "failure"; }), applyBasicSaveDamage: vi.fn(async () => {}) };
    const out = await executeConflagrationFeat(w.combat, w.attacker, { itemId: "cf1", choice: { value: "depart" } }, deps);
    expect(rolled.filter((x) => String(x).startsWith("t-tr"))).toEqual([t.tokens[0].id, t.tokens[1].id]);
    expect(out.text).toMatch(/segment 1 of 3: .*failure/);
    expect(out.text).toMatch(/segment 2 of 3: .*failure/);
  });
});
