/**
 * #2170: Fresh Produce through the real entries -- the reviewed allowlist entry and its text pin, the audit row, the grow vocabulary entry
 * (computeFreshProduceEntries via getPendingAgentTurn), the grow executor (applyAgentDecision), the eat candidate and executor, the AI turn
 * card (recordAgentAction), withering at the grower's turn start and at combat end (the registered hooks), and a player's own use (the use
 * card). The feat and the system effect are the real pf2e 8.7.2 pack items; stubs only for the Foundry document layer, plain AND live shape.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readFileSync as read } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { classifyImpulseState, IMPULSE_STATE_REASONS } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { computeTargetedActionVocabularyEntries, applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import {
  computeFreshProduceEntries, computeEatProduceEntries, executeFreshProduceFeat, executeEatProduce, RECIPIENT_CAP, witherProduce, handleProduceUse, registerFreshProduceHooks,
} from "../scripts/fresh-produce-feat.mjs";
import { FRESH_PRODUCE_HASH, FRESH_PRODUCE_EFFECT_UUID, PRODUCE_FLAG, PRODUCE_CARD_FLAG, produceSource } from "../scripts/fresh-produce.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

const data = checkPf2eDataDir();
const FEAT_FILE = `${data.packsDir}/feats/class/kineticist/level-1/fresh-produce.json`;
const EFFECT_FILE = `${data.packsDir}/feat-effects/effect-fresh-produce.json`;
const realFeat = () => JSON.parse(readFileSync(FEAT_FILE, "utf8"));
const realEffect = () => JSON.parse(readFileSync(EFFECT_FILE, "utf8"));
const REQUIRES = [{ type: "auraActive" }, { type: "elementIs", element: "wood" }];

function featItem(over = {}) {
  const doc = realFeat();
  const sys = doc.system;
  return {
    id: "fp1", type: "feat", slug: "fresh-produce", name: doc.name, uuid: "Actor.atk.Item.fp1", img: "x.webp",
    traits: new Set(sys.traits.value), // live: a Set beside system.traits.value, an Array
    system: {
      slug: "fresh-produce", actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value },
      frequency: null, selfEffect: null, rules: [], description: { value: over.description ?? sys.description.value },
    },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
  };
}
const slugItem = (slug, type = "feat", extra = {}) => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });

/** A live-shaped Collection of items: Map-backed with get/find/filter/some/contents, iterable as values. */
function collectionOf(list) {
  const m = new Map(list.map((i) => [i.id ?? i.slug, i]));
  return { get: (id) => m.get(id) ?? null, find: (f) => list.find(f), filter: (f) => list.filter(f), some: (f) => list.some(f), map: (f) => list.map(f), contents: list, [Symbol.iterator]: () => list[Symbol.iterator]() };
}

/** The produce a grower at `level` grew in round 1 of combat-1: the real source, with an id and the live-shaped flags object. */
function produceItem({ id = "pr1", level = 3, grower = "atk", round = 1, combatId = "combat-1" } = {}) {
  const src = produceSource({ level, sourceActorId: grower, sourceActorUuid: `Actor.${grower}`, sourceCombatId: combatId, round });
  return { id, uuid: `Actor.x.Item.${id}`, ...src, slug: src.system.slug, flags: { ...src.flags }, delete: vi.fn(async () => {}) };
}
const effectOn = (over = {}) => ({ id: "fx1", type: "effect", slug: "effect-fresh-produce", name: "Effect: Fresh Produce", system: { slug: "effect-fresh-produce", duration: { value: 10, unit: "minutes", expiry: "turn-start" } }, flags: {}, ...over });

function kineticActor({ aura = true, level = 3, elements = ["wood"], effects = [], feat = featItem(), live = false, type = "character", auraRadius = null } = {}) {
  const gates = elements.map((e) => `${e}-gate`);
  const feats = [...["kinetic-gate", "kinetic-aura", ...gates].map((s) => slugItem(s)), feat];
  const auraEffect = slugItem("effect-kinetic-aura", "effect", auraRadius === null ? {} : { flags: { pf2e: { rulesSelections: { auraRadius } } } });
  const effectItems = [...(aura ? [auraEffect] : []), ...effects];
  const all = [...feats, ...effectItems];
  return {
    id: "atk", uuid: "Actor.atk", type, level,
    items: live ? collectionOf(all) : all,
    itemTypes: { feat: feats, action: [], effect: effectItems, consumable: [] },
    flags: { pf2e: { kineticist: { elements } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": elements.length === 1 } },
    combat: { round: 2 },
    getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}),
    getActiveTokens: () => [{}],
    system: { actions: [] },
  };
}
const turn = (actionsRemaining = 3) => ({ actionsRemaining, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

/** A creature actor shaped for healing: HP that applyDamage moves, consumables and effects as live Arrays. */
function creature(c, { hp = 20, max = 20, level = 3, held = [], effects = [], traits = [], live = false } = {}) {
  const a = c.actor;
  Object.assign(a, { level, traits: live ? new Set(traits) : traits });
  a.system.attributes.hp = { value: hp, max };
  a.system.traits = { ...a.system.traits, value: traits };
  a.itemTypes.consumable = live ? [...held] : held;
  a.itemTypes.effect = [...(a.__auraEffects ?? []), ...effects]; // the kineticist keeps its aura effect and feats
  const all = [...(a.__feats ?? []), ...held, ...a.itemTypes.effect];
  a.items = live ? collectionOf(all) : all;
  a.applyDamage = vi.fn(async ({ damage }) => { const amount = typeof damage === "number" ? damage : damage.total; a.system.attributes.hp.value = Math.max(0, Math.min(a.system.attributes.hp.max, a.system.attributes.hp.value - amount)); });
  a.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "new1", ...src }]);
  a.deleteEmbeddedDocuments = vi.fn(async () => []);
  return c;
}

