import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateFireTable, setFireTable, fireEntryFor, readAreaSave } from "../scripts/npc-fire-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, dataOf, fontItem, selfWorld, saveFoe } from "./helpers/totum-font-fixture.mjs";

// #1980: Briar's Hold (the real item): "Each creature within 20 feet must succeed at a @Check[fortitude|dc:36] save or
// become Slowed 1 for 1 minute. When a creature already slowed by Briar's Hold fails its Fortitude save, it becomes
// Petrified for 1 minute but is turned to wood instead of stone." Requires the font attuned to wood; incapacitation.
const MODULE = "pf2e-dungeon-crawl";
const WOOD = ["elemental-attunement:wood"];
const NOW = 5000;

beforeEach(() => {
  installGlobals();
  setFireTable(TABLE);
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.time = { worldTime: NOW };
  globalThis.CONFIG.PF2E = { actionTraits: { incapacitation: "Incapacitation", wood: "Wood" }, effectTraits: {} };
});
afterEach(() => setFireTable(null));

const world = ({ foes, options = WOOD, items = [fontItem("Briar's Hold", "bh1")] } = {}) => selfWorld({ items, foes, options });
const offered = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.mover, remaining)).filter((e) => e.family === "areaSaveCondition");
const candidateOf = (entry) => ({ type: "npcSelf", family: "areaSaveCondition", itemId: "bh1", targetId: null, affectedIds: entry?.affectedIds ?? [] });
const use = async (w) => {
  const [entry] = await offered(w);
  return executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry));
};
const expiry = (w) => w.combat.getFlag(MODULE, "npcAbilityExpiry") ?? [];
/** A Slowed condition item as a Briar's Hold failure leaves it: flagged with the family and the font's actor id. */
const heldBy = (actorId, family = "Briar's Hold", value = 1) => ({ slug: "slowed", value, flags: { [MODULE]: { sourceFamily: family, sourceActorId: actorId } } });

describe("readAreaSave reads the radius, save and DC from the item text (#1980)", () => {
  it("reads the real item", () => {
    expect(readAreaSave(dataOf("Briar's Hold"))).toEqual({ radiusFeet: 20, save: "fortitude", dc: 36 });
  });
  it("is null for a missing radius, a missing check or no text", () => {
    const item = structuredClone(dataOf("Briar's Hold"));
    item.system.description.value = item.system.description.value.replace("within 20 feet", "nearby");
    expect(readAreaSave(item)).toBeNull();
    const noCheck = structuredClone(dataOf("Briar's Hold"));
    noCheck.system.description.value = noCheck.system.description.value.replace("@Check[fortitude|dc:36]", "a save");
    expect(readAreaSave(noCheck)).toBeNull();
    expect(readAreaSave({ system: {} })).toBeNull();
    expect(readAreaSave(null)).toBeNull();
  });
});

describe("Briar's Hold is offered only to a wood-attuned font with a creature within 20 feet (#1980)", () => {
  it("is a 2-action entry listing the opposing creatures within 20 feet", async () => {
    const w = world({ foes: [saveFoe("f1", 2, 1), saveFoe("f2", 4, 1), saveFoe("far", 6, 1)] });
    expect(await offered(w)).toEqual([expect.objectContaining({ family: "areaSaveCondition", name: "Briar's Hold", cost: 2, itemId: "bh1", affectedIds: ["f1", "f2"] })]);
  });
  it("is not offered unattuned, attuned to another element, with unreadable options, with none in range or without 2 actions", async () => {
    const foes = () => [saveFoe("f1", 2, 1)];
    expect(await offered(world({ foes: foes(), options: [] }))).toEqual([]);
    expect(await offered(world({ foes: foes(), options: ["elemental-attunement:water"] }))).toEqual([]);
    expect(await offered(world({ foes: foes(), options: null }))).toEqual([]);
    expect(await offered(world({ foes: [saveFoe("far", 6, 1)] }))).toEqual([]);
    expect(await offered(world({ foes: foes() }), 1)).toEqual([]);
  });
  it("is not offered for a changed text (another DC or radius)", async () => {
    for (const [from, to] of [["dc:36", "dc:40"], ["within 20 feet", "within 30 feet"]]) {
      const items = [fontItem("Briar's Hold", "bh1")];
      items[0].system.description = { value: items[0].system.description.value.replace(from, to) };
      expect(await offered(world({ foes: [saveFoe("f1", 2, 1)], items }))).toEqual([]);
    }
  });
  it("an entry whose DC differs from the text is dropped at use (the offer and the item disagree)", async () => {
    const w = world({ foes: [saveFoe("f1", 2, 1)] });
    const [entry] = await offered(w);
    setFireTable(TABLE.map((e) => (e.name === "Briar's Hold" ? { ...e, dc: 40 } : e)));
    expect(await executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry))).toMatchObject({ performed: false });
  });
});

