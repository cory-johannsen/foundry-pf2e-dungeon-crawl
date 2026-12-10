import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureSpellOutcome } from "../scripts/npc-spell-outcome.mjs";
import {
  createTimedEffectFromRules,
  applyOutcomeEffects,
  buildRuleElementOutcome,
  timedEffectDuration,
  findSaveOutcomeEffects,
} from "../scripts/save-outcome-effects.mjs";

// #987: effect synthesis for the custom save outcomes (shared effect helper,
// rule-element kinds, marker kinds, breath, memory loss).

const MODULE = "pf2e-dungeon-crawl";
const item = { name: "Mask of Fate", uuid: "Item.x", img: "icons/x.webp" };

function makeTarget({ con = 2 } = {}) {
  const createEmbeddedDocuments = vi.fn(async () => {});
  const conditions = [];
  return {
    name: "Pc",
    token: { uuid: "Token.pc" },
    actor: {
      uuid: "Actor.pc",
      type: "character",
      abilities: { con: { mod: con } },
      itemTypes: { effect: [] },
      getCondition: vi.fn((s) => conditions.find((c) => c === s) ?? null),
      increaseCondition: vi.fn(async (s) => conditions.push(s)),
      createEmbeddedDocuments,
    },
  };
}
const combatant = { actor: { uuid: "Actor.npc", level: 7 }, token: { uuid: "Token.npc" } };
const created = (target) => target.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]);

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = { packs: new Map() };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("createTimedEffectFromRules (#987, shared with #984)", () => {
  it("creates an effect item with the given name and one rule per entry in rules[], the NPC as origin", async () => {
    const target = makeTarget();
    const rules = [{ key: "FlatModifier", selector: "will", type: "status", value: -1 }];
    await createTimedEffectFromRules(combatant, item, target, rules, 60, { name: "Mask of Fate (penalty)" });
    expect(target.actor.createEmbeddedDocuments).toHaveBeenCalledWith("Item", [
      expect.objectContaining({
        name: "Mask of Fate (penalty)",
        type: "effect",
        system: expect.objectContaining({
          rules,
          duration: { value: 1, unit: "minutes", expiry: "turn-start", sustained: false },
          level: { value: 7 },
          context: expect.objectContaining({ origin: expect.objectContaining({ actor: "Actor.npc", item: "Item.x" }) }),
        }),
      }),
    ]);
  });

  it("a null duration is unlimited", () => {
    expect(timedEffectDuration(null)).toEqual({ value: -1, unit: "unlimited", expiry: null, sustained: false });
    expect(timedEffectDuration(6).unit).toBe("rounds");
    expect(timedEffectDuration(86400)).toEqual({ value: 1, unit: "days", expiry: "turn-start", sustained: false });
  });
});

describe("deity-origin restriction (#1348)", () => {
  const eff = { kind: "nextRollModifier", selector: "saving-throw", type: "status", value: -1, windowSeconds: 60, predicate: ["item:trait:divine"], originDeity: "pharasma", note: null };
  const expected = ["item:trait:divine", { or: ["origin:deity:slug:pharasma", "origin:servant-of:pharasma"] }];

  it("predicates the penalty and roll-twice on a Pharasma origin, not any divine effect", () => {
    expect(buildRuleElementOutcome(eff, item).rules[0].predicate).toEqual(expected);
    const twice = { kind: "rollTwiceModifier", mode: "worse", scope: "nextOne", selector: "saving-throw", windowSeconds: 60, predicate: ["item:trait:divine"], originDeity: "pharasma", note: null };
    expect(buildRuleElementOutcome(twice, item).rules[0].predicate).toEqual(expected);
  });

  it("without an origin deity the predicate is unchanged", () => {
    const plain = { ...eff, originDeity: undefined };
    expect(buildRuleElementOutcome(plain, item).rules[0].predicate).toEqual(["item:trait:divine"]);
  });

  it("marks the acting NPC as a servant when the effect is applied", async () => {
    const target = makeTarget();
    const actor = { uuid: "Actor.npc", level: 7, flags: {}, update: vi.fn() };
    await applyOutcomeEffects({ combatant: { actor, token: { uuid: "Token.npc" } }, item, target, dc: 21, whisper: vi.fn() }, [eff]);
    expect(actor.update).toHaveBeenCalledWith({ "flags.pf2e.rollOptions.all.self:servant-of:pharasma": true });
  });
});