const picksFor = (slug, targetId) => [{ type: "feat", slug, targetId, rationale: "r" }];

function setup({ level = 3, aura = true, live = false, auraRadius = null, allyAt = 2, farAt = 4, picks = picksFor("fresh-produce", "ally"), kinetic = {}, actions = 3 } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
  attacker.initiative = 17;
  const base = kineticActor({ aura, level, live, auraRadius, ...kinetic });
  const a = attacker.actor;
  Object.assign(a, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level, uuid: "Actor.atk", getActiveTokens: () => [{}] });
  a.itemTypes.feat = base.itemTypes.feat;
  a.itemTypes.effect = base.itemTypes.effect;
  a.itemTypes.consumable = [];
  a.getFlag = () => undefined;
  a.setFlag = vi.fn(async () => {});
  a.unsetFlag = vi.fn(async () => {});
  a.__feats = base.itemTypes.feat;
  a.__auraEffects = base.itemTypes.effect;
  creature(attacker, { level, live, held: [], effects: [] });
  const ally = creature(makeCombatant({ id: "ally", gx: allyAt, gy: 0, disposition: -1, type: "character" }), { hp: 8, max: 20, level: 2, live });
  const far = creature(makeCombatant({ id: "far", gx: farAt, gy: 0, disposition: -1, type: "npc" }), { hp: 5, max: 20, live });
  const foe = creature(makeCombatant({ id: "opp", gx: 1, gy: 1, disposition: 1 }), { hp: 20, max: 20, live });
  Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  const combat = makeCombat(attacker, [ally, far, foe], { picks, actionsRemaining: actions });
  combat.turns = [attacker, ally, far, foe];
  for (const c of combat.turns) { c.parent = combat; c.combat = combat; }
  a.combat = combat;
  return { attacker, ally, far, foe, combat };
}
const createdOn = (c) => c.actor.createEmbeddedDocuments.mock.calls[0]?.[1]?.[0];

/** The system's DamageRoll class as the module finds it (CONFIG.Dice.rolls); setup() resets CONFIG, so this runs again after it. */
function installDamageRoll() {
  globalThis.CONFIG = { ...(globalThis.CONFIG ?? {}), Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; damageRollFormulas.push(formula); }
    async evaluate() { this.total = rollTotals[0]; return this; }
    async toMessage() {}
  }] } };
}
let rollTotals;
let rollFormulas;
let damageRollFormulas;
beforeEach(() => {
  rollTotals = [5];
  rollFormulas = [];
  damageRollFormulas = [];
  installDamageRoll();
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; rollFormulas.push(formula); }
    async evaluate() { this.total = rollTotals.length > 1 ? rollTotals.shift() : rollTotals[0]; return this; }
    async toMessage() {}
  };
});

describe.skipIf(!data.ok)("the shipped entry against the real 8.7.2 pack item (#2170)", () => {
  it("is allowlisted for the kineticist with reviewed requires (aura up, the wood element) and the hash pin", () => {
    expect(FEAT_ALLOWLIST.kineticist.has("fresh-produce")).toBe(true);
    expect(FEAT_STATE_META["fresh-produce"]).toEqual({ requires: REQUIRES, producePlant: { hash: FRESH_PRODUCE_HASH } });
    expect(featStateMeta("fresh-produce")).not.toBeNull();
  });
  it("a malformed producePlant pin never half-applies", () => {
    const saved = FEAT_STATE_META["fresh-produce"];
    try {
      for (const bad of [{ hash: "xyz" }, {}, { hash: 5 }, null]) {
        FEAT_STATE_META["fresh-produce"] = { requires: REQUIRES, producePlant: bad };
        expect(featStateMeta("fresh-produce"), JSON.stringify(bad)).toBeNull();
      }
    } finally { FEAT_STATE_META["fresh-produce"] = saved; }
  });
  it("the real feat (1 action) parses to a producePlant descriptor with the item's own cost", () => {
    expect(parseTargetedFeat(featItem())).toMatchObject({ shape: "producePlant", cost: 1, requires: REQUIRES, params: { hash: FRESH_PRODUCE_HASH } });
  });
  it("a metadata hash that is not the reviewed one disables the entry", () => {
    const meta = { requires: REQUIRES, producePlant: { hash: "00000000000000" } };
    expect(explainTargetedFeat(featItem(), { stateMeta: meta }).reason).toBe("fresh produce metadata disagrees with the feat text");
  });
  it("any change to the text disables the entry (the hash is the pin)", () => {
    const real = realFeat().system.description.value;
    for (const drifted of [real.replace("10 minutes", "1 minute"), real.replace("light Bulk", "negligible Bulk"), real + "<p>Extra.</p>"]) {
      expect(explainTargetedFeat(featItem({ description: drifted })).descriptor).toBeNull();
      expect(explainTargetedFeat(featItem({ description: drifted })).reason).toBe("fresh produce metadata disagrees with the feat text");
    }
  });
  it("the audit classifier reduces the real row to parses-with-state; a drifted row stays impulse-state with the drift reason", () => {
    const doc = realFeat();
    const entry = (description) => ({ type: "feat", slug: "fresh-produce", name: doc.name, actionType: "action", actions: 1, traits: doc.system.traits.value, frequency: null, description });
    expect(classifyImpulseState(entry(doc.system.description.value))).toMatchObject({ outcome: "parses-with-state", shape: "producePlant", requires: REQUIRES });
    const drift = classifyImpulseState(entry(doc.system.description.value.replace("10 minutes", "1 minute")));
    expect(drift).toMatchObject({ outcome: "impulse-state", reason: IMPULSE_STATE_REASONS["fresh-produce"] });
    expect(IMPULSE_STATE_REASONS["fresh-produce"]).toContain("#2170");
  });
});