describe("using Briar's Hold (#1980)", () => {
  it("a first failure: Slowed 1 for 1 minute, flagged as Briar's Hold's own, with a 60 s expiry", async () => {
    const f1 = saveFoe("f1", 2, 1, { outcome: "failure" });
    const w = world({ foes: [f1] });
    expect(await use(w)).toMatchObject({ performed: true });
    expect(f1.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(f1.actor.increaseCondition.mock.calls[0]).toEqual(["slowed", { value: 1 }]);
    expect(f1.actor.conditions[0].flags[MODULE]).toEqual({ sourceFamily: "Briar's Hold", sourceActorId: "npc" });
    expect(expiry(w)).toEqual([expect.objectContaining({ targetId: "f1", conditionSlug: "slowed", source: "Briar's Hold", expiresAtWorldTime: NOW + 60 })]);
  });
  it("a critical failure is a failure: Slowed 1", async () => {
    const f1 = saveFoe("f1", 2, 1, { outcome: "criticalFailure" });
    await use(world({ foes: [f1] }));
    expect(f1.actor.increaseCondition.mock.calls.map((c) => c[0])).toEqual(["slowed"]);
  });
  it("a second failure by a creature already slowed by this font's Briar's Hold: Petrified for 1 minute", async () => {
    const f1 = saveFoe("f1", 2, 1, { outcome: "failure", condition: [heldBy("npc")] });
    const w = world({ foes: [f1] });
    await use(w);
    expect(f1.actor.increaseCondition.mock.calls.map((c) => c[0])).toEqual(["petrified"]);
    expect(f1.actor.conditions.find((c) => c.slug === "petrified").flags[MODULE]).toEqual({ sourceFamily: "Briar's Hold", sourceActorId: "npc" });
    expect(expiry(w)).toEqual([expect.objectContaining({ targetId: "f1", conditionSlug: "petrified", source: "Briar's Hold", expiresAtWorldTime: NOW + 60 })]);
  });
  it("a saving creature gets nothing, whether or not it is already slowed", async () => {
    const a = saveFoe("a", 2, 1, { outcome: "success" });
    const b = saveFoe("b", 3, 1, { outcome: "criticalSuccess", condition: [heldBy("npc")] });
    const w = world({ foes: [a, b] });
    await use(w);
    expect(a.actor.increaseCondition).not.toHaveBeenCalled();
    expect(b.actor.increaseCondition).not.toHaveBeenCalled();
    expect(expiry(w)).toEqual([]);
  });
  it("a creature slowed by something else (no flag, another family, another creature's) is not petrified", async () => {
    const byHand = saveFoe("hand", 2, 1, { outcome: "failure", condition: [{ slug: "slowed", value: 1, flags: {} }] });
    const otherFamily = saveFoe("fam", 3, 1, { outcome: "failure", condition: [heldBy("npc", "Frost Breath")] });
    const otherFont = saveFoe("fnt", 4, 1, { outcome: "failure", condition: [heldBy("someone-else")] });
    await use(world({ foes: [byHand, otherFamily, otherFont] }));
    for (const f of [byHand, otherFamily, otherFont]) expect(f.actor.increaseCondition.mock.calls.map((c) => c[0])).not.toContain("petrified");
  });
  it("a creature whose Briar's Hold Slowed is gone (expired) becomes Slowed 1 again, not Petrified", async () => {
    const f1 = saveFoe("f1", 2, 1, { outcome: "failure", condition: [] });
    await use(world({ foes: [f1] }));
    expect(f1.actor.increaseCondition.mock.calls.map((c) => c[0])).toEqual(["slowed"]);
  });
  it("rolls Fortitude DC 36 as an incapacitation save the system shifts: the font is the origin, the item and its traits are passed", async () => {
    const f1 = saveFoe("f1", 2, 1, { outcome: "failure" });
    const w = world({ foes: [f1] });
    await use(w);
    const args = f1.actor.saves.fortitude.roll.mock.calls[0][0];
    expect(args).toMatchObject({ dc: { value: 36 }, origin: w.mover.actor });
    expect(args.item.name).toBe("Briar's Hold");
    expect(args.extraRollOptions).toEqual(expect.arrayContaining(["incapacitation", "item:trait:incapacitation"]));
  });
  it("a creature beyond 20 feet is not rolled; an ally within 20 feet is not rolled and the GM is told", async () => {
    const far = saveFoe("far", 5, 1, { outcome: "failure" });
    const near = saveFoe("near", 2, 1, { outcome: "failure" });
    const ally = saveFoe("ally", 3, 1, { outcome: "failure", disposition: -1 });
    const w = world({ foes: [far, near, ally] });
    const out = await use(w);
    expect(far.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(ally.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(near.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(out.gmNote).toMatch(/ally/);
    expect(out.gmNote).toMatch(/ally/);
  });
  it("one creature's failed save never stops the others", async () => {
    const a = saveFoe("a", 2, 1, { outcome: "failure" });
    a.actor.saves.fortitude.roll.mockRejectedValueOnce(new Error("boom"));
    const b = saveFoe("b", 3, 1, { outcome: "failure" });
    await use(world({ foes: [a, b] }));
    expect(b.actor.increaseCondition).toHaveBeenCalledTimes(1);
  });
  it("posts the ability card once and refuses a stale use (attunement changed) spending nothing", async () => {
    const f1 = saveFoe("f1", 2, 1, { outcome: "failure" });
    const w = world({ foes: [f1] });
    const [entry] = await offered(w);
    w.mover.actor.getRollOptions = () => ["elemental-attunement:air"];
    expect(await executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry))).toMatchObject({ performed: false });
    expect(f1.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    w.mover.actor.getRollOptions = () => WOOD;
    await executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry));
    expect(w.mover.actor.items[0].toMessage).toHaveBeenCalledTimes(1);
  });
});

describe("the areaSaveCondition table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  it("is the reviewed entry for the real item", () => {
    expect(TABLE.find((e) => e.name === "Briar's Hold")).toEqual({
      family: "areaSaveCondition", name: "Briar's Hold", descriptionHash: "12f799ed96c395", requiresRollOption: "elemental-attunement:wood",
      radiusFeet: 20, save: "fortitude", dc: 36,
      onFail: { condition: "slowed", value: 1, durationSeconds: 60 },
      escalation: { whenCarrying: "slowed", source: "Briar's Hold", condition: "petrified", durationSeconds: 60 },
    });
    expect(fireEntryFor(dataOf("Briar's Hold"), TABLE)).toBe(TABLE.find((e) => e.name === "Briar's Hold"));
  });
  it.each([
    ["no gate", (e) => { delete e.requiresRollOption; }, /requiresRollOption/],
    ["no radius", (e) => { e.radiusFeet = 0; }, /radiusFeet/],
    ["an unknown save", (e) => { e.save = "luck"; }, /save/],
    ["no DC", (e) => { delete e.dc; }, /dc/],
    ["no failure condition", (e) => { delete e.onFail; }, /onFail/],
    ["a zero duration", (e) => { e.onFail.durationSeconds = 0; }, /onFail/],
    ["an escalation without its source", (e) => { delete e.escalation.source; }, /escalation/],
    ["no escalation", (e) => { delete e.escalation; }, /escalation/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Briar's Hold"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Briar's Hold")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});
