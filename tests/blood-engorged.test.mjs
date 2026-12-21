import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { bloodEngorgedEffect, isEngorged, endEngorged, renewEngorged, sweepEngorgedRules, ENGORGED_SECONDS } from "../scripts/blood-engorged.mjs";
import { applyDrainVariant } from "../scripts/npc-drain-variants-apply.mjs";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { actorOf, MODULE, pack } from "./helpers/drain-riders-world.mjs";
import { join } from "node:path";

// #2746: the Blood Engorged effect (1 hour of world time, bleed immunity lost while it lasts).
//
// #3237: the immunity is removed with pf2e's own `Immunity` rule element (mode "remove", type ["bleed"]). Findings from the installed
// pf2e 8.7.2 source (pf2e.mjs, IWRRuleElement ~line 43583, ImmunityRuleElement ~43654) -- FROM PF2E SOURCE, NOT LIVE (the ops-verifier
// confirms them live):
//  (a) afterPrepareData with mode "remove" runs `for (type of this.type) this.property.findSplice(i => i.type === type)` on
//      `actor.system.attributes.immunities`: bleed goes, the Strangleroot's unconscious and visual entries stay.
//  (b) it removes by type but only the FIRST entry of that type per listed type (findSplice splices one element). A second source of
//      bleed immunity (an effect or item granting it) therefore survives; which entry goes depends on rule order. Known limit.
//  (c) every effect item on the actor prepares its rules; the creator does not matter. An EXPIRED effect that is still on the actor has
//      its rules set `ignored` (EffectPF2e#prepareRuleElements), so an expired-but-undeleted effect stops removing at once.
//  (d) NPC source immunities are `{ type, exceptions }` objects (the Strangleroot: bleed, unconscious, visual); prepareDerivedData maps
//      them to `Immunity` objects with `.type` (line ~33726).
const RULE = { key: "Immunity", mode: "remove", type: ["bleed"] };
/** The system's `remove` semantics (IWRRuleElement#afterPrepareData): per listed type, splice the first entry of that type. */
function applyImmunityRemove(immunities, rule) {
  const out = [...immunities];
  for (const type of rule.type) { const i = out.findIndex((x) => x.type === type); if (i >= 0) out.splice(i, 1); }
  return out;
}
const NOW = 5000;
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;

describe("bloodEngorgedEffect", () => {
  it("is a 1-hour world-time effect with the stamp, the adjustment, the agent tag and NO endsWithCombat (a 1-hour state outlasts the fight)", () => {
    const e = bloodEngorgedEffect({ name: "Strangleroot", now: NOW });
    expect(e).toMatchObject({ name: "Blood Engorged", type: "effect" });
    expect(e.system.duration).toEqual({ value: 1, unit: "hours", expiry: null, sustained: false });
    expect(ENGORGED_SECONDS).toBe(3600);
    const f = e.flags[MODULE];
    expect(f.bloodEngorged).toEqual({ expiresAtWorldTime: NOW + 3600 });
    expect(f.agentSelfEffect).toBe(true);
    expect(f.endsWithCombat).toBeUndefined();
    expect(f.iwrAdjustments).toBeUndefined();
    expect(e.system.rules).toEqual([RULE]);
  });
  it("#3237: the module's own bypass export is gone (one mechanism)", async () => {
    const mod = await import("../scripts/blood-engorged.mjs");
    expect(mod.ENGORGED_ADJUSTMENT).toBeUndefined();
  });
  it("#3237: every call gets its own rules array (no shared mutable state between effects)", () => {
    const a = bloodEngorgedEffect({ name: "S", now: NOW });
    const b = bloodEngorgedEffect({ name: "S", now: NOW });
    a.system.rules.push({ key: "x" });
    expect(b.system.rules).toEqual([RULE]);
  });
});

describe("#3237 the rule against a Strangleroot's immunities (pf2e remove semantics)", () => {
  const rule = bloodEngorgedEffect({ name: "S", now: NOW }).system.rules[0];
  it("live shape (derived Immunity-like objects): drops bleed, keeps unconscious and visual", () => {
    const live = [{ type: "bleed", exceptions: [], source: null }, { type: "unconscious", exceptions: [] }, { type: "visual", exceptions: [] }];
    expect(applyImmunityRemove(live, rule).map((i) => i.type)).toEqual(["unconscious", "visual"]);
  });
  it("compendium shape (the real Strangleroot's source immunities): same result", () => {
    const raw = JSON.parse(readFileSync(join(pack.packsDir, "vaultlines-bestiary/adventure-toolbox/strangleroot.json"), "utf8"));
    const imm = raw.system.attributes.immunities;
    expect(imm.map((i) => i.type).sort()).toEqual(["bleed", "unconscious", "visual"]);
    expect(applyImmunityRemove(imm, rule).map((i) => i.type).sort()).toEqual(["unconscious", "visual"]);
  });
  it("a second source of bleed immunity survives (pf2e removes one entry per type): the known limit", () => {
    const two = [{ type: "bleed", exceptions: [] }, { type: "unconscious", exceptions: [] }, { type: "bleed", exceptions: [], source: "Other" }];
    expect(applyImmunityRemove(two, rule).map((i) => i.type)).toEqual(["unconscious", "bleed"]);
  });
  it("without the effect nothing is removed (the immunity comes back by itself)", () => {
    const imm = [{ type: "bleed" }, { type: "visual" }];
    expect(applyImmunityRemove(imm, { ...rule, type: [] }).map((i) => i.type)).toEqual(["bleed", "visual"]);
  });
});

