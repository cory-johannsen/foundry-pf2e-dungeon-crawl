/**
 * #2167: Clear as Air through the real entries -- the reviewed allowlist entry and its text pin, the audit row, the vocabulary
 * entry (computeClearAsAirEntries via getPendingAgentTurn), the executor (applyAgentDecision), the AI turn card
 * (recordAgentAction), Sustain's extendClearAsAir, and the hostile-action handler (createChatMessage and the post-action step).
 * The feat is the real pf2e 8.7.2 pack item; stubs only for the Foundry document layer, in the plain AND live shape.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { classifyImpulseState, IMPULSE_STATE_REASONS } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META, featStateMeta } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { computeTargetedActionVocabularyEntries, applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { computeClearAsAirEntries, extendClearAsAir, handleHostileActionForClearAsAir, afterHostileActionForClearAsAir, registerClearAsAirHooks } from "../scripts/clear-as-air-feat.mjs";
import { INVISIBLE_UUID, CONCEALED_UUID, CLEAR_AS_AIR_HASH } from "../scripts/clear-as-air.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const data = checkPf2eDataDir();
const FEAT_FILE = `${data.packsDir}/feats/class/kineticist/level-6/clear-as-air.json`;
const realFeat = () => JSON.parse(readFileSync(FEAT_FILE, "utf8"));
const REQUIRES = [{ type: "auraActive" }, { type: "elementIs", element: "air" }];

function featItem(over = {}) {
  const doc = realFeat();
  const sys = doc.system;
  return {
    id: "ca1", type: "feat", slug: "clear-as-air", name: doc.name, uuid: "Actor.k.Item.ca1", img: "x.webp",
    traits: new Set(sys.traits.value), // live: a Set beside system.traits.value, an Array
    system: {
      slug: "clear-as-air", actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value },
      frequency: null, selfEffect: null, rules: [], description: { value: over.description ?? sys.description.value },
    },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
  };
}
const slugItem = (slug, type = "feat", extra = {}) => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });
const effectItem = (condition = "invisible", over = {}) => ({
  id: "fx-ca", type: "effect", slug: "effect-clear-as-air", name: "Effect: Clear as Air",
  system: { slug: "effect-clear-as-air", duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } },
  flags: { [MODULE_ID]: { agentSelfEffect: true, clearAsAir: { level: 6, appliedWorldTime: 1000, condition } } },
  delete: vi.fn(async () => {}), update: vi.fn(async () => {}), ...over,
});

/** A live-shaped Collection of items: Map-backed with get/find/filter/some/contents, iterable as values. */
function collectionOf(list) {
  const m = new Map(list.map((i) => [i.id ?? i.slug, i]));
  const c = { get: (id) => m.get(id) ?? null, find: (f) => list.find(f), filter: (f) => list.filter(f), some: (f) => list.some(f), map: (f) => list.map(f), contents: list, [Symbol.iterator]: () => list[Symbol.iterator]() };
  return c;
}