describe("rule-element outcome executors (#987)", () => {
  const ctx = (target, extra = {}) => ({ combatant, item, target, dc: 21, whisper: vi.fn(), ...extra });

  it("nextRollModifier creates a FlatModifier with removeAfterRoll: true, predicate and window", async () => {
    const target = makeTarget();
    const effect = { kind: "nextRollModifier", selector: "saving-throw", type: "status", value: -1, windowSeconds: 60, predicate: ["item:trait:divine"], note: "from a warden" };
    await applyOutcomeEffects(ctx(target), [effect]);
    const [source] = created(target);
    expect(source.system.rules).toEqual([
      { key: "FlatModifier", selector: "saving-throw", type: "status", value: -1, removeAfterRoll: true, predicate: ["item:trait:divine"] },
    ]);
    expect(source.system.duration.unit).toBe("minutes");
    expect(source.flags[MODULE].agentSelfEffect).toBe(true);
    expect(source.system.description.value).toMatch(/not enforced/);
  });

  it("rollTwiceModifier: scope nextOne removes after the roll, allWithinWindow explicitly does NOT (the system defaults to removal)", async () => {
    const base = { kind: "rollTwiceModifier", mode: "worse", selector: "saving-throw", windowSeconds: 60, predicate: null, note: null };
    expect(buildRuleElementOutcome({ ...base, scope: "nextOne" }, item).rules).toEqual([
      { key: "RollTwice", selector: ["saving-throw"], keep: "lower", removeAfterRoll: true },
    ]);
    const all = buildRuleElementOutcome({ ...base, scope: "allWithinWindow" }, item).rules[0];
    expect(all.removeAfterRoll).toBe(false);
    expect(all.keep).toBe("lower");
    expect(buildRuleElementOutcome({ ...base, mode: "better", scope: "nextOne" }, item).rules[0].keep).toBe("higher");
  });

  it("damageTypeCurse creates a DamageAlteration override with its duration, tagged suppressible in its flags", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctx(target), [{ kind: "damageTypeCurse", to: "fire", durationSeconds: 3600, suppressible: true }]);
    const [source] = created(target);
    expect(source.system.rules).toEqual([{ key: "DamageAlteration", selectors: ["damage"], mode: "override", property: "damage-type", value: "fire" }]);
    expect(source.system.duration).toEqual({ value: 1, unit: "hours", expiry: "turn-start", sustained: false });
    expect(source.flags[MODULE].saveOutcome).toEqual({ kind: "damageTypeCurse", suppressible: true });
  });

  it("damageTypeCurse records the counteract level (actor), DC (ability) and suppressible (#1096)", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctx(target), [{ kind: "damageTypeCurse", to: "fire", durationSeconds: 3600, suppressible: true }]);
    const [source] = created(target);
    expect(source.flags[MODULE].curse).toEqual({
      sourceAbility: "Mask of Fate",
      counteractLevel: 7,
      counteractDC: 21,
      suppressible: true,
      suppressedUntil: null,
      removableOnlyBy: null,
      grantedItemIds: [],
    });
    expect(source.system.description.value).not.toMatch(/not automated/);
  });

  it("traitEdit creates one Resistance/Weakness/Immunity rule per listed entry", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctx(target), [
      { kind: "traitEdit", resistances: [{ type: "fire", value: 5 }], weaknesses: [{ type: "cold", value: 3 }], immunities: [{ type: "acid" }], durationSeconds: 60 },
    ]);
    expect(created(target)[0].system.rules).toEqual([
      { key: "Resistance", type: "fire", value: 5 },
      { key: "Weakness", type: "cold", value: 3 },
      { key: "Immunity", type: "acid" },
    ]);
  });

  it("a failing effect is reported and the others still apply", async () => {
    const target = makeTarget();
    target.actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("boom"));
    const lines = await applyOutcomeEffects(ctx(target), [
      { kind: "damageTypeCurse", to: "fire", durationSeconds: 6, suppressible: false },
      { kind: "wasteActions", n: 1, window: "nextTurn" },
    ]);
    expect(lines[0]).toMatch(/FAILED -- apply by hand/);
    expect(lines[1]).toBe("waste 1 action next turn");
    expect(target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(2);
  });
});

