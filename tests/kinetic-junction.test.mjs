// #1120: once-per-round impulse junctions -- the reviewed data table pinned to
// the real pf2e 8.5.0 kinetic-gate text (tests/fixtures/kinetic-junction-text.json),
// the pure runJunction step, and its place BEFORE an impulse's other effects in
// executeTargetedActionFeat. Impulse slugs are FIXTURES; nothing real is allowlisted.
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { loadJunctions, runJunction, extractJunctionText, junctionTextHash, kineticState, junctionRoundOf } from "../scripts/kinetic-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META } from "../scripts/feat-action-allowlist.mjs";
import { applyAgentDecision, getPendingAgentTurn, setKineticJunctions } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const RAW = load("data/kinetic-junctions.json");
const TEXT = load("tests/fixtures/kinetic-junction-text.json");
const plain = (html) => html.replace(/<[^>]*>/g, " ").replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/\s+/g, " ").trim();
const ELEMENTS = ["air", "earth", "fire", "metal", "water", "wood"];

describe("data/kinetic-junctions.json (reviewed, pinned)", () => {
  it("validates against its schema", () => {
    const v = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/kinetic-junctions.schema.json"));
    expect(v(RAW), JSON.stringify(v.errors)).toBe(true);
  });
  it("has one reviewed entry per element, each sourceText a verbatim sentence of the real kinetic-gate text, each hash matching it", () => {
    expect(RAW.entries.map((e) => e.element)).toEqual(ELEMENTS);
    const gate = plain(TEXT.gate.description);
    for (const e of RAW.entries) {
      expect(e.reviewed).toBe(true);
      expect(gate).toContain(e.sourceText);
      expect(e.textHash).toBe(junctionTextHash(e.sourceText));
      expect(extractJunctionText(TEXT.gate.description, e.element)).toBe(e.sourceText);
    }
  });
  it("authors descriptors only where the text is a self effect the module can apply: earth (+1 AC) and wood (temp HP), pinned to the real effect items", () => {
    const withDescriptor = RAW.entries.filter((e) => e.descriptor).map((e) => e.element);
    expect(withDescriptor).toEqual(["earth", "wood"]);
    for (const [el, slug] of [["earth", "effect-earth-impulse-junction"], ["wood", "effect-wood-impulse-junction"]]) {
      const d = RAW.entries.find((e) => e.element === el).descriptor;
      expect(d).toEqual({ kind: "applyEffect", effectSlug: slug, effectUuid: TEXT.effects[slug].uuid });
    }
    expect(TEXT.effects["effect-earth-impulse-junction"].rules).toEqual([expect.objectContaining({ key: "FlatModifier", selector: "ac", type: "circumstance", value: 1 })]);
    expect(TEXT.effects["effect-wood-impulse-junction"].rules).toEqual([expect.objectContaining({ key: "TempHP", value: "@actor.level" })]);
    for (const e of RAW.entries.filter((x) => !x.descriptor)) expect(e.note).toMatch(/\S/);
  });
});

describe("loadJunctions", () => {
  it("returns a Map keyed by element", () => {
    const m = loadJunctions(RAW);
    expect([...m.keys()]).toEqual(ELEMENTS);
    expect(m.get("earth").descriptor.kind).toBe("applyEffect");
  });
  it("a stale textHash (drift against the live kinetic-gate text) disables that element's descriptor with a reason", () => {
    const drifted = TEXT.gate.description.replace("+1 circumstance bonus to AC", "+2 circumstance bonus to AC");
    const m = loadJunctions(RAW, { gateDescription: drifted });
    expect(m.get("earth")).toMatchObject({ descriptor: null, disabled: expect.stringMatching(/text changed/) });
    expect(m.get("wood").descriptor).not.toBeNull();
    // unchanged live text keeps everything
    expect(loadJunctions(RAW, { gateDescription: TEXT.gate.description }).get("earth").descriptor).not.toBeNull();
  });
  it("rejects malformed tables (empty map, no throw)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of [null, {}, { entries: [{ element: "plasma" }] }, { version: 1, entries: [{ element: "fire", reviewed: false, textHash: "x", sourceText: "s", descriptor: null }] }]) {
      expect(loadJunctions(bad).size).toBe(0);
    }
  });
});

