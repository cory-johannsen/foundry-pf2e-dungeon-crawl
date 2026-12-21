import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { withEndFlags, syncWhileAdjacent, WHILE_ADJACENT, WHILE_ADJACENT_OPTION } from "../scripts/troop-defence.mjs";
import { handleTokenMoved, handleTurnBoundary, handleConditionChanged, registerTroopDefenceHooks } from "../scripts/troop-defence-hooks.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";
import { ConditionsLike } from "./helpers/troop-defence-fixture.mjs";

// #3224: the Ninth Army Bodyguard's Defense: the +2 circumstance AC applies "as long as the bodyguard is adjacent to the chosen creature and can act",
// so the created effect keeps its full duration and the module toggles the bonus with a flag-driven RollOption.
//
// CORRECTION to the plan's Step 1 (settled from the pf2e 8.7.2 source, pf2e.mjs ~32435-32500 resolveInjectedProperties and ~45882 RollOptionRuleElement,
// not from a live query): a RollOption `value` of `{item|flags.pf2e-dungeon-crawl.whileAdjacent.active}` resolves to String(true / false), i.e. "true" /
// "false"; resolveValue returns that string and RollOption does `!!value`, so "false" is TRUTHY and the bonus would never turn off. A string matching
// /^-?\d+$/ is JSON-parsed to a number, so the flag carries a NUMERIC `on` (0 / 1) that the rule reads; `active` (boolean) is the module's own record and
// the two are kept in step. Live confirmation is left to the ops-verifier's toggling check (UNVERIFIED LIVE).
const MOD = "pf2e-dungeon-crawl";
const G = 100;
const gm = { isActiveGm: () => true };

/** pf2e's resolveInjectedProperties for `{item|path}` (String of the value) plus the digit-string JSON.parse and RollOption's `!!value`. */
function resolveRollOptionValue(template, item) {
  const m = /^\{item\|(.+)\}$/.exec(template);
  const get = (obj, path) => path.split(".").reduce((o, k) => o?.[k], obj);
  const resolved = m ? String(get(item, m[1])) : template;
  const value = /^-?\d+$/.test(resolved) ? JSON.parse(resolved) : resolved;
  return !!value;
}
/** The circumstance bonus to AC the effect gives right now: the RollOption decides the option, the FlatModifier's predicate reads it. */
function bonusOf(effect) {
  const rules = effect.system.rules;
  const options = new Set(rules.filter((r) => r.key === "RollOption" && resolveRollOptionValue(r.value, effect)).map((r) => r.option));
  return rules.filter((r) => r.key === "FlatModifier" && r.selector === "ac").filter((r) => (r.predicate ?? []).every((o) => options.has(o))).reduce((n, r) => n + r.value, 0);
}
/** A mock item update that applies dotted-key changes to the stored flags (as Foundry's update would). */
function withUpdate(effect) {
  effect.update = vi.fn(async (changes) => {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split(".");
      const last = keys.pop();
      let o = effect;
      for (const k of keys) o = o[k] ??= {};
      o[last] = value;
    }
  });
  return effect;
}
const PACK_RULES = [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }];
const packSource = () => ({ name: "Effect: Bodyguard's Defense", type: "effect", system: { rules: structuredClone(PACK_RULES), duration: { value: 1, unit: "rounds", expiry: "turn-start" } }, flags: {} });
const guard = { token: { id: "grd" } };
const ally = { token: { id: "ally" } };

describe("the pf2e resolution reasoning the flag shape rests on (#3224)", () => {
  it("a boolean flag would resolve to the truthy string 'false', the numeric `on` flag to 0 / 1", () => {
    expect(resolveRollOptionValue("{item|flags.x.active}", { flags: { x: { active: false } } })).toBe(true); // why `.active` is the wrong source
    expect(resolveRollOptionValue("{item|flags.x.active}", { flags: { x: { active: true } } })).toBe(true);
    expect(resolveRollOptionValue("{item|flags.x.on}", { flags: { x: { on: 0 } } })).toBe(false);
    expect(resolveRollOptionValue("{item|flags.x.on}", { flags: { x: { on: 1 } } })).toBe(true);
  });
  it("the rule value withEndFlags writes references `.on`, never `.active`", () => {
    const out = withEndFlags(packSource(), { whileAdjacent: true }, guard, ally);
    const rule = out.system.rules.find((r) => r.key === "RollOption");
    expect(rule.value).toBe(`{item|flags.${MOD}.${WHILE_ADJACENT}.on}`);
    expect(rule.value).not.toMatch(/\.active/);
  });
});