function kineticActor({ aura = true, level = 6, elements = ["air"], effects = [], flags = {}, feat = featItem(), live = false, type = "character" } = {}) {
  const gates = elements.map((e) => `${e}-gate`);
  const feats = [...["kinetic-gate", "kinetic-aura", ...gates].map((s) => slugItem(s)), feat];
  const effectItems = [...(aura ? [slugItem("effect-kinetic-aura", "effect")] : []), ...effects];
  const all = [...feats, ...effectItems];
  return {
    id: "k", uuid: "Actor.k", type, level,
    items: live ? collectionOf(all) : all,
    itemTypes: { feat: feats, action: [], effect: effectItems },
    flags: { pf2e: { kineticist: { elements } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": elements.length === 1 } },
    combat: { round: 2 },
    getFlag: (_s, k) => flags[k],
    setFlag: vi.fn(async (_s, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async () => {}),
    getActiveTokens: () => [{}],
    system: { actions: [] },
  };
}
const turn = (actionsRemaining = 3) => ({ actionsRemaining, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

describe.skipIf(!data.ok)("the shipped entry against the real 8.7.2 pack item (#2167)", () => {
  it("is allowlisted for the kineticist with reviewed requires and the hash pin", () => {
    expect(FEAT_ALLOWLIST.kineticist.has("clear-as-air")).toBe(true);
    expect(FEAT_STATE_META["clear-as-air"]).toEqual({ requires: REQUIRES, conditionSelf: { hash: CLEAR_AS_AIR_HASH } });
    expect(featStateMeta("clear-as-air")).not.toBeNull();
  });
  it("a malformed conditionSelf pin never half-applies", () => {
    const saved = FEAT_STATE_META["clear-as-air"];
    try {
      for (const bad of [{ hash: "xyz" }, {}, { hash: 5 }, null]) {
        FEAT_STATE_META["clear-as-air"] = { requires: REQUIRES, conditionSelf: bad };
        expect(featStateMeta("clear-as-air"), JSON.stringify(bad)).toBeNull();
      }
    } finally { FEAT_STATE_META["clear-as-air"] = saved; }
  });
  it("the real feat (2 actions, not 1) parses to a conditionSelf descriptor with the item's own cost", () => {
    expect(parseTargetedFeat(featItem())).toMatchObject({ shape: "conditionSelf", cost: 2, requires: REQUIRES, params: { hash: CLEAR_AS_AIR_HASH } });
  });
  it("a metadata hash that is not the reviewed one disables the entry", () => {
    const meta = { requires: REQUIRES, conditionSelf: { hash: "00000000000000" } };
    expect(explainTargetedFeat(featItem(), { stateMeta: meta }).reason).toBe("clear as air metadata disagrees with the feat text");
  });
  it("any change to the text disables the entry (the hash is the pin)", () => {
    const real = realFeat().system.description.value;
    for (const drifted of [real.replace("10 minutes", "1 minute"), real.replace("Level (16th)", "Level (14th)"), real + "<p>Extra.</p>"]) {
      expect(explainTargetedFeat(featItem({ description: drifted })).descriptor).toBeNull();
      expect(explainTargetedFeat(featItem({ description: drifted })).reason).toBe("clear as air metadata disagrees with the feat text");
    }
  });
  it("the audit classifier reduces the real row to parses-with-state; a drifted row stays impulse-state with the drift reason", () => {
    const doc = realFeat();
    const entry = (description) => ({ type: "feat", slug: "clear-as-air", name: doc.name, actionType: "action", actions: 2, traits: doc.system.traits.value, frequency: null, description });
    expect(classifyImpulseState(entry(doc.system.description.value))).toMatchObject({ outcome: "parses-with-state", shape: "conditionSelf", requires: REQUIRES });
    const drift = classifyImpulseState(entry(doc.system.description.value.replace("10 minutes", "1 minute")));
    expect(drift).toMatchObject({ outcome: "impulse-state", reason: IMPULSE_STATE_REASONS["clear-as-air"] });
    expect(IMPULSE_STATE_REASONS["clear-as-air"]).toContain("#2167");
  });
});

describe.skipIf(!data.ok)("offering Clear as Air (#2167)", () => {
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`is offered with the aura up, 2 actions and no active effect (${shape}): the item's own cost`, () => {
      const [entry] = computeClearAsAirEntries(kineticActor({ live }), turn());
      expect(entry).toMatchObject({ itemId: "ca1", slug: "clear-as-air", cost: 2 });
      expect(entry.effectSummary).toMatch(/Invisible/);
    });
  }
  it("is not offered to a non-character (no NPC carries it), with the aura down, without 2 actions, with a drifted text, or for another element", () => {
    expect(computeClearAsAirEntries(kineticActor({ type: "npc" }), turn())).toEqual([]);
    expect(computeClearAsAirEntries(kineticActor({ aura: false }), turn())).toEqual([]);
    expect(computeClearAsAirEntries(kineticActor(), turn(1))).toEqual([]);
    expect(computeClearAsAirEntries(kineticActor({ feat: featItem({ description: realFeat().system.description.value + " x" }) }), turn())).toEqual([]);
    expect(computeClearAsAirEntries(kineticActor({ elements: ["fire"] }), turn())).toEqual([]);
    expect(computeClearAsAirEntries(null, turn())).toEqual([]);
  });
  it("is not offered while its own effect is active (a second use is Sustain, #2490)", () => {
    expect(computeClearAsAirEntries(kineticActor({ effects: [effectItem()] }), turn())).toEqual([]);
  });
  it("is not part of the generic targeted-action vocabulary", () => {
    expect(computeTargetedActionVocabularyEntries(kineticActor(), [], turn())).toEqual([]);
  });
  it("buildFeatVocabulary and buildFeatCandidates carry the entry; the kind is classified for #1554", () => {
    const [entry] = computeClearAsAirEntries(kineticActor(), turn());
    const vocab = buildFeatVocabulary({ clearAsAirEntries: [entry], turnState: turn() });
    expect(vocab).toEqual([expect.objectContaining({ type: "feat", kind: "clearAsAir", slug: "clear-as-air", targetId: null })]);
    const [c] = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: "clear-as-air", targetId: null, rationale: "go" }], opponents: [] });
    expect(c).toMatchObject({ id: "feat:ca1", kind: "clearAsAir", cost: 2 });
    expect(FEAT_KIND_CLASS.clearAsAir).toBe("other");
  });
});