describe("isEngorged / endEngorged / renewEngorged", () => {
  it("isEngorged: false when absent, expired (<= now) or deleted; true while unexpired", async () => {
    const st = actorOf("st", { effects: [bloodEngorgedEffect({ name: "S", now: NOW })] });
    expect(isEngorged(st, NOW + 1)).toBe(true);
    expect(isEngorged(st, NOW + 3600)).toBe(false);
    expect(isEngorged(actorOf("x"), NOW)).toBe(false);
    expect(isEngorged(null, NOW)).toBe(false);
    expect(await endEngorged(st)).toBe(1);
    expect(isEngorged(st, NOW + 1)).toBe(false);
    expect(await endEngorged(st)).toBe(0);
  });
  it("renewEngorged leaves exactly one effect, the new expiry (a second Drain Blood renews, never duplicates)", async () => {
    const st = actorOf("st");
    expect(await renewEngorged(st, { name: "S", now: NOW })).toBe(true);
    expect(await renewEngorged(st, { name: "S", now: NOW + 1000 })).toBe(true);
    const fx = st.itemTypes.effect;
    expect(fx).toHaveLength(1);
    expect(fx[0].flags[MODULE].bloodEngorged.expiresAtWorldTime).toBe(NOW + 1000 + 3600);
    expect(fx[0].system.rules).toEqual([RULE]);
  });
  it("a failing create is false, never thrown", async () => {
    const st = actorOf("st");
    st.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    expect(await renewEngorged(st, { name: "S", now: NOW })).toBe(false);
  });
});

describe("the Strangleroot's Drain Blood engorges the user (apply level)", () => {
  const entry = TABLE.find((e) => e.ability === "strangleDrain");
  const mk = (id, o = {}) => ({ id, name: id, actor: { id, name: id, system: { attributes: { hp: { value: 10, max: 50, temp: 0 }, ...o } }, drained: 0 } });
  const deps = (over = {}) => ({
    rollDamage: async (formula, type) => ({ formula, type, total: 14 }),
    applyDamage: async () => ({ dealt: 14 }), conditionValue: (a) => a.drained,
    applyCondition: async (v) => { v.actor.drained = 1; return true; }, kill: vi.fn(), heal: async (n) => ({ performed: true, healed: n }),
    createEngorged: vi.fn(async () => true), markDrainDecay: vi.fn(async () => true), ...over,
  });
  it("calls createEngorged for the user whether or not the drain dealt damage, and the card says so (no GM note about it)", async () => {
    for (const dealt of [14, 0]) {
      const d = deps({ applyDamage: async () => ({ dealt }) });
      const user = mk("st");
      const r = await applyDrainVariant({ combatant: user, item: { name: "Drain Blood" }, entry, target: mk("v") }, d);
      expect(d.createEngorged).toHaveBeenCalledWith(user);
      expect(r.text).toMatch(/blood engorged for 1 hour/);
      expect(r.gmNote ?? "").not.toMatch(/engorged/);
    }
  });
  it("engorges even when nothing landed at all (damage 0 and the Drained negated): 'uses Drain Blood' is the trigger", async () => {
    const d = deps({ applyDamage: async () => ({ dealt: 0 }), applyCondition: async () => "negated" });
    const user = mk("st");
    const r = await applyDrainVariant({ combatant: user, item: { name: "Drain Blood" }, entry, target: mk("v") }, d);
    expect(d.createEngorged).toHaveBeenCalledWith(user);
    expect(r.tone).toBe("failure");
  });
  it("a throwing createEngorged is a GM note and the drain stands", async () => {
    const d = deps({ createEngorged: vi.fn(async () => { throw new Error("boom"); }) });
    const v = mk("v");
    const r = await applyDrainVariant({ combatant: mk("st"), item: { name: "Drain Blood" }, entry, target: v }, d);
    expect(v.actor.drained).toBe(1);
    expect(r.gmNote).toMatch(/engorged/);
  });
});