describe("withEndFlags whileAdjacent (#3224)", () => {
  it("stamps both token ids, the numeric toggle, the RollOption rule and the predicate on the +2 FlatModifier", () => {
    const out = withEndFlags(packSource(), { whileAdjacent: true }, guard, ally);
    expect(out.flags[MOD][WHILE_ADJACENT]).toEqual({ sourceTokenId: "grd", targetTokenId: "ally", active: false, on: 0 });
    expect(out.system.rules).toEqual([
      { key: "FlatModifier", selector: "ac", type: "circumstance", value: 2, predicate: [WHILE_ADJACENT_OPTION] },
      { key: "RollOption", domain: "all", option: WHILE_ADJACENT_OPTION, value: `{item|flags.${MOD}.whileAdjacent.on}` },
    ]);
    expect(out.system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-start" }); // the full duration stays
  });
  it("is off at creation (bonus 0) until the toggle is turned on", () => {
    const out = withEndFlags(packSource(), { whileAdjacent: true }, guard, ally);
    expect(bonusOf(out)).toBe(0);
    out.flags[MOD][WHILE_ADJACENT].on = 1;
    expect(bonusOf(out)).toBe(2);
  });
  it("leaves the source unchanged without the parameter, and for a self-targeted or token-less effect", () => {
    const src = packSource();
    expect(withEndFlags(src, {}, guard, ally)).toBe(src);
    expect(withEndFlags(src, { whileAdjacent: true }, guard, guard)).toBe(src);
    expect(withEndFlags(src, { whileAdjacent: true }, { token: null }, { token: { id: "ally" } })).toBe(src);
  });
  it("does not mutate the source it was given", () => {
    const src = packSource();
    withEndFlags(src, { whileAdjacent: true }, guard, ally);
    expect(src).toEqual(packSource());
  });
});

/** A scene: bodyguard "grd" and ally "ally" (1x1 tokens at grid squares); the ally's actor holds the effect. */
function world(squares, { conditions = [] } = {}) {
  const tokens = new (class extends Map { [Symbol.iterator]() { return this.values(); } })();
  const scene = { grid: { size: G }, tokens };
  for (const [id, [gx, gy]] of Object.entries(squares)) tokens.set(id, { id, parent: scene, x: gx * G, y: gy * G, width: 1, height: 1, actor: null });
  const effect = withUpdate(withEndFlags(packSource(), { whileAdjacent: true }, guard, ally));
  effect.id = "eff1";
  const allyActor = { id: "actor-ally", itemTypes: { effect: [effect] }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { allyActor.itemTypes.effect = allyActor.itemTypes.effect.filter((e) => !ids.includes(e.id)); }) };
  const guardActor = { id: "actor-grd", conditions: new ConditionsLike(conditions), itemTypes: { effect: [] }, getActiveTokens: () => [tokens.get("grd")].filter(Boolean) };
  if (tokens.get("ally")) tokens.get("ally").actor = allyActor;
  if (tokens.get("grd")) tokens.get("grd").actor = guardActor;
  return { scene, tokens, effect, allyActor, guardActor, bonus: () => bonusOf(effect), present: () => allyActor.itemTypes.effect.includes(effect) };
}
const adjacent = (a, b) => Math.abs(a.x - b.x) <= G && Math.abs(a.y - b.y) <= G;
const able = () => false;
const syncDeps = { isAdjacent: adjacent, cannotAct: able };