describe("marker, breath and memory executors (#987)", () => {
  const ctx = (target, extra = {}) => ({ combatant, item: { ...item, name: "Drown" }, target, dc: 26, whisper: vi.fn(), ...extra });

  it("wasteActions and restrictActions create unlimited agent-tagged markers carrying the ability's DC", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctx(target), [
      { kind: "wasteActions", n: 2, window: "nextTurn" },
      { kind: "restrictActions", onlyActions: [{ type: "save", save: "fortitude", dc: null }], endsOn: "saveSuccess" },
    ]);
    const [waste, restrict] = created(target);
    expect(waste.system.duration.unit).toBe("unlimited");
    expect(waste.flags[MODULE]).toEqual({ agentSelfEffect: true, saveOutcome: { kind: "wasteActions", n: 2 } });
    expect(restrict.flags[MODULE].saveOutcome).toEqual({ kind: "restrictActions", save: "fortitude", dc: 26, abilityName: "Drown", endsOn: "saveSuccess", restricts: ["action"] });
  });

  it("memoryLoss creates a descriptive rule-less effect (not agent-tagged) and whispers the GM", async () => {
    const target = makeTarget();
    const c = ctx(target);
    await applyOutcomeEffects(c, [{ kind: "memoryLoss", scope: "targetMemory" }]);
    const [source] = created(target);
    expect(source.system.rules).toEqual([]);
    expect(source.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(c.whisper).toHaveBeenCalledWith(expect.stringContaining("lost the target memory"));
  });

  it("memoryLoss with a duration creates a 1-hour marker flagged notifyOnExpiry, not agent-tagged, with the timed whisper (#1214)", async () => {
    const target = makeTarget();
    const c = ctx(target);
    const lines = await applyOutcomeEffects(c, [{ kind: "memoryLoss", scope: "targetMemory", durationSeconds: 3600, notifyOnExpiry: true }]);
    const [source] = created(target);
    expect(source.system.duration).toEqual(timedEffectDuration(3600));
    expect(source.system.duration).toMatchObject({ value: 1, unit: "hours" });
    expect(source.flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(source.flags[MODULE].saveOutcome).toEqual({ kind: "memoryLoss", notifyOnExpiry: true });
    expect(c.whisper).toHaveBeenCalledWith(expect.stringContaining("when this effect ends in 1 hour"));
    expect(c.whisper).toHaveBeenCalledWith(expect.not.stringContaining("remove the memory from play"));
    expect(lines[0]).toMatch(/memory/);
  });

  it("memoryLoss without durationSeconds keeps the unlimited marker and the old whisper (#1214)", async () => {
    const target = makeTarget();
    const c = ctx(target);
    await applyOutcomeEffects(c, [{ kind: "memoryLoss", scope: "targetMemory" }]);
    const [source] = created(target);
    expect(source.system.duration.unit).toBe("unlimited");
    expect(source.flags[MODULE].saveOutcome).toEqual({ kind: "memoryLoss" });
    expect(c.whisper).toHaveBeenCalledWith(expect.stringContaining("remove the memory from play"));
  });

  it("noteMarker creates a rule-less agent-tagged timed marker named as given (#1214)", async () => {
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctx(target), [
      { kind: "noteMarker", name: "Confusion intensified: no flat check", description: "No flat check when damaged.", durationSeconds: 60 },
    ]);
    const [source] = created(target);
    expect(source.name).toBe("Confusion intensified: no flat check");
    expect(source.system.rules).toEqual([]);
    expect(source.system.duration).toEqual(timedEffectDuration(60));
    expect(source.system.description.value).toBe("<p>No flat check when damaged.</p>");
    expect(source.flags[MODULE]).toEqual({ agentSelfEffect: true, saveOutcome: { kind: "noteMarker" } });
    expect(lines).toEqual(["Confusion intensified: no flat check"]);
  });

  it("a failing noteMarker is reported and does not block the other effects (#1214)", async () => {
    const target = makeTarget();
    target.actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("boom"));
    const lines = await applyOutcomeEffects(ctx(target), [
      { kind: "noteMarker", name: "Marker", description: "x", durationSeconds: 60 },
      { kind: "wasteActions", n: 1, window: "nextTurn" },
    ]);
    expect(lines[0]).toMatch(/FAILED -- apply by hand/);
    expect(lines[1]).toBe("waste 1 action next turn");
  });

  it("breath: creates Effect: Remaining Air at 5 + Con rounds from the compendium, once", async () => {
    const target = makeTarget({ con: 2 });
    const doc = { toObject: () => ({ _id: "x", name: "Effect: Remaining Air", system: { badge: { type: "counter", value: 600, max: 600 } }, flags: {} }) };
    globalThis.game.packs.set("pf2e.other-effects", { index: [{ _id: "x", name: "Effect: Remaining Air" }], getDocument: vi.fn(async () => doc) });
    const lines = await applyOutcomeEffects(ctx(target), [{ kind: "breath", holdBreath: true, suffocating: false, escape: null }]);
    expect(lines[0]).toMatch(/7 rounds/);
    const [source] = created(target);
    expect(source.system.badge).toEqual({ type: "counter", value: 7, max: 7 });
    expect(source.flags[MODULE]).toEqual({ agentSelfEffect: true, saveOutcome: { kind: "remainingAir", whileGrabbed: false } });
    // already tracking air: not created twice
    target.actor.itemTypes.effect.push({ flags: { [MODULE]: { saveOutcome: { kind: "remainingAir" } } } });
    expect(findSaveOutcomeEffects(target.actor, "remainingAir")).toHaveLength(1);
    await applyOutcomeEffects(ctx(target), [{ kind: "breath", holdBreath: true, suffocating: false, escape: null }]);
    expect(target.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("breath: Breath Control multiplies the rounds by 25 at creation (#1095)", async () => {
    const target = makeTarget({ con: 2 });
    target.actor.itemTypes.feat = [{ slug: "breath-control" }];
    const doc = { toObject: () => ({ _id: "x", name: "Effect: Remaining Air", system: { badge: { type: "counter", value: 1, max: 1 } }, flags: {} }) };
    globalThis.game.packs.set("pf2e.other-effects", { index: [{ _id: "x", name: "Effect: Remaining Air" }], getDocument: vi.fn(async () => doc) });
    await applyOutcomeEffects(ctx(target), [{ kind: "breath", holdBreath: true, suffocating: false, escape: null }]);
    const [source] = created(target);
    expect(source.system.badge).toMatchObject({ value: 175, max: 175 });
  });

  it("breath: a missing Remaining Air item is reported for the GM to apply by hand", async () => {
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctx(target), [{ kind: "breath", holdBreath: true, suffocating: false, escape: null }]);
    expect(lines[0]).toMatch(/FAILED -- apply by hand/);
  });

  it("breath: suffocating applies Unconscious and a tracking marker with the escape save", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctx(target), [{ kind: "breath", holdBreath: false, suffocating: true, escape: { save: "fortitude", dc: null } }]);
    expect(target.actor.increaseCondition).toHaveBeenCalledWith("unconscious");
    expect(created(target)[0].flags[MODULE].saveOutcome).toEqual({ kind: "suffocating", checks: 0, escape: { save: "fortitude", dc: 26 } });
  });
});