describe("#3237 sweepEngorgedRules (ready-time: effects made before the rule existed)", () => {
  // The effect as an older world stored it: the stamp and the (now unused) module bypass flag, no rules.
  const legacy = (at = NOW + 3600, over = {}) => ({ name: "Blood Engorged", type: "effect", system: { rules: [{ key: "Other" }], duration: { value: 1, unit: "hours" } }, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: at }, iwrAdjustments: [{ kind: "immunityIgnore", types: ["bleed"] }] } }, ...over });
  const gm = (is = true) => { globalThis.game = { users: { activeGM: { isSelf: is } }, time: { worldTime: NOW } }; };
  const rulesOf = (a) => a.itemTypes.effect.map((e) => e.system.rules);
  const calls = (a) => a.itemTypes.effect.reduce((n, e) => n + e.update.mock.calls.length, 0);
  afterEach(() => { delete globalThis.game; });

  it("adds the rule once to an unexpired effect (one update, existing rules kept) and a second sweep changes nothing", async () => {
    gm();
    const st = actorOf("st", { effects: [legacy()] });
    expect(await sweepEngorgedRules([st], { now: NOW })).toBe(1);
    expect(rulesOf(st)).toEqual([[{ key: "Other" }, RULE]]);
    expect(calls(st)).toBe(1);
    expect(st.itemTypes.effect).toHaveLength(1);
    expect(await sweepEngorgedRules([st], { now: NOW })).toBe(0);
    expect(rulesOf(st)).toEqual([[{ key: "Other" }, RULE]]);
    expect(calls(st)).toBe(1);
  });
  it("leaves an effect that already carries the rule, an expired one (stamp <= now), and an actor with no engorged effect", async () => {
    gm();
    const fresh = actorOf("a", { effects: [bloodEngorgedEffect({ name: "S", now: NOW })] });
    const expired = actorOf("b", { effects: [legacy(NOW)] });
    const older = actorOf("c", { effects: [legacy(NOW - 5)] });
    const none = actorOf("d", { effects: [{ name: "Other", type: "effect", system: { rules: [] }, flags: {} }] });
    expect(await sweepEngorgedRules([fresh, expired, older, none, null], { now: NOW })).toBe(0);
    expect(calls(fresh) + calls(expired) + calls(older) + calls(none)).toBe(0);
    expect(rulesOf(expired)).toEqual([[{ key: "Other" }]]);
  });
  it("a failing update on one effect is logged and does not stop the next; the count is the successes", async () => {
    gm();
    const err = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = actorOf("bad", { effects: [legacy()] });
    bad.itemTypes.effect[0].update = vi.fn(async () => { throw new Error("no"); });
    const good = actorOf("good", { effects: [legacy()] });
    expect(await sweepEngorgedRules([bad, good], { now: NOW })).toBe(1);
    expect(rulesOf(good)).toEqual([[{ key: "Other" }, RULE]]);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("live shape: reads the SOURCE rules (`_source.system.rules`), not the RuleElement instances on `system.rules`", async () => {
    gm();
    const st = actorOf("st", { effects: [legacy()] });
    const fx = st.itemTypes.effect[0];
    fx.system.rules = [{ key: "Other", constructorLike: true, extraDerived: 1 }]; // what live system.rules holds: instances
    fx._source = { system: { rules: [{ key: "Other" }] } };
    expect(await sweepEngorgedRules([st], { now: NOW })).toBe(1);
    expect(fx.update).toHaveBeenCalledWith({ "system.rules": [{ key: "Other" }, RULE] });
  });
  it("does nothing on a client that is not the active GM", async () => {
    gm(false);
    const st = actorOf("st", { effects: [legacy()] });
    expect(await sweepEngorgedRules([st], { now: NOW })).toBe(0);
    expect(calls(st)).toBe(0);
  });
  it("defaults `now` to the world time and accepts no actors", async () => {
    gm();
    const st = actorOf("st", { effects: [legacy(NOW + 10)] });
    expect(await sweepEngorgedRules([st])).toBe(1);
    expect(await sweepEngorgedRules(undefined)).toBe(0);
  });
});

describe("#3237 module.mjs registers the sweep at ready", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("imports it and runs it through safeRegister over game.actors and the unlinked token actors", () => {
    expect(src).toMatch(/import \{ sweepEngorgedRules \} from "\.\/blood-engorged\.mjs";/);
    const at = src.indexOf('safeRegister("sweepEngorgedRules"');
    expect(at).toBeGreaterThan(0);
    const block = src.slice(src.lastIndexOf('Hooks.once("ready"', at), at + 600);
    expect(block).toMatch(/game\.actors/);
    expect(block).toMatch(/\.tokens/);
    expect(block).toMatch(/actorLink/);
    expect(block).toMatch(/sweepEngorgedRules\(/);
  });
});