describe.skipIf(!data.ok)("offering Fresh Produce (#2170)", () => {
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`one entry per living ally in the 10-ft aura and the kineticist itself, no foe, none outside it (${shape})`, () => {
      const { attacker, combat } = setup({ live });
      const entries = computeFreshProduceEntries(combat, attacker, turn());
      expect(entries.map((e) => e.recipientId).sort()).toEqual(["ally", "atk"]); // self and allies; the foe in the aura is not offered
      expect(entries[0]).toMatchObject({ itemId: "fp1", slug: "fresh-produce", cost: 1 });
      expect(entries.find((e) => e.recipientId === "ally").effectSummary).toMatch(/ally/);
    });
  }
  it("the aura radius is the effect's own chosen size: 15 ft reaches the creature at 15 ft; Aura Shaping 5 ft drops the one at 10 ft", () => {
    const wide = setup({ auraRadius: 15, farAt: 3 });
    expect(computeFreshProduceEntries(wide.combat, wide.attacker, turn()).map((e) => e.recipientId)).toContain("far");
    const tight = setup({ auraRadius: 5 });
    expect(computeFreshProduceEntries(tight.combat, tight.attacker, turn()).map((e) => e.recipientId)).not.toContain("ally");
    const dflt = setup({ farAt: 3 });
    expect(computeFreshProduceEntries(dflt.combat, dflt.attacker, turn()).map((e) => e.recipientId)).not.toContain("far");
  });
  it("the aura radius also reads the system scope of the flag (the Aura rule's own path), and a junk size falls back to 10 ft", () => {
    const s = setup({ farAt: 3 });
    const auraFx = s.attacker.actor.itemTypes.effect.find((e) => e.slug === "effect-kinetic-aura");
    auraFx.flags = { system: { rulesSelections: { auraRadius: 15 } } };
    expect(computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId)).toContain("far");
    auraFx.flags = { pf2e: { rulesSelections: { auraRadius: "wide" } } };
    expect(computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId)).not.toContain("far");
  });
  it("a zero or negative chosen size falls back to 10 ft", () => {
    for (const bad of [0, -5]) {
      const s = setup({ auraRadius: bad });
      expect(computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId), String(bad)).toContain("ally");
    }
  });
  it("offers at most RECIPIENT_CAP creatures, the most hurt first", () => {
    const s = setup();
    const extra = Array.from({ length: 10 }, (_, i) => creature(makeCombatant({ id: `x${i}`, gx: 1, gy: 2, disposition: -1, type: "npc" }), { hp: 20 - i, max: 20 }));
    for (const c of extra) { c.parent = s.combat; c.combat = s.combat; s.combat.combatants.push(c); }
    const ids = computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId);
    expect(ids).toHaveLength(RECIPIENT_CAP);
    expect(ids.slice(0, 2)).toEqual(["ally", "x9"]); // 12 then 11 HP missing
  });
  it("the executor is not limited by the offer's cap: a legal recipient past the eighth still gets a piece", async () => {
    const s = setup();
    const extra = Array.from({ length: 10 }, (_, i) => creature(makeCombatant({ id: `x${i}`, gx: 1, gy: 2, disposition: -1, type: "npc" }), { hp: 20 - i, max: 20 }));
    for (const c of extra) { c.parent = s.combat; c.combat = s.combat; s.combat.combatants.push(c); }
    expect(computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId)).not.toContain("x0");
    expect(await executeFreshProduceFeat(s.combat, s.attacker, { itemId: "fp1", targetId: "x0" })).toMatchObject({ performed: true });
  });
  it("is not offered with the aura down, for another element, without an action, with a drifted text, or to an NPC kineticist", () => {
    const a = setup({ aura: false });
    expect(computeFreshProduceEntries(a.combat, a.attacker, turn())).toEqual([]);
    const b = setup({ kinetic: { elements: ["fire"] } });
    expect(computeFreshProduceEntries(b.combat, b.attacker, turn())).toEqual([]);
    const c = setup();
    expect(computeFreshProduceEntries(c.combat, c.attacker, turn(0))).toEqual([]);
    const d = setup({ kinetic: { feat: featItem({ description: realFeat().system.description.value + " x" }) } });
    expect(computeFreshProduceEntries(d.combat, d.attacker, turn())).toEqual([]);
    const e = setup({ kinetic: { type: "npc" } });
    e.attacker.actor.type = "npc";
    expect(computeFreshProduceEntries(e.combat, e.attacker, turn())).toEqual([]);
    expect(computeFreshProduceEntries(null, null, turn())).toEqual([]);
  });
  it("a creature that holds produce, or has Effect: Fresh Produce, or is undead or defeated, is not OFFERED", () => {
    const { attacker, ally, foe, combat } = setup();
    ally.actor.itemTypes.consumable = [produceItem()];
    foe.actor.itemTypes.effect = [effectOn()];
    attacker.actor.traits = ["undead"];
    expect(computeFreshProduceEntries(combat, attacker, turn()).map((e) => e.recipientId)).toEqual([]);
    attacker.actor.traits = new Set(["undead"]); // live: a Set
    expect(computeFreshProduceEntries(combat, attacker, turn()).map((e) => e.recipientId)).toEqual([]);
    attacker.actor.traits = [];
    expect(computeFreshProduceEntries(combat, attacker, turn()).map((e) => e.recipientId)).toEqual(["atk"]);
    ally.isDefeated = true;
    expect(computeFreshProduceEntries(combat, attacker, turn()).map((e) => e.recipientId)).toEqual(["atk"]);
  });
  for (const live of [false, true]) {
    it(`a foe in the aura is not offered (it would heal the enemy), whatever its hurt (${live ? "live-shaped" : "plain"})`, async () => {
      const picks = ["ally", "atk", "opp"].flatMap((t) => picksFor("fresh-produce", t)); // the model asks for the foe too
      const s = setup({ live, picks });
      s.foe.actor.system.attributes.hp.value = 1; // the most hurt creature in the aura
      expect(computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId)).not.toContain("opp");
      const ids = (await getPendingAgentTurn(s.combat)).candidates.map((c) => c.id);
      expect(ids).toContain("feat:fp1:ally");
      expect(ids).toContain("feat:fp1:atk");
      expect(ids).not.toContain("feat:fp1:opp");
    });
    it(`called directly, the executor still grows produce for a foe in the aura: a legal recipient per the text (${live ? "live-shaped" : "plain"})`, async () => {
      const s = setup({ live });
      const result = await executeFreshProduceFeat(s.combat, s.attacker, { itemId: "fp1", targetId: "opp" });
      expect(result).toMatchObject({ performed: true });
      expect(createdOn(s.foe)).toMatchObject({ type: "consumable", name: "Fresh Produce" });
    });
  }
  it("is not part of the generic targeted-action vocabulary", () => {
    expect(computeTargetedActionVocabularyEntries(kineticActor(), [], turn())).toEqual([]);
  });
  it("buildFeatVocabulary and buildFeatCandidates carry one entry per self/ally, the ally target survives the opponent filter, and the kinds are classified", () => {
    const { attacker, combat } = setup();
    const entries = computeFreshProduceEntries(combat, attacker, turn());
    const vocab = buildFeatVocabulary({ freshProduceEntries: entries, turnState: turn() });
    expect(vocab).toHaveLength(2);
    expect(vocab[0]).toMatchObject({ type: "feat", kind: "freshProduce", slug: "fresh-produce" });
    const picks = [{ type: "feat", slug: "fresh-produce", targetId: "ally", rationale: "heal" }, { type: "feat", slug: "fresh-produce", targetId: "atk", rationale: "self" }];
    const candidates = buildFeatCandidates({ featVocabulary: vocab, picks, opponents: [{ id: "opp", name: "opp" }] });
    expect(candidates.map((c) => c.id)).toEqual(["feat:fp1:ally", "feat:fp1:atk"]);
    expect(candidates[0]).toMatchObject({ kind: "freshProduce", cost: 1, targetId: "ally" });
    expect(FEAT_KIND_CLASS.freshProduce).toBe("other");
    expect(FEAT_KIND_CLASS.eatProduce).toBe("other");
  });
});