const item = (slug, type = "feat") => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } } });
function actor({ flags = {}, round = 2, element = "earth" } = {}) {
  const items = ["kinetic-gate", "kinetic-aura", `${element}-gate`, "effect-kinetic-aura"].map((s) => item(s, s.startsWith("effect-") ? "effect" : "feat"));
  return {
    id: "k", uuid: "Actor.k", type: "character", level: 5, items,
    flags: { pf2e: { kineticist: { elements: [element] } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": true } },
    combat: { round },
    getFlag: (_s, k) => flags[k],
    setFlag: vi.fn(async (_s, k, v) => { flags[k] = v; }),
  };
}
const map = () => loadJunctions(RAW);

describe("runJunction", () => {
  it("applies the element's descriptor, marks the round used, and reports applied", async () => {
    const a = actor();
    const applyEffect = vi.fn(async () => true);
    const r = await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 2 }, round: 2, deps: { junctions: map(), applyEffect } });
    expect(r.applied).toBe(true);
    expect(applyEffect).toHaveBeenCalledWith(expect.objectContaining({ kind: "applyEffect", effectSlug: "effect-earth-impulse-junction" }));
    expect(junctionRoundOf(a)).toBe(2);
  });
  it("is not applied for a 1-action impulse, a non-junction element, or a second time in the same round", async () => {
    const a = actor();
    const applyEffect = vi.fn(async () => true);
    const deps = { junctions: map(), applyEffect };
    expect((await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 1 }, round: 2, deps })).applied).toBe(false);
    expect((await runJunction({ combatant: { actor: a }, impulse: { element: "fire", cost: 2 }, round: 2, deps })).applied).toBe(false);
    expect((await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 2 }, round: 2, deps })).applied).toBe(true);
    const again = await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 3 }, round: 2, deps });
    expect(again).toMatchObject({ applied: false, skipped: "unavailable" });
    expect(applyEffect).toHaveBeenCalledTimes(1);
  });
  it("a stale junctionRound from an earlier round reads as unused", async () => {
    const a = actor({ flags: { junctionRound: 1 }, round: 2 });
    expect(kineticState(a).junctionUsedThisRound).toBe(false);
    const r = await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 2 }, round: 2, deps: { junctions: map(), applyEffect: async () => true } });
    expect(r.applied).toBe(true);
  });
  it("an element with no reviewed descriptor is skipped with a GM note (the round is still spent)", async () => {
    const a = actor({ element: "fire" });
    const r = await runJunction({ combatant: { actor: a }, impulse: { element: "fire", cost: 2 }, round: 2, deps: { junctions: map(), applyEffect: vi.fn() } });
    expect(r.applied).toBe(false);
    expect(r.note).toMatch(/fire/i);
    expect(r.note).toMatch(/by hand|adjudicate/i);
    expect(junctionRoundOf(a)).toBe(2);
  });
  it("a failing effect write is logged and reported, never thrown", async () => {
    const err = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = actor();
    const r = await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 2 }, round: 2, deps: { junctions: map(), applyEffect: async () => { throw new Error("denied"); } } });
    expect(r).toMatchObject({ applied: false });
    expect(r.note).toMatch(/denied/);
    expect(err).toHaveBeenCalled();
  });
  it("a disabled (drifted) descriptor is skipped with the drift reason", async () => {
    const drifted = TEXT.gate.description.replace("+1 circumstance bonus to AC", "+2 circumstance bonus to AC");
    const a = actor();
    const r = await runJunction({ combatant: { actor: a }, impulse: { element: "earth", cost: 2 }, round: 2, deps: { junctions: loadJunctions(RAW, { gateDescription: drifted }), applyEffect: vi.fn() } });
    expect(r.applied).toBe(false);
    expect(r.note).toMatch(/text changed/);
  });
});

// --- integration: the junction step sits BEFORE the impulse's own effects ----------------------