describe("syncWhileAdjacent (#3224)", () => {
  beforeEach(() => clearArrivals());

  it("adjacent and able: the toggle goes on and the bonus is +2", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    expect(await syncWhileAdjacent(w.scene, syncDeps)).toBe(1);
    expect(w.effect.flags[MOD][WHILE_ADJACENT]).toMatchObject({ active: true, on: 1 });
    expect(w.bonus()).toBe(2);
  });
  it("separated: the toggle goes off, the effect stays; re-adjoined: on again (never deleted)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await syncWhileAdjacent(w.scene, syncDeps);
    w.tokens.get("ally").x = 6 * G;
    expect(await syncWhileAdjacent(w.scene, syncDeps)).toBe(1);
    expect(w.bonus()).toBe(0);
    expect(w.effect.flags[MOD][WHILE_ADJACENT]).toMatchObject({ active: false, on: 0 });
    expect(w.present()).toBe(true);
    w.tokens.get("ally").x = 2 * G;
    await syncWhileAdjacent(w.scene, syncDeps);
    expect(w.bonus()).toBe(2);
    expect(w.present()).toBe(true);
  });
  it("the bodyguard unable to act turns it off; able again and adjacent turns it back on", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await syncWhileAdjacent(w.scene, syncDeps);
    await syncWhileAdjacent(w.scene, { isAdjacent: adjacent, cannotAct: () => true });
    expect(w.bonus()).toBe(0);
    expect(w.present()).toBe(true);
    await syncWhileAdjacent(w.scene, syncDeps);
    expect(w.bonus()).toBe(2);
  });
  it("the cannotAct check is handed the bodyguard's token (the effect's source)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    const cannotAct = vi.fn(() => false);
    await syncWhileAdjacent(w.scene, { isAdjacent: adjacent, cannotAct });
    expect(cannotAct).toHaveBeenCalledWith(w.tokens.get("grd"));
  });
  it("a missing token (bodyguard or creature left the scene) removes the effect", async () => {
    const a = world({ ally: [2, 1] }); // the bodyguard is gone
    expect(await syncWhileAdjacent(a.scene, syncDeps)).toBe(1);
    expect(a.present()).toBe(false);
  });
  it("tokenId limits the check to records naming that token", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1], other: [9, 9] });
    expect(await syncWhileAdjacent(w.scene, { ...syncDeps, tokenId: "other" })).toBe(0);
    expect(w.bonus()).toBe(0);
    expect(await syncWhileAdjacent(w.scene, { ...syncDeps, tokenId: "grd" })).toBe(1);
    expect(w.bonus()).toBe(2);
  });
  it("a second run changes nothing (idempotent, no update call)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await syncWhileAdjacent(w.scene, syncDeps);
    w.effect.update.mockClear();
    expect(await syncWhileAdjacent(w.scene, syncDeps)).toBe(0);
    expect(w.effect.update).not.toHaveBeenCalled();
  });
  it("repairs a record whose `on` disagrees with `active` (either differing counts as changed)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    w.effect.flags[MOD][WHILE_ADJACENT].active = true; // on is still 0
    expect(await syncWhileAdjacent(w.scene, syncDeps)).toBe(1);
    expect(w.effect.flags[MOD][WHILE_ADJACENT]).toMatchObject({ active: true, on: 1 });
  });
  it("never throws (a failing update or a throwing test is logged)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    w.effect.update = vi.fn(async () => { throw new Error("boom"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(syncWhileAdjacent(w.scene, syncDeps)).resolves.toBe(0);
    await expect(syncWhileAdjacent(w.scene, { isAdjacent: () => { throw new Error("x"); }, cannotAct: able })).resolves.toBeTypeOf("number");
    await expect(syncWhileAdjacent(null, syncDeps)).resolves.toBe(0);
    spy.mockRestore();
  });
  it("ignores effects without the record (an endsWhenNotAdjacent effect is not touched)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    w.allyActor.itemTypes.effect.push({ id: "e2", flags: { [MOD]: { endsWhenNotAdjacent: { sourceTokenId: "grd", targetTokenId: "ally" } } }, update: vi.fn() });
    await syncWhileAdjacent(w.scene, syncDeps);
    expect(w.allyActor.itemTypes.effect[1].update).not.toHaveBeenCalled();
  });
});