describe.skipIf(!data.ok)("growing the produce through the real entries (#2170)", () => {
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`is a real candidate for each creature in the aura only while the aura is up (${shape})`, async () => {
      const ids = (await getPendingAgentTurn(setup({ live }).combat)).candidates.map((c) => c.id);
      expect(ids).toContain("feat:fp1:ally");
      const down = (await getPendingAgentTurn(setup({ live, aura: false }).combat)).candidates.map((c) => c.id);
      expect(down).not.toContain("feat:fp1:ally");
    });
  }
  it("grows one flagged consumable on the chosen creature (the grower's level, combat and round), spends 1 action, and the card says so", async () => {
    const { attacker, ally, combat } = setup();
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:fp1:ally", "r");
    const src = createdOn(ally);
    expect(src).toMatchObject({ type: "consumable", name: "Fresh Produce", system: { bulk: { value: 0.1 }, uses: { value: 1, max: 1, autoDestroy: true } } });
    expect(src.flags[MODULE_ID][PRODUCE_FLAG]).toEqual({ sourceActorId: "atk", sourceActorUuid: "Actor.atk", sourceCombatId: "combat-1", round: 1, level: 3 });
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2 });
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toMatch(/Fresh Produce.*ally/);
  });
  it("the kineticist may grow it for itself", async () => {
    const { attacker, combat } = setup({ picks: picksFor("fresh-produce", "atk") });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:fp1:atk", "r");
    expect(createdOn(attacker).flags[MODULE_ID][PRODUCE_FLAG]).toMatchObject({ sourceActorId: "atk", level: 3 });
  });
  it("a failing item creation spends no action and leaves no produce", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ally, combat } = setup();
    ally.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:fp1:ally", "r");
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
  it("called directly, the executor re-derives the recipient: out of the aura, holding produce, or an unknown id is refused", async () => {
    const s = setup();
    s.far.actor.createEmbeddedDocuments.mockClear();
    const cand = (targetId) => ({ itemId: "fp1", targetId });
    expect(await executeFreshProduceFeat(s.combat, s.attacker, cand("far"))).toEqual({ performed: false });
    expect(await executeFreshProduceFeat(s.combat, s.attacker, cand("nobody"))).toEqual({ performed: false });
    s.ally.actor.itemTypes.consumable = [produceItem()];
    expect(await executeFreshProduceFeat(s.combat, s.attacker, cand("ally"))).toEqual({ performed: false });
    for (const c of [s.far, s.ally]) expect(c.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(await executeFreshProduceFeat(s.combat, s.attacker, { itemId: "nope", targetId: "atk" })).toEqual({ performed: false });
  });
  for (const live of [false, true]) {
    it(`called directly, the executor grows produce for an undead recipient (the offer filters it, the rules do not) (${live ? "Set traits" : "Array traits"})`, async () => {
      const s = setup({ live });
      s.ally.actor.traits = live ? new Set(["undead"]) : ["undead"];
      expect(computeFreshProduceEntries(s.combat, s.attacker, turn()).map((e) => e.recipientId)).not.toContain("ally"); // not offered
      const result = await executeFreshProduceFeat(s.combat, s.attacker, { itemId: "fp1", targetId: "ally" });
      expect(result).toMatchObject({ performed: true });
      expect(createdOn(s.ally)).toMatchObject({ type: "consumable", name: "Fresh Produce" });
    });
  }
  it("a stale candidate is refused: the target now holds produce, or has left the aura", async () => {
    const a = setup();
    await getPendingAgentTurn(a.combat);
    a.ally.actor.itemTypes.consumable = [produceItem()];
    await applyAgentDecision(a.combat, "atk", "feat:fp1:ally", "r");
    expect(a.ally.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const b = setup();
    await getPendingAgentTurn(b.combat);
    b.ally.token.x = 9 * 100;
    await applyAgentDecision(b.combat, "atk", "feat:fp1:ally", "r");
    expect(b.ally.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe.skipIf(!data.ok)("eating the produce (#2170)", () => {
  async function eaterSetup({ held = [produceItem()], effects = [], hp = 8, max = 20, level = 3, actions = 3, kineticLevel = 3, live = false, effectDoc = realEffect() } = {}) {
    const s = setup({ picks: picksFor("eat-produce", null), level: kineticLevel, live, actions });
    installDamageRoll();
    creature(s.attacker, { hp, max, level, held, effects, live });
    s.attacker.actor.itemTypes.feat = s.attacker.actor.itemTypes.feat; // unchanged
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === FRESH_PRODUCE_EFFECT_UUID && effectDoc ? { toObject: () => structuredClone(effectDoc) } : uuid === "Actor.atk" ? s.attacker.actor : null));
    return s;
  }
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`a creature holding produce, with no effect and an action, is offered Eat produce (${shape}); an NPC too`, () => {
      const held = produceItem();
      const { attacker } = setup({ live });
      creature(attacker, { held: [held], live });
      expect(computeEatProduceEntries(attacker.actor, turn())).toEqual([expect.objectContaining({ itemId: "pr1", slug: "eat-produce", cost: 1 })]);
      attacker.actor.type = "npc";
      expect(computeEatProduceEntries(attacker.actor, turn())).toHaveLength(1);
    });
  }
  it("is not offered with Effect: Fresh Produce, without an action, for an unflagged consumable, a flag-less item, an undead eater, or nothing held", () => {
    const { attacker } = setup();
    const a = attacker.actor;
    creature(attacker, { held: [produceItem()], effects: [effectOn()] });
    expect(computeEatProduceEntries(a, turn())).toEqual([]);
    creature(attacker, { held: [produceItem()] });
    expect(computeEatProduceEntries(a, turn(0))).toEqual([]);
    creature(attacker, { held: [{ id: "x", type: "consumable", flags: {} }, { id: "y", type: "consumable" }] });
    expect(computeEatProduceEntries(a, turn())).toEqual([]);
    creature(attacker, { held: [produceItem()], traits: ["undead"] });
    expect(computeEatProduceEntries(a, turn())).toEqual([]);
    creature(attacker, { held: [] });
    expect(computeEatProduceEntries(a, turn())).toEqual([]);
    expect(computeEatProduceEntries(null, turn())).toEqual([]);
  });
  it("the candidate is real (getPendingAgentTurn) with produce held and gone once the effect is on", async () => {
    const s = await eaterSetup();
    expect((await getPendingAgentTurn(s.combat)).candidates.map((c) => c.id)).toContain("feat:pr1");
    const t = await eaterSetup({ effects: [effectOn()] });
    expect((await getPendingAgentTurn(t.combat)).candidates.map((c) => c.id)).not.toContain("feat:pr1");
  });
  for (const live of [false, true]) {
    it(`eating rolls the level-based healing, heals, applies the system effect with the grower as origin, deletes the produce, spends 1 action (${live ? "live-shaped" : "plain"})`, async () => {
      rollTotals = [9];
      const s = await eaterSetup({ live });
      await getPendingAgentTurn(s.combat);
      await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
      expect(rollFormulas).toEqual(["2d4 + 6"]); // the flag's level 3
      expect(s.attacker.actor.system.attributes.hp.value).toBe(17);
      const fx = s.attacker.actor.createEmbeddedDocuments.mock.calls.find((c) => c[1][0].type === "effect")[1][0];
      expect(fx).toMatchObject({ name: "Effect: Fresh Produce", system: { duration: { value: 10, unit: "minutes" }, context: { origin: { actor: "Actor.atk" }, target: { actor: "Actor.atk" } } } });
      expect(fx.system.rules).toEqual(realEffect().system.rules);
      expect(s.attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["pr1"]);
      expect(turnState(s.combat).actionsRemaining).toBe(2);
      const [record] = s.combat.getFlag(MODULE_ID, "agentLog");
      expect(record.result.text).toMatch(/Fresh Produce.*17|regain.*9/i);
    });
  }
  it("the module's own cards carry the card flag (the player-use handler skips them)", async () => {
    const s = await eaterSetup();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ flags: { [MODULE_ID]: { [PRODUCE_CARD_FLAG]: true } } }));
  });
  it("the effect is world-time, not combat-scoped: not agent-tagged, not endsWithCombat, and it survives the real combat-end sweep", async () => {
    const s = await eaterSetup();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
    const fx = s.attacker.actor.createEmbeddedDocuments.mock.calls.find((c) => c[1][0].type === "effect")[1][0];
    expect(fx.flags?.[MODULE_ID]?.endsWithCombat).toBeUndefined();
    expect(fx.flags?.[MODULE_ID]?.agentSelfEffect).not.toBe(true);
    const live = effectOn({ flags: fx.flags });
    s.attacker.actor.itemTypes.effect = [live];
    await cleanupAgentSelfEffectsPass(s.combat);
    expect(s.attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalledWith("Item", ["fx1"]);
  });
  it("healing never exceeds max HP", async () => {
    rollTotals = [30];
    const s = await eaterSetup({ hp: 18, max: 20 });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
    expect(s.attacker.actor.system.attributes.hp.value).toBe(20);
    const [record] = s.combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toMatch(/2 HP|regains 2/);
  });
  it("uses the produce's own level flag for the dice, not the eater's level", async () => {
    const s = await eaterSetup({ held: [produceItem({ level: 5 })], level: 1 });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
    expect(rollFormulas).toEqual(["3d4 + 11"]);
  });
  it("a stale candidate is refused: the effect arrived since the offer, or the produce was removed", async () => {
    const a = await eaterSetup();
    await getPendingAgentTurn(a.combat);
    a.attacker.actor.itemTypes.effect = [effectOn()];
    await applyAgentDecision(a.combat, "atk", "feat:pr1", "r");
    expect(a.attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(rollFormulas).toEqual([]);
    const b = await eaterSetup();
    await getPendingAgentTurn(b.combat);
    b.attacker.actor.itemTypes.consumable = [];
    await applyAgentDecision(b.combat, "atk", "feat:pr1", "r");
    expect(rollFormulas).toEqual([]);
  });
  for (const live of [false, true]) {
    it(`an undead holder is not offered Eat produce (${live ? "Set traits" : "Array traits"}): an offer choice, not a rule`, () => {
      const { attacker } = setup({ live });
      creature(attacker, { held: [produceItem()], traits: ["undead"], live });
      attacker.actor.traits = live ? new Set(["undead"]) : ["undead"];
      expect(computeEatProduceEntries(attacker.actor, turn())).toEqual([]);
    });
    it(`the executor still lets an undead creature eat it: vitality DAMAGE through the DamageRoll path, the piece consumed, the effect applied (${live ? "Set traits" : "Array traits"})`, async () => {
      rollTotals = [9];
      const defeat = vi.fn(async () => {});
      const s = await eaterSetup({ hp: 18, max: 20, live });
      s.attacker.actor.traits = live ? new Set(["undead"]) : ["undead"];
      const result = await executeEatProduce(s.combat, s.attacker, { itemId: "pr1" }, { defeat });
      expect(result).toMatchObject({ performed: true, attacks: 0 });
      expect(result.text).toMatch(/9 vitality damage/);
      expect(damageRollFormulas).toEqual(["(2d4 + 6)[vitality]"]);
      expect(rollFormulas).toEqual([]); // never the healing Roll
      const arg = s.attacker.actor.applyDamage.mock.calls[0][0];
      expect(typeof arg.damage).toBe("object"); // a DamageRoll, so pf2e's own IWR decides how vitality lands
      expect(s.attacker.actor.system.attributes.hp.value).toBe(9);
      expect(s.attacker.actor.createEmbeddedDocuments.mock.calls.some((c) => c[1][0].type === "effect")).toBe(true);
      expect(s.attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["pr1"]);
      expect(defeat).toHaveBeenCalledWith(s.attacker);
    });
  }
  it("an undead eater whose vitality damage cannot be rolled (no DamageRoll class) keeps the piece and rolls the effect back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await eaterSetup();
    s.attacker.actor.traits = ["undead"];
    globalThis.CONFIG = { Dice: { rolls: [] } };
    s.attacker.actor.createEmbeddedDocuments = vi.fn(async () => [{ id: "newfx", type: "effect" }]);
    expect(await executeEatProduce(s.combat, s.attacker, { itemId: "pr1" })).toEqual({ performed: false });
    expect(s.attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["newfx"]);
    expect(s.attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalledWith("Item", ["pr1"]);
  });
  it("a living creature still takes the healing path (no DamageRoll)", async () => {
    const s = await eaterSetup();
    await executeEatProduce(s.combat, s.attacker, { itemId: "pr1" });
    expect(damageRollFormulas).toEqual([]);
    expect(rollFormulas).toEqual(["2d4 + 6"]);
  });
  it("a second piece is refused while the effect lasts, called directly too", async () => {
    const s = await eaterSetup({ held: [produceItem(), produceItem({ id: "pr2" })], effects: [effectOn()] });
    const result = await executeEatProduce(s.combat, s.attacker, { itemId: "pr2" });
    expect(result).toEqual({ performed: false });
    expect(s.attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a failing effect creation (or a missing pack effect) leaves the produce, heals nothing and spends no action", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await eaterSetup();
    a.attacker.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await getPendingAgentTurn(a.combat);
    await applyAgentDecision(a.combat, "atk", "feat:pr1", "r");
    expect(a.attacker.actor.system.attributes.hp.value).toBe(8);
    expect(a.attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(a.combat).actionsRemaining).toBe(3);
    const b = await eaterSetup({ effectDoc: null });
    await getPendingAgentTurn(b.combat);
    await applyAgentDecision(b.combat, "atk", "feat:pr1", "r");
    expect(b.attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(b.combat).actionsRemaining).toBe(3);
  });
  it("a failing heal rolls the effect back and keeps the produce", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await eaterSetup();
    s.attacker.actor.applyDamage = vi.fn(async () => { throw new Error("denied"); });
    s.attacker.actor.createEmbeddedDocuments = vi.fn(async () => [{ id: "newfx", type: "effect" }]);
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
    expect(s.attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["newfx"]);
    expect(s.attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalledWith("Item", ["pr1"]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
  it("a grower that no longer resolves falls back to the eater as the effect's origin (the resistance still scales from a level)", async () => {
    const s = await eaterSetup({ held: [produceItem({ grower: "gone" })] });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:pr1", "r");
    const fx = s.attacker.actor.createEmbeddedDocuments.mock.calls.find((c) => c[1][0].type === "effect")[1][0];
    expect(fx.system.context.origin.actor).toBe("Actor.atk");
  });
});

describe("withering (#2170): the registered hooks", () => {
  function hooksFor({ gm = true } = {}) {
    const handlers = {};
    registerFreshProduceHooks({ on: (name, fn) => { handlers[name] = fn; } }, {
      isActiveGM: () => gm, actorOf: (m) => (m?.speaker?.actor === "p1" ? playerActor : null), fromUuid: async (u) => (u === "Actor.p1.Item.pr9" ? playerItem : null),
    });
    return handlers;
  }
  let playerActor; let playerItem;
  function world({ round = 2 } = {}) {
    installGlobals();
    const mk = (id, held) => ({ id, name: id, isDefeated: false, actor: { id, uuid: `Actor.${id}`, name: id, itemTypes: { consumable: held, effect: [] }, deleteEmbeddedDocuments: vi.fn(async () => []) } });
    const mine = produceItem({ id: "mine", grower: "k", round: 1 });
    const fresh = produceItem({ id: "fresh", grower: "k", round: 2 });
    const theirs = produceItem({ id: "theirs", grower: "other", round: 1 });
    const unflagged = { id: "plain", type: "consumable", flags: {} };
    const k = mk("k", []);
    const ally = mk("ally", [mine, fresh, theirs, unflagged]);
    const combat = { id: "combat-1", round, combatants: [k, ally] };
    k.combat = combat; ally.combat = combat;
    return { combat, k, ally };
  }
  it("registers startTurn, deleteCombat and createChatMessage handlers", () => {
    const handlers = hooksFor();
    expect(Object.keys(handlers).sort()).toEqual(["createChatMessage", "deleteCombat", "pf2e.startTurn"]);
  });
  it("at the grower's next turn start, its produce from an older round is deleted with a chat note; this round's, another grower's and unflagged items stay", async () => {
    const { k, ally } = world();
    await hooksFor()["pf2e.startTurn"](k);
    expect(ally.actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(ally.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["mine"]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/withers/) }));
  });
  it("another creature's turn start withers nothing; a non-GM client does nothing; a throwing delete is logged, not thrown", async () => {
    const { ally } = world();
    await hooksFor()["pf2e.startTurn"](ally);
    expect(ally.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const b = world();
    await hooksFor({ gm: false })["pf2e.startTurn"](b.k);
    expect(b.ally.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const c = world();
    c.ally.actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("x"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(hooksFor()["pf2e.startTurn"](c.k)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
  });
  it("witherProduce returns the deleted count and never throws on junk", async () => {
    const { combat, k } = world();
    expect(await witherProduce(combat, { growerId: "k", round: 2 })).toBe(1);
    expect(await witherProduce(null, { growerId: "k", round: 2 })).toBe(0);
    expect(await witherProduce({ combatants: [null, {}] }, { growerId: "k", round: 2 })).toBe(0);
    void k;
  });
  it("when the combat ends, every piece it grew withers (the grower's next turn never comes)", async () => {
    const { combat, ally } = world({ round: 1 });
    await hooksFor().deleteCombat(combat);
    expect(ally.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", expect.arrayContaining(["mine", "fresh", "theirs"]));
    expect(ally.actor.deleteEmbeddedDocuments.mock.calls[0][1]).not.toContain("plain");
  });
  it("a non-GM client does nothing at combat end", async () => {
    const { combat, ally } = world({ round: 1 });
    await hooksFor({ gm: false }).deleteCombat(combat);
    expect(ally.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("produce from another combat survives this combat's end", async () => {
    const { combat, ally } = world();
    ally.actor.itemTypes.consumable = [produceItem({ id: "elsewhere", combatId: "combat-9" })];
    await hooksFor().deleteCombat(combat);
    expect(ally.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("a player's own use (#2170): the use card", () => {
  const card = (over = {}) => ({ speaker: { actor: "p1" }, flags: { pf2e: { origin: { uuid: "Actor.p1.Item.pr9", type: "consumable" } } }, ...over });
  function world({ gm = true, held = produceItem({ id: "pr9" }), effects = [], hasEffect = false } = {}) {
    installGlobals();
    const actor = { id: "p1", uuid: "Actor.p1", itemTypes: { effect: hasEffect ? [effectOn()] : effects, consumable: [] }, createEmbeddedDocuments: vi.fn(async () => [{}]) };
    globalThis.fromUuid = vi.fn(async (u) => (u === FRESH_PRODUCE_EFFECT_UUID ? { toObject: () => structuredClone(realEffect()) } : u === "Actor.atk" ? { uuid: "Actor.atk", level: 3 } : null));
    const deps = { isActiveGM: () => gm, actorOf: (m) => (m?.speaker?.actor === "p1" ? actor : null), fromUuid: async (u) => (u === "Actor.p1.Item.pr9" ? held : null) };
    return { actor, deps };
  }
  it.skipIf(!data.ok)("applies Effect: Fresh Produce once to the speaker for a flagged produce card, with the grower as origin", async () => {
    const { actor, deps } = world();
    await handleProduceUse(card(), deps);
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(actor.createEmbeddedDocuments.mock.calls[0][1][0]).toMatchObject({ name: "Effect: Fresh Produce", system: { context: { origin: { actor: "Actor.atk" } } } });
  });
  it.skipIf(!data.ok)("ignores an unflagged consumable, a card of the module's own, a non-GM client, an actor that already has the effect, and junk", async () => {
    const a = world({ held: { id: "pr9", type: "consumable", flags: {} } });
    await handleProduceUse(card(), a.deps);
    const b = world();
    await handleProduceUse(card({ flags: { pf2e: card().flags.pf2e, [MODULE_ID]: { [PRODUCE_CARD_FLAG]: true } } }), b.deps);
    const c = world({ gm: false });
    await handleProduceUse(card(), c.deps);
    const d = world({ hasEffect: true });
    await handleProduceUse(card(), d.deps);
    for (const w of [a, b, c, d]) expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const e = world();
    for (const junk of [null, {}, { flags: {} }, { speaker: {}, flags: { pf2e: { origin: {} } } }, card({ speaker: { actor: "nobody" } })]) await expect(handleProduceUse(junk, e.deps)).resolves.toBeUndefined();
    expect(e.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("an error is logged, not thrown", async () => {
    const { actor, deps } = world();
    actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleProduceUse(card(), deps)).resolves.toBeUndefined();
    expect(warn.mock.calls.length + err.mock.calls.length).toBeGreaterThan(0);
  });
});

describe("wiring (#2170)", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("module.mjs registers the hooks at load, behind safeRegister, with the GM gate", () => {
    const text = src("module.mjs");
    expect(text).toMatch(/import \{ registerFreshProduceHooks \} from "\.\/fresh-produce-feat\.mjs"/);
    expect(text).toMatch(/safeRegister\("registerFreshProduceHooks", \(\) => registerFreshProduceHooks\(Hooks, \{[^}]*isActiveGM: \(\) => game\.users\?\.activeGM\?\.isSelf/);
  });
  it("dungeon-combat.mjs only calls through: the entries, the two executors, no logic", () => {
    const text = src("dungeon-combat.mjs");
    expect(text).toMatch(/freshProduceEntries: computeFreshProduceEntries\(combat, combatant, turnState\)/);
    expect(text).toMatch(/eatProduceEntries: computeEatProduceEntries\(combatant\.actor, turnState\)/);
    expect(text).toMatch(/candidate\.kind === "freshProduce"\) return executeFreshProduceFeat\(combat, combatant, candidate\)/);
    expect(text).toMatch(/candidate\.kind === "eatProduce"\) return executeEatProduce\(combat, combatant, candidate, \{ defeat: applyDefeatIfReducedToZero \}\)/);
    expect(text).not.toMatch(/function (execute|compute)(FreshProduce|EatProduce)/); // the logic lives in fresh-produce-feat.mjs (#2388)
  });
});