const SLUG = "test-earth-impulse";
const STRIKE = "Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.";
function impulseItem(actions = 2) {
  return {
    id: "imp1", slug: SLUG, name: "Test Earth Impulse", uuid: "Actor.atk.Item.imp1", type: "feat", img: "x.webp",
    system: { actionType: { value: "action" }, actions: { value: actions }, traits: { value: ["kineticist", "impulse", "earth", "primal"] }, frequency: null, selfEffect: null, rules: [], description: { value: `<p><strong>Requirements</strong> Your kinetic aura is active.</p><hr /><p>${STRIKE}</p>` } },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
function setup({ actions = 2, junctionFlags = {}, effectFails = false } = {}) {
  const calls = [];
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const strike = makeStrike(weapon);
  for (const v of strike.variants) v.roll = vi.fn(async () => { calls.push("impulse"); game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
  strike.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  strike.critical = strike.damage;
  const imp = impulseItem(actions);
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", feat: [imp], actions: [strike] });
  const a = attacker.actor;
  const slugs = ["kinetic-gate", "kinetic-aura", "earth-gate", "effect-kinetic-aura"];
  a.items = slugs.map((s) => item(s, s.startsWith("effect-") ? "effect" : "feat"));
  a.itemTypes.feat = [...a.itemTypes.feat, ...a.items.filter((i) => i.type === "feat")];
  a.itemTypes.effect = a.items.filter((i) => i.type === "effect");
  a.flags = { pf2e: { kineticist: { elements: ["earth"] } } };
  a.rollOptions = { all: { "kinetic-gate:initial:single-gate": true } };
  a.level = 5; a.getActiveTokens = () => [{}];
  const flags = { ...junctionFlags };
  a.getFlag = (_s, k) => flags[k];
  a.setFlag = vi.fn(async (_s, k, v) => { flags[k] = v; calls.push(`flag:${k}`); });
  a.createEmbeddedDocuments = vi.fn(async (_t, [src]) => { calls.push("junction-effect"); if (effectFails) throw new Error("denied"); return [{ id: "e1", ...src }]; });
  a.deleteEmbeddedDocuments = vi.fn(async () => []);
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 0, disposition: 1 });
  Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foe.toggleDefeated = vi.fn(async () => {});
  const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug: SLUG, targetId: "opp", rationale: "r" }] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  a.combat = combat;
  return { attacker, foe, combat, calls, flags };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.fromUuid = vi.fn(async (uuid) => ({ uuid, name: "Effect", slug: "x", toObject: () => ({ name: "Effect", type: "effect", system: { rules: [], slug: "x" }, flags: {} }) }));
  FEAT_ALLOWLIST.kineticist.add(SLUG);
  FEAT_STATE_META[SLUG] = { requires: [{ type: "auraActive" }, { type: "elementIs", element: "earth" }] };
  setKineticJunctions(loadJunctions(RAW));
});
afterEach(() => {
  FEAT_ALLOWLIST.kineticist.delete(SLUG);
  delete FEAT_STATE_META[SLUG];
  setKineticJunctions(null);
});

describe("junction step in the impulse executor (#1120)", () => {
  it("fires BEFORE the impulse's own Strike, once, and records the round", async () => {
    const { combat, calls, flags } = setup();
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.some((c) => c.id === "feat:imp1:opp")).toBe(true);
    await applyAgentDecision(combat, "atk", "feat:imp1:opp", "r");
    expect(calls.indexOf("junction-effect")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("junction-effect")).toBeLessThan(calls.indexOf("impulse"));
    expect(flags.junctionRound).toBe(combat.round);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1 });
  });
  it("a second junction in the same round is not applied", async () => {
    const { combat, calls } = setup({ junctionFlags: { junctionRound: 1 } });
    await applyAgentDecision(combat, "atk", "feat:imp1:opp", "r");
    expect(calls).not.toContain("junction-effect");
    expect(calls).toContain("impulse");
  });
  it("a 1-action impulse triggers no junction", async () => {
    const { combat, calls } = setup({ actions: 1 });
    await applyAgentDecision(combat, "atk", "feat:imp1:opp", "r");
    expect(calls).not.toContain("junction-effect");
    expect(calls).toContain("impulse");
  });
  it("a failing junction is logged and the impulse still resolves", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { combat, calls } = setup({ effectFails: true });
    await applyAgentDecision(combat, "atk", "feat:imp1:opp", "r");
    expect(calls).toContain("impulse");
    expect(turnState(combat).actionsRemaining).toBe(1);
  });
  it("when the aura goes down between the offer and the execution, the impulse does not resolve and no action is spent", async () => {
    const { attacker, combat, calls } = setup();
    const { afterCandidateRebuild } = await import("./helpers/after-candidate-rebuild.mjs");
    afterCandidateRebuild(combat, () => {
      attacker.actor.items = attacker.actor.items.filter((i) => i.slug !== "effect-kinetic-aura");
    });
    await applyAgentDecision(combat, "atk", "feat:imp1:opp", "r");
    expect(calls).not.toContain("impulse");
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});