function setup({ level = 6, flags = {}, effects = [], aura = true, live = false, picks = [{ type: "feat", slug: "clear-as-air", targetId: null, rationale: "r" }] } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
  attacker.initiative = 17;
  const base = kineticActor({ aura, level, effects, flags, live });
  const a = attacker.actor;
  Object.assign(a, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level, getActiveTokens: () => [{}] });
  a.itemTypes.feat = base.itemTypes.feat;
  a.itemTypes.effect = base.itemTypes.effect;
  a.getFlag = (_s, k) => flags[k];
  a.setFlag = vi.fn(async (_s, k, v) => { flags[k] = v; });
  a.unsetFlag = vi.fn(async () => {});
  a.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "e1", ...src }]);
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1 });
  Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  const combat = makeCombat(attacker, [foe], { picks });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  a.combat = combat;
  return { attacker, combat, flags, foe };
}
const created = (attacker) => attacker.actor.createEmbeddedDocuments.mock.calls[0]?.[1]?.[0];

describe.skipIf(!data.ok)("executing Clear as Air through the real entries (#2167)", () => {
  for (const live of [false, true]) {
    it(`is a real candidate only while the aura is up (${live ? "live-shaped" : "plain"})`, async () => {
      expect((await getPendingAgentTurn(setup({ live }).combat)).candidates.some((c) => c.id === "feat:ca1")).toBe(true);
      expect((await getPendingAgentTurn(setup({ live, aura: false }).combat)).candidates.some((c) => c.id === "feat:ca1")).toBe(false);
    });
  }
  it("first use: an Invisible effect to the end of the next turn, agent-tagged and combat-scoped, the flag written, 2 actions spent, the card says so", async () => {
    const { attacker, combat, flags } = setup();
    globalThis.game.time.worldTime = 1000;
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    const src = created(attacker);
    expect(src.system.rules).toEqual([{ key: "GrantItem", uuid: INVISIBLE_UUID, inMemoryOnly: true }]);
    expect(src.system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(src.system.start).toEqual({ value: 1000, initiative: 17 }); // counted from the actor's own turn
    expect(src.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true, clearAsAir: { level: 6, appliedWorldTime: 1000, condition: "invisible" } });
    expect(flags.clearAsAirLastUse).toBe(1000);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1 });
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toMatch(/Clear as Air.*Invisible/);
    expect(record.result.text).toContain("kinetic aura");
  });
  it("a reuse 300 s later is Concealed; 600 s later (and 700 s) Invisible again", async () => {
    for (const [last, now, uuid] of [[1000, 1300, CONCEALED_UUID], [1000, 1600, INVISIBLE_UUID], [1000, 1700, INVISIBLE_UUID]]) {
      const { attacker, combat, flags } = setup({ flags: { clearAsAirLastUse: last } });
      globalThis.game.time.worldTime = now;
      await getPendingAgentTurn(combat);
      await applyAgentDecision(combat, "atk", "feat:ca1", "r");
      expect(created(attacker).system.rules[0].uuid, `${now - last}s`).toBe(uuid);
      expect(flags.clearAsAirLastUse).toBe(now);
      const [record] = combat.getFlag(MODULE_ID, "agentLog");
      expect(record.result.text, `${now - last}s`).toMatch(uuid === CONCEALED_UUID ? /Concealed \(used again within 10 minutes\)/ : /: Invisible until/);
    }
  });
  it("a failing effect creation spends no action and writes no flag", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { attacker, combat, flags } = setup();
    attacker.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    expect(flags.clearAsAirLastUse).toBeUndefined();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
  it("a stale candidate (the effect already exists) is refused", async () => {
    const { attacker, combat } = setup();
    await getPendingAgentTurn(combat);
    attacker.actor.itemTypes.effect.push(effectItem());
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("extendClearAsAir: the one function Sustain (#2490) calls", () => {
  it("re-sets the duration to the end of the next turn from the actor's own initiative", async () => {
    installGlobals();
    globalThis.game.time.worldTime = 1006;
    const fx = effectItem();
    const actor = { id: "k", itemTypes: { effect: [fx] }, getFlag: () => undefined };
    const combat = { combatants: [{ id: "c", actor, initiative: 12 }] };
    expect(await extendClearAsAir(actor, { combat })).toBe(true);
    expect(fx.update).toHaveBeenCalledWith({ "system.start": { value: 1006, initiative: 12 }, "system.duration": { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } });
  });
  it("is false with no effect or when the update throws, never throws", async () => {
    installGlobals();
    expect(await extendClearAsAir({ itemTypes: { effect: [] } }, { combat: null })).toBe(false);
    expect(await extendClearAsAir(null, {})).toBe(false);
    const fx = effectItem("invisible", { update: vi.fn(async () => { throw new Error("x"); }) });
    expect(await extendClearAsAir({ itemTypes: { effect: [fx] } }, { combat: null })).toBe(false);
  });
});

describe("hostile actions end or weaken it (#2167)", () => {
  const atkMsg = (over = {}) => ({ speaker: { actor: "k" }, flags: { pf2e: { context: { type: "attack-roll", options: ["item:trait:attack"], ...over } } } });
  function world({ level = 6, condition = "invisible", gm = true } = {}) {
    installGlobals();
    globalThis.game.time.worldTime = 1100;
    const fx = effectItem(condition);
    const actor = { id: "k", uuid: "Actor.k", level, itemTypes: { effect: [fx] }, createEmbeddedDocuments: vi.fn(async () => [{}]), deleteEmbeddedDocuments: vi.fn(async () => {}) };
    const combat = { combatants: [{ id: "c", actor, initiative: 9 }] };
    const deps = { isActiveGM: () => gm, actorOf: (m) => (m?.speaker?.actor === "k" ? actor : null), activeCombat: () => combat };
    return { fx, actor, combat, deps };
  }
  it("level 6: a hostile attack roll deletes the effect once; a heal roll does not", async () => {
    const { fx, deps } = world();
    const ctx = (type, options = []) => ({ speaker: { actor: "k" }, flags: { pf2e: { context: { type, options } } } });
    await handleHostileActionForClearAsAir(ctx("saving-throw"), deps);
    await handleHostileActionForClearAsAir(ctx("skill-check", ["action:treat-wounds"]), deps);
    await handleHostileActionForClearAsAir({ ...ctx("damage-roll"), rolls: [{ kinds: new Set(["healing"]) }] }, deps); // a healing-only damage roll
    expect(fx.delete).not.toHaveBeenCalled();
    await handleHostileActionForClearAsAir(atkMsg(), deps);
    expect(fx.delete).toHaveBeenCalledTimes(1);
  });
  it("a Demoralize or Feint skill check is hostile (an Array of options); a Seek is not", async () => {
    for (const [options, hostile] of [[["action:demoralize"], true], [["action:feint"], true], [["action:seek"], false]]) {
      const { fx, deps } = world();
      await handleHostileActionForClearAsAir({ speaker: { actor: "k" }, flags: { pf2e: { context: { type: "skill-check", options } } } }, deps);
      expect(fx.delete.mock.calls.length, options[0]).toBe(hostile ? 1 : 0);
    }
  });
  it("level 10: an Invisible effect is replaced by a Concealed one to the start of the next turn; a second hostile roll leaves it", async () => {
    const { fx, actor, deps } = world({ level: 10 });
    await handleHostileActionForClearAsAir(atkMsg(), deps);
    expect(fx.delete).toHaveBeenCalledTimes(1);
    const src = actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(src.system.rules[0].uuid).toBe(CONCEALED_UUID);
    expect(src.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
    expect(src.system.start).toEqual({ value: 1100, initiative: 9 });
    expect(src.flags[MODULE_ID]).toMatchObject({ endsWithCombat: true, clearAsAir: { condition: "concealed" } });
    const second = world({ level: 10, condition: "concealed" });
    await handleHostileActionForClearAsAir(atkMsg(), second.deps);
    expect(second.fx.delete).not.toHaveBeenCalled();
    expect(second.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("level 16: nothing changes", async () => {
    const { fx, actor, deps } = world({ level: 16 });
    await handleHostileActionForClearAsAir(atkMsg(), deps);
    expect(fx.delete).not.toHaveBeenCalled();
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a roll by another actor, a non-GM client, and a message without a context do nothing; an error is logged, not thrown", async () => {
    const a = world();
    await handleHostileActionForClearAsAir({ ...atkMsg(), speaker: { actor: "other" } }, a.deps);
    const b = world({ gm: false });
    await handleHostileActionForClearAsAir(atkMsg(), b.deps);
    await handleHostileActionForClearAsAir({ speaker: { actor: "k" }, flags: {} }, a.deps);
    await handleHostileActionForClearAsAir(null, a.deps);
    expect(a.fx.delete).not.toHaveBeenCalled();
    expect(b.fx.delete).not.toHaveBeenCalled();
    const c = world();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    c.fx.delete = vi.fn(async () => { throw new Error("boom"); });
    await expect(handleHostileActionForClearAsAir(atkMsg(), c.deps)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
  it("the post-action step (an AI candidate with hostile targets) applies the same tiers, and is idempotent after the roll hook", async () => {
    const { fx, deps, actor, combat } = world();
    await afterHostileActionForClearAsAir(actor, { combat });
    expect(fx.delete).toHaveBeenCalledTimes(1);
    actor.itemTypes.effect.length = 0; // the roll hook already removed it
    await afterHostileActionForClearAsAir(actor, { combat });
    expect(fx.delete).toHaveBeenCalledTimes(1);
    void deps;
  });
  it("registerClearAsAirHooks registers the one createChatMessage handler", () => {
    const Hooks = { on: vi.fn() };
    registerClearAsAirHooks(Hooks, { isActiveGM: () => true, actorOf: () => null, activeCombat: () => null });
    expect(Hooks.on).toHaveBeenCalledWith("createChatMessage", expect.any(Function));
  });
});

describe.skipIf(!data.ok)("an AI Strike while Invisible ends the effect after the Strike completes (#2167)", () => {
  /** The Strike's roll and damage mocks post the messages the system would (module-rolled, as withModuleRoll marks them), through the real createChatMessage handler. */
  async function strikeRun({ level, live = false, msgFlags = { [MODULE_ID]: { moduleRolled: true } } }) {
    const fx = effectItem();
    const { attacker, combat } = setup({ level, live, effects: [fx], picks: [{ type: "strike", targetId: "opp", rationale: "r" }] });
    const deps = { isActiveGM: () => true, actorOf: () => attacker.actor, activeCombat: () => combat };
    const seen = [];
    const post = (type, name) => async () => {
      await handleHostileActionForClearAsAir({ speaker: { actor: "atk" }, flags: { ...msgFlags, pf2e: { context: { type, options: ["item:trait:attack"] } } } }, deps);
      seen.push(`${name}:${fx.delete.mock.calls.length}`);
    };
    const strikeAction = attacker.actor.system.actions[0];
    strikeAction.variants.forEach((v) => { v.roll = vi.fn(post("attack-roll", "attack")); });
    strikeAction.damage = vi.fn(post("damage-roll", "damage"));
    strikeAction.critical = vi.fn(post("damage-roll", "damage"));
    await getPendingAgentTurn(combat);
    const strike = (await getPendingAgentTurn(combat)).candidates.find((c) => c.type === "strike");
    expect(strike, "a strike candidate").toBeTruthy();
    await applyAgentDecision(combat, "atk", strike.id, "r");
    return { fx, seen };
  }
  for (const live of [false, true]) {
    const shape = live ? "live-shaped" : "plain";
    it(`level 6 (${shape}): the module-rolled attack and damage messages leave the effect on; it is gone once the Strike has resolved`, async () => {
      const { fx, seen } = await strikeRun({ level: 6, live });
      expect(seen.length, "the Strike rolled").toBeGreaterThan(0);
      for (const entry of seen) expect(entry.endsWith(":0"), `${entry}: still invisible while the Strike resolves`).toBe(true);
      expect(fx.delete.mock.calls.length).toBe(1);
    });
    it(`level 6 (${shape}): a miss (an attack roll and no damage roll) ends it after the attack`, async () => {
      const { fx, seen } = await strikeRun({ level: 6, live });
      expect(seen[0]).toBe("attack:0");
      expect(fx.delete.mock.calls.length).toBe(1);
    });
  }
  it("level 16 keeps the effect through and after the Strike", async () => {
    const { fx } = await strikeRun({ level: 16 });
    expect(fx.delete).not.toHaveBeenCalled();
  });
  it("a roll message NOT marked module-rolled (a hand roll by the actor) still ends it at the roll, as before", async () => {
    const { seen } = await strikeRun({ level: 6, msgFlags: {} });
    expect(seen[0]).toBe("attack:1");
  });
  it("the module-rolled flag is the only thing the handler skips", async () => {
    const fx = effectItem();
    const actor = { id: "k", level: 6, itemTypes: { effect: [fx] } };
    const deps = { isActiveGM: () => true, actorOf: () => actor, activeCombat: () => null };
    const ctx = { type: "attack-roll", options: [] };
    await handleHostileActionForClearAsAir({ speaker: { actor: "k" }, flags: { [MODULE_ID]: { moduleRolled: true }, pf2e: { context: ctx } } }, deps);
    expect(fx.delete).not.toHaveBeenCalled();
    await handleHostileActionForClearAsAir({ speaker: { actor: "k" }, flags: { [MODULE_ID]: { moduleRolled: false }, pf2e: { context: ctx } } }, deps);
    expect(fx.delete).toHaveBeenCalledTimes(1);
  });
});