describe("the hooks keep the toggle (#3224)", () => {
  beforeEach(() => clearArrivals());
  // Live shape (#2586 capture): updateToken `changes` = { x, _movementHistory: [...], _id } while the DOCUMENT still holds the old position.
  const livePayload = (x, y) => ({ x, _movementHistory: [{ x: 300, y, action: "walk", movementId: "m0" }, { x, y, action: "walk", movementId: "m1" }], _id: "ally" });

  it("a move that starts adjacent and ends away turns the bonus off at once (stale document)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await syncWhileAdjacent(w.scene, syncDeps);
    expect(w.bonus()).toBe(2);
    await handleTokenMoved(w.tokens.get("ally"), livePayload(6 * G, 1 * G), gm); // document still at (2,1)
    expect(w.bonus()).toBe(0);
    expect(w.present()).toBe(true);
  });
  it("a move that starts away and lands adjacent turns it on (stale document)", async () => {
    const w = world({ grd: [1, 1], ally: [6, 1] });
    expect(w.bonus()).toBe(0);
    await handleTokenMoved(w.tokens.get("ally"), livePayload(2 * G, 1 * G), gm);
    expect(w.bonus()).toBe(2);
  });
  it("a move that stays adjacent changes nothing; a non-position update is ignored", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await syncWhileAdjacent(w.scene, syncDeps);
    w.effect.update.mockClear();
    await handleTokenMoved(w.tokens.get("ally"), livePayload(2 * G, 2 * G), gm);
    await handleTokenMoved(w.tokens.get("ally"), { name: "x" }, gm);
    expect(w.effect.update).not.toHaveBeenCalled();
    expect(w.bonus()).toBe(2);
  });
  it("the real default can't-act check: an Unconscious bodyguard keeps it off on a move", async () => {
    const w = world({ grd: [1, 1], ally: [6, 1] }, { conditions: ["unconscious"] });
    await handleTokenMoved(w.tokens.get("ally"), livePayload(2 * G, 1 * G), gm);
    expect(w.bonus()).toBe(0);
  });
  it("a turn boundary re-syncs every record (a change nothing else announced)", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await handleTurnBoundary({ scene: w.scene }, { turn: 1 }, gm);
    expect(w.bonus()).toBe(2);
    w.tokens.get("ally").x = 7 * G;
    await handleTurnBoundary({ scene: w.scene }, { round: 2 }, gm);
    expect(w.bonus()).toBe(0);
    await handleTurnBoundary({ scene: w.scene }, { other: 1 }, gm);
    expect(w.effect.update).toHaveBeenCalledTimes(2);
  });
  it("a non-GM client does nothing", async () => {
    const w = world({ grd: [1, 1], ally: [2, 1] });
    await handleTurnBoundary({ scene: w.scene }, { turn: 1 }, { isActiveGm: () => false });
    expect(w.effect.update).not.toHaveBeenCalled();
  });

  describe("a condition change on the bodyguard", () => {
    const cond = (w, slug, id = "c1") => ({ id, type: "condition", slug, parent: w.guardActor });
    it("an Unconscious condition created turns it off; deleted (still adjacent) turns it back on", async () => {
      const w = world({ grd: [1, 1], ally: [2, 1] });
      await syncWhileAdjacent(w.scene, syncDeps);
      const unc = cond(w, "unconscious");
      w.guardActor.conditions = new ConditionsLike(["unconscious"]);
      w.guardActor.conditions.items[0].id = "c1";
      await handleConditionChanged(unc, { ...gm });
      expect(w.bonus()).toBe(0);
      expect(w.present()).toBe(true);
      // deleteItem fires with the condition possibly still on the actor: the deleted item is ignored
      await handleConditionChanged(unc, { ...gm, deleted: true });
      expect(w.bonus()).toBe(2);
    });
    it("a deleted condition does not turn it on while ANOTHER can't-act condition remains", async () => {
      const w = world({ grd: [1, 1], ally: [2, 1] });
      w.guardActor.conditions = new ConditionsLike(["unconscious", "paralyzed"]);
      w.guardActor.conditions.items[0].id = "c1";
      w.guardActor.conditions.items[1].id = "c2";
      await handleConditionChanged(cond(w, "unconscious", "c1"), { ...gm, deleted: true });
      expect(w.bonus()).toBe(0);
    });
    it("a condition that does not stop acting (Frightened), a non-condition item and a non-GM client are ignored", async () => {
      const w = world({ grd: [1, 1], ally: [2, 1] });
      await handleConditionChanged(cond(w, "frightened"), gm);
      await handleConditionChanged({ id: "i", type: "effect", slug: "unconscious", parent: w.guardActor }, gm);
      await handleConditionChanged(cond(w, "unconscious"), { isActiveGm: () => false });
      expect(w.effect.update).not.toHaveBeenCalled();
    });
    it("registerTroopDefenceHooks wires createItem and deleteItem to it", async () => {
      const w = world({ grd: [1, 1], ally: [2, 1] });
      const handlers = {};
      registerTroopDefenceHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, gm);
      expect(handlers.deleteItem?.length).toBeGreaterThan(0);
      await syncWhileAdjacent(w.scene, syncDeps);
      w.guardActor.conditions = new ConditionsLike(["paralyzed"]);
      for (const fn of handlers.createItem) await fn(cond(w, "paralyzed"));
      expect(w.bonus()).toBe(0);
      w.guardActor.conditions = new ConditionsLike([]);
      for (const fn of handlers.deleteItem) await fn(cond(w, "paralyzed"));
      expect(w.bonus()).toBe(2);
    });
  });
});

describe("source pins (#3224)", () => {
  it("the flag names live in one place: troop-defence.mjs", () => {
    const src = readFileSync(new URL("../scripts/troop-defence.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/export const WHILE_ADJACENT = "whileAdjacent"/);
    expect(src).toMatch(/export const WHILE_ADJACENT_OPTION = /);
  });
});
