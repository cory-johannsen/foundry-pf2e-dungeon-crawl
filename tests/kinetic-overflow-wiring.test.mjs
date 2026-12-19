/**
 * #2915 Task 3: the overflow trait through the real seam. A live-shaped kineticist (the real Clear as Air item, Kinetic Aura effect,
 * Channel Elements) runs Clear as Air through applyAgentDecision; the aura goes, the round is recorded, a second overflow impulse the
 * same round is refused even after Channel Elements, and Channel Elements is offered again the next round.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { kineticState } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST } from "../scripts/feat-action-allowlist.mjs";
import { computeKineticAuraEntries, applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const data = checkPf2eDataDir();
const FEAT_FILE = `${data.packsDir}/feats/class/kineticist/level-6/clear-as-air.json`;
const realFeat = () => JSON.parse(readFileSync(FEAT_FILE, "utf8"));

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
const slugItem = (slug, type = "feat", extra = {}) => ({ id: `id-${slug}`, type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });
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
  const channel = slugItem("channel-elements", "action", { system: { slug: "channel-elements", actions: { value: 1 } } });
  const all = [...feats, channel, ...effectItems];
  return {
    id: "k", uuid: "Actor.k", type, level,
    items: live ? collectionOf(all) : all,
    itemTypes: { feat: feats, action: [channel], effect: effectItems },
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

function setup({ level = 6, flags = {}, effects = [], aura = true, live = false, picks = [{ type: "feat", slug: "clear-as-air", targetId: null, rationale: "r" }], channel = true } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
  attacker.initiative = 17;
  const base = kineticActor({ aura, level, effects, flags, live });
  const a = attacker.actor;
  Object.assign(a, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level, getActiveTokens: () => [{}] });
  a.itemTypes.feat = base.itemTypes.feat;
  a.itemTypes.action = base.itemTypes.action;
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

const auraGone = (attacker) => !kineticState(attacker.actor).auraActive;
/** The deleteEmbeddedDocuments stub of the document layer: removes the item from the live lists. */
function wireDelete(attacker) {
  const a = attacker.actor;
  a.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    a.itemTypes.effect = a.itemTypes.effect.filter((e) => !ids.includes(e.id));
    const rest = [...a.items].filter((i) => !ids.includes(i.id));
    a.items = collectionOf(rest);
    a.rollOptions = { all: {} };
  });
}

describe.skipIf(!data.ok)("an overflow impulse through the real seam (#2915)", () => {
  it("Clear as Air deactivates the aura and records the round, though the candidate's gating traits are empty", async () => {
    const { attacker, combat, flags } = setup({ live: true });
    wireDelete(attacker);
    const candidate = (await getPendingAgentTurn(combat)).candidates.find((c) => c.id === "feat:ca1");
    expect(candidate.traits ?? []).not.toContain("overflow");
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    expect(attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["id-effect-kinetic-aura"]);
    expect(flags.overflowRound).toBe(combat.round);
    expect(auraGone(attacker)).toBe(true);
  });
  it("a failed Clear as Air (effect creation throws) neither records nor deactivates", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { attacker, combat, flags } = setup({ live: true });
    wireDelete(attacker);
    attacker.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    expect(flags.overflowRound).toBeUndefined();
    expect(attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(auraGone(attacker)).toBe(false);
  });
  it("a non-overflow impulse changes nothing", async () => {
    const { attacker, combat, flags } = setup({ live: true });
    wireDelete(attacker);
    const item = attacker.actor.itemTypes.feat.find((f) => f.slug === "clear-as-air");
    item.system.traits.value = item.system.traits.value.filter((t) => t !== "overflow");
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    expect(flags.overflowRound).toBeUndefined();
    expect(attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("the round after: Channel Elements is offered, the same round it is not (the overflow gate blocks Clear as Air)", async () => {
    const { attacker, combat, flags } = setup({ live: true });
    wireDelete(attacker);
    attacker.actor.combat = { round: 5 };
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "atk", "feat:ca1", "r");
    const round = flags.overflowRound;
    attacker.actor.combat = { round };
    globalThis.game.combat = { round };
    expect(computeKineticAuraEntries(attacker.actor, [], { actionsRemaining: 3 })).toEqual([]);
    attacker.actor.combat = { round: round + 1 };
    globalThis.game.combat = { round: round + 1 };
    expect(computeKineticAuraEntries(attacker.actor, [], { actionsRemaining: 3 })).toHaveLength(1);
  });
});

describe("the allowlist never holds an aura-linked stance impulse without an end-on-deactivation rule (#2915)", () => {
  it("lists no stance impulse today (add the rule before allowlisting one)", () => {
    const stances = [...FEAT_ALLOWLIST.kineticist].filter((slug) => {
      for (const pack of ["level-1", "level-2", "level-4", "level-6", "level-8"]) {
        try {
          const doc = JSON.parse(readFileSync(`${data.packsDir}/feats/class/kineticist/${pack}/${slug}.json`, "utf8"));
          return doc.system.traits.value.includes("stance") && doc.system.traits.value.includes("impulse");
        } catch { /* not in this level folder */ }
      }
      return false;
    });
    expect(stances, "a stance impulse is allowlisted: aura deactivation must end it (#2915)").toEqual([]);
  });
});