// #1105: the spellEffect outcome's two paths. `pack` (#988) copies the
// spell-effects item; `compendium` resolves the real spell's failure degree.
describe("spellEffect outcome (#988 pack path, #1105 compendium path)", () => {
  const ctxFor = (target, over = {}) => ({ combatant: { ...combatant, name: "Draxie", token: { uuid: "Token.npc", id: "tokNpc" } }, item, target, dc: 17, whisper: vi.fn(async () => {}), ...over });
  const charm = { kind: "spellEffect", spellName: "Charm", spellUuid: "Compendium.pf2e.spells-srd.Item.Charm", resolve: "compendium", slug: "charm", resolvable: true };
  const failureOnly = (slug, text) => ({ name: slug, system: { slug, level: { value: 1 }, description: { value: `<p><strong>Failure</strong> ${text}</p>` } } });

  beforeEach(() => {
    configureSpellOutcome({ getDocument: async () => failureOnly("charm", "Something the grammar cannot read."), equivalents: [], parse: () => null });
  });

  it("regression: a pack entry copies the spell-effects item exactly as before", async () => {
    const doc = { toObject: () => ({ _id: "s", name: "Spell Effect: Mage Armor", system: { rules: [] }, flags: {} }) };
    globalThis.game.packs.set("pf2e.spell-effects", { getIndex: async () => [{ _id: "s", name: "Spell Effect: Mage Armor" }], getDocument: async () => doc });
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctxFor(target), [{ kind: "spellEffect", spellName: "Mage Armor", resolve: "pack", resolvable: true }]);
    expect(lines).toEqual(["takes the effects of the Mage Armor spell"]);
    const [effect] = created(target);
    expect(effect.name).toBe("Spell Effect: Mage Armor");
    expect(effect.flags[MODULE].saveOutcome).toEqual({ kind: "spellEffect" });
  });

  it("regression: an entry with no resolve field is the pack path", async () => {
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctxFor(target), [{ kind: "spellEffect", spellName: "Mage Armor", resolvable: true }]);
    expect(lines[0]).toMatch(/FAILED/);
    expect(created(target)).toEqual([]);
  });

  it("a compendium entry applies the spell's reviewed outcome without touching the effects pack", async () => {
    const real = JSON.parse((await import("node:fs")).readFileSync(new URL("./fixtures/spells-charm-sleep-8.7.2.json", import.meta.url), "utf8")).spells;
    const equivalents = (await import("../scripts/npc-spell-outcome.mjs")).loadSpellEquivalents(
      JSON.parse((await import("node:fs")).readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8")),
    );
    configureSpellOutcome({ getDocument: async (_u, slug) => real[slug], equivalents, parse: () => null });
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctxFor(target), [charm]);
    expect(lines).toEqual(["takes the effects of the Charm spell (via reviewed equivalent)"]);
    expect(created(target)).toHaveLength(1);
    expect(created(target)[0].flags[MODULE].saveOutcome).toMatchObject({ kind: "hostileActionBlock", spell: "charm" });
  });

  it("a compendium entry that cannot be resolved is reported FAILED -- apply by hand (and creates nothing)", async () => {
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctxFor(target), [charm]);
    expect(lines[0]).toMatch(/FAILED -- apply by hand/);
    expect(created(target)).toEqual([]);
  });

  it("a plain hostileActionBlock (aura-linked) keeps its flags and gains the source token", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctxFor(target), [{ kind: "hostileActionBlock", durationSeconds: 3600 }]);
    const [marker] = created(target);
    expect(marker.flags[MODULE].saveOutcome).toMatchObject({ kind: "hostileActionBlock", sourceActorUuid: "Actor.npc", sourceTokenId: "tokNpc", sourceTokenUuid: "Token.npc" });
    expect(marker.flags[MODULE].saveOutcome.spell).toBeUndefined();
    expect(marker.flags[MODULE].agentSelfEffect).toBe(true);
  });
});
