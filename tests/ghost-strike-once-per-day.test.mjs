/**
 * #4034: Ghost Strike (Ghost Hunter archetype, pf2e 8.7.2): "Once per day, you can infuse a weapon you are carrying with magical energies ... the ghost touch
 * property rune for 10 minutes." The pack item has `system.frequency` NULL (live shape, read by the #3335 triage), so nothing limited it. The module records the
 * use on the item's own frequency, `{ value: 0, max: 1, per: "day" }` (the shape pf2e's own sheet writes with its "add frequency" button), which the offer gate
 * (`isFrequencyAvailable`) already reads and pf2e's rest (`recharge`: a `day` frequency below max returns to max) already restores. Real pack feat and effect.
 * Live shapes: an item's frequency is `{ value, max, per }` or null; a held weapon's `getRollOptions("item")` is an Array; `actor.items` is iterable.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/combat-leaves-4.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { dailyUseRecordUpdate } from "../scripts/frequency-refill.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";

const pf2e = checkPf2eDataDir();
const skip = pf2e.missing;
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const FEAT = skip ? null : pack("feats/archetype/ghost-hunter/ghost-strike.json");
const EFFECT = skip ? null : pack("feat-effects/effect-ghost-strike.json");

const sword = { id: "sword", name: "Longsword", type: "weapon", system: { category: "martial", equipped: { carryType: "held", value: true } }, getRollOptions: (p) => (p === "item" ? ["item:damage:type:slashing", "item:melee"] : []) };

function world({ frequency = null } = {}) {
  const feat = {
    id: "feat-gs", uuid: "Actor.a.Item.feat-gs", slug: "ghost-strike", name: FEAT.name, type: "feat",
    system: { ...structuredClone(FEAT.system), slug: "ghost-strike", frequency },
    flags: { pf2e: { rulesSelections: {} } },
    getOriginData: () => ({ rollOptions: [] }), toMessage: vi.fn(async () => {}),
  };
  feat.update = vi.fn(async (data) => { if (data["system.frequency"]) feat.system.frequency = data["system.frequency"]; if ("system.frequency.value" in data) feat.system.frequency = { ...feat.system.frequency, value: data["system.frequency.value"] }; });
  const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character", action: [], feat: [feat], effect: [] });
  const a = c.actor;
  a.level = 8;
  a.items = [feat, sword];
  a.getRollOptions = () => ["self:level:8"];
  a.combatant = c;
  c.combat = { id: "cb", round: 1, turn: 0, combatants: [c], getFlag: () => undefined, setFlag: async () => {} };
  globalThis.game.time.worldTime = 1000;
  return { combatant: c, actor: a, feat };
}
const offered = async (w) => (await computeSelfEffectVocabularyEntries(w.actor, 3)).map((e) => e.itemId);
const run = (w) => executeSelfEffectFeat(w.combatant, { itemId: w.feat.id, choice: { ruleIndex: 0, value: "sword" }, replacesStance: null });

beforeEach(() => {
  installGlobals();
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === FEAT.system.selfEffect.uuid ? { name: EFFECT.name, slug: "effect-ghost-strike", system: EFFECT.system, uuid, toObject: () => ({ _id: EFFECT._id, name: EFFECT.name, type: "effect", img: EFFECT.img, flags: {}, system: structuredClone(EFFECT.system) }) } : null));
});

describe("the pack facts", () => {
  it.skipIf(skip)("Ghost Strike has no frequency in the pack and says once per day in its text", () => {
    expect(FEAT.system.frequency ?? null).toBeNull();
    expect(FEAT.system.description.value).toMatch(/Once per day, you can infuse a weapon you are carrying/);
  });
  it("the allow-list entry marks it once per day", () => {
    expect(CHOICE_EFFECT_ALLOWLIST["ghost-strike"].oncePerDay).toBe(true);
    expect(CHOICE_EFFECT_ALLOWLIST["ghost-strike"].note).toMatch(/once per day/);
    expect(CHOICE_EFFECT_ALLOWLIST["prayer-touched-weapon"].oncePerDay).toBeUndefined();
  });
});

describe("dailyUseRecordUpdate", () => {
  it("writes the day frequency, spent, only onto an item that has none", () => {
    expect(dailyUseRecordUpdate({ system: { frequency: null } })).toEqual({ "system.frequency": { value: 0, max: 1, per: "day" } });
    expect(dailyUseRecordUpdate({ system: {} })).toEqual({ "system.frequency": { value: 0, max: 1, per: "day" } });
    expect(dailyUseRecordUpdate({ system: { frequency: { value: 1, max: 1, per: "day" } } })).toBeNull();
    expect(dailyUseRecordUpdate(null)).toBeNull();
  });
});

describe("the offer", () => {
  it.skipIf(skip)("is offered while unused (no frequency yet) and while a use is left", async () => {
    expect(await offered(world())).toEqual(["feat-gs"]);
    expect(await offered(world({ frequency: { value: 1, max: 1, per: "day" } }))).toEqual(["feat-gs"]);
  });
  it.skipIf(skip)("is not offered once the day's use is recorded", async () => {
    expect(await offered(world({ frequency: { value: 0, max: 1, per: "day" } }))).toEqual([]);
  });
});

describe("the use", () => {
  it.skipIf(skip)("records the day's use on the item, and it is then no longer offered", async () => {
    const w = world();
    expect((await run(w)).performed).toBe(true);
    expect(w.feat.update.mock.calls.map((c) => c[0])).toEqual([{ "system.frequency": { value: 0, max: 1, per: "day" } }]);
    expect(await offered(w)).toEqual([]);
  });
  it.skipIf(skip)("a second use the same day (a stale candidate) is refused and creates nothing", async () => {
    const w = world();
    await run(w);
    w.actor.createEmbeddedDocuments.mockClear();
    expect(await run(w)).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it.skipIf(skip)("after a rest restores the use (pf2e sets a day frequency back to max) it is offered and usable again", async () => {
    const w = world();
    await run(w);
    w.actor.itemTypes.effect.length = 0; // the 10-minute effect has long ended by the next day
    w.feat.system.frequency = { ...w.feat.system.frequency, value: w.feat.system.frequency.max };
    expect(await offered(w)).toEqual(["feat-gs"]);
    expect((await run(w)).performed).toBe(true);
    expect(w.feat.update).toHaveBeenLastCalledWith({ "system.frequency.value": 0 });
  });
  it.skipIf(skip)("a feat that already carries a frequency spends it exactly as before, with no record written", async () => {
    const w = world({ frequency: { value: 1, max: 1, per: "day" } });
    expect((await run(w)).performed).toBe(true);
    expect(w.feat.update.mock.calls.map((c) => c[0])).toEqual([{ "system.frequency.value": 0 }]);
  });
  it.skipIf(skip)("another allow-listed feat with no frequency records nothing (only the entry marked oncePerDay does)", async () => {
    const hw = pack("feats/archetype/mortal-herald/heralds-weapon.json");
    const hwEffect = pack("feat-effects/effect-heralds-weapon.json");
    const w = world();
    w.feat.slug = "heralds-weapon";
    w.feat.name = hw.name;
    w.feat.system = { ...structuredClone(hw.system), slug: "heralds-weapon", frequency: null };
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === hw.system.selfEffect.uuid ? { name: hwEffect.name, slug: "effect-heralds-weapon", system: hwEffect.system, uuid, toObject: () => ({ _id: hwEffect._id, name: hwEffect.name, type: "effect", img: hwEffect.img, flags: {}, system: structuredClone(hwEffect.system) }) } : null));
    w.actor.system.actions = [{ type: "strike", slug: "fist", ready: true, item: { id: "f", slug: "fist", name: "Fist", type: "weapon", system: { damage: { dice: 1, die: "d4" }, runes: { striking: 0 } }, getRollOptions: () => [] } }];
    const out = await executeSelfEffectFeat(w.combatant, { itemId: w.feat.id, choice: { ruleIndex: 0, value: "fist" }, replacesStance: null });
    expect(out.performed).toBe(true);
    expect(w.feat.update).not.toHaveBeenCalled();
  });
  it.skipIf(skip)("a failed effect creation records no use", async () => {
    const w = world();
    w.actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await run(w)).performed).toBe(false);
    expect(w.feat.update).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
