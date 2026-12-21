import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, enterStage, nextSaveDue, resolveAffliction, buildMarkerRecord, MODULE_ID } from "../scripts/afflictions.mjs";
import { swarmItem, hashOfItem } from "./helpers/swarm-pack.mjs";

// #2799: the two affliction entries the swarms' Swarming Bites expose to, pinned to the REAL pf2e 8.7.2 affliction items.
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const venomItem = () => swarmItem("Mandragora Swarm", "Mandragora Swarm Venom");
const feverItem = () => swarmItem("Flea Swarm", "Flea Fever");
const conds = (def, i) => def.stages[i].conditions.map((c) => `${c.slug}${c.value ? ` ${c.value}` : ""}`);

describe("Mandragora Swarm Venom", () => {
  const def = () => table.entries.get("mandragora-swarm-venom");
  it("is loaded (its reviewed text hash matches), pinned to the real item's text and hash", () => {
    expect(table.disabled.filter((d) => /mandragora|flea/.test(d.slug))).toEqual([]);
    expect(def().reviewed.textHash).toBe(hashOfItem(venomItem()));
    expect(def().reviewed.sourceText).toBe(venomItem().system.description.value);
    expect(descriptionHash(def().reviewed.sourceText)).toBe("13ea9c445e2929");
    expect(resolveAffliction("Mandragora Swarm Venom", table).slug).toBe("mandragora-swarm-venom");
  });
  it("is a poison, Fortitude DC 40, maximum duration 6 rounds, three stages of 1 round each", () => {
    expect(def()).toMatchObject({ name: "Mandragora Swarm Venom", traits: ["poison"], save: { type: "fortitude", dc: 40 }, maxDuration: 36 });
    expect(def().stages).toHaveLength(3);
    expect(def().stages.map((s) => s.duration)).toEqual([6, 6, 6]);
  });
  it("stage 1: 4d6 poison and Stupefied 1; stage 2: 4d6 poison, Confused and Stupefied 1; stage 3: 6d6 poison, Confused and Stupefied 1", () => {
    expect(def().stages.map((s) => s.damage)).toEqual([[{ formula: "4d6", type: "poison" }], [{ formula: "4d6", type: "poison" }], [{ formula: "6d6", type: "poison" }]]);
    expect(conds(def(), 0)).toEqual(["stupefied 1"]);
    expect(conds(def(), 1).sort()).toEqual(["confused", "stupefied 1"]);
    expect(conds(def(), 2).sort()).toEqual(["confused", "stupefied 1"]);
  });
  it("one changed word in the real text would disable it (the entry's own hash check)", () => {
    const changed = structuredClone(raw).map((e) => (e.slug === "mandragora-swarm-venom" ? { ...e, reviewed: { ...e.reviewed, sourceText: e.reviewed.sourceText.replace("6d6", "7d6") } } : e));
    expect(loadAfflictionTable(changed, { hashOf: descriptionHash }).disabled.map((d) => d.slug)).toContain("mandragora-swarm-venom");
  });
});

describe("Flea Fever", () => {
  const def = () => table.entries.get("flea-fever");
  it("is loaded, pinned to the real item's text and hash", () => {
    expect(def().reviewed.textHash).toBe(hashOfItem(feverItem()));
    expect(def().reviewed.sourceText).toBe(feverItem().system.description.value);
    expect(descriptionHash(def().reviewed.sourceText)).toBe("0e4c0a28c32eb9");
    expect(resolveAffliction("Flea Fever", table).slug).toBe("flea-fever");
  });
  it("is a disease, Fortitude DC 19, five stages: Drained 1 (1d4 hours), Drained 1 + Sickened 1, Drained 2 + Sickened 1, Drained 3 + Sickened 1 (1 day each), dead", () => {
    expect(def()).toMatchObject({ name: "Flea Fever", traits: ["disease"], save: { type: "fortitude", dc: 19 } });
    expect(def().maxDuration).toBeUndefined();
    expect(def().stages).toHaveLength(5);
    expect(conds(def(), 0)).toEqual(["drained 1"]);
    expect(conds(def(), 1).sort()).toEqual(["drained 1", "sickened 1"]);
    expect(conds(def(), 2).sort()).toEqual(["drained 2", "sickened 1"]);
    expect(conds(def(), 3).sort()).toEqual(["drained 3", "sickened 1"]);
    expect(def().stages[4]).toMatchObject({ outcome: "death", conditions: [] });
    expect(def().stages.slice(1, 4).map((s) => s.duration)).toEqual([86400, 86400, 86400]);
  });
  it("stage 1 lasts 1d4 hours, rolled when the stage is entered (a dice duration, not a fixed number)", () => {
    expect(def().stages[0].duration).toBeUndefined();
    expect(def().stages[0].durationDice).toEqual({ formula: "1d4", unitSeconds: 3600 });
  });
  it("#3247: the card's Drained clause is enforced by the lock, so no stage text calls it a note", () => {
    const texts = def().stages.slice(0, 4).map((s) => s.text);
    for (const t of texts) {
      expect(t).toMatch(/can't be reduced or recovered from naturally until the disease is cured/);
      expect(t).not.toMatch(/does not enforce/);
    }
  });
  it("#3247: each of the four condition stages locks Drained; the death stage locks nothing; the reviewed block is the pack's own", () => {
    expect(def().stages.slice(0, 4).map((s) => s.lockedCondition)).toEqual(["drained", "drained", "drained", "drained"]);
    expect(def().stages[4].lockedCondition).toBeUndefined();
    expect(def().reviewed.textHash).toBe(hashOfItem(feverItem()));
    expect(def().reviewed.sourceText).toBe(feverItem().system.description.value);
  });
});

describe("a dice stage duration", () => {
  const fever = () => table.entries.get("flea-fever");
  function target() {
    const marker = { name: "m", flags: { [MODULE_ID]: { affliction: buildMarkerRecord({ def: fever(), sourceTokenId: "t", round: 1, worldTime: 1000 }) } }, update: vi.fn(async function (u) { Object.assign(this.flags[MODULE_ID], { affliction: u[`flags.${MODULE_ID}.affliction`] ?? this.flags[MODULE_ID].affliction }); }) };
    return { marker, victim: { name: "V", actor: { items: [marker], itemTypes: { effect: [marker] } } } };
  }
  const deps = (over = {}) => ({ table, hashOf: descriptionHash, worldTime: () => 5000, applyCondition: vi.fn(async () => true), removeCondition: async () => {}, applyDamage: async () => {}, post: async () => {}, whisper: vi.fn(async () => {}), ...over });
  const recordOf = (marker) => marker.flags[MODULE_ID].affliction;
  it("enterStage rolls the dice once through deps.rollDice and stores hours as seconds on the marker; the next save is due only then", async () => {
    const { marker, victim } = target();
    const d = deps({ rollDice: vi.fn(async () => 3) });
    await enterStage(victim, marker, 1, d);
    expect(d.rollDice).toHaveBeenCalledWith("1d4");
    expect(d.rollDice).toHaveBeenCalledTimes(1);
    const rec = recordOf(marker);
    expect(rec.stageDuration).toBe(3 * 3600);
    expect(nextSaveDue(rec, fever(), 5000 + 3 * 3600 - 1)).toBe(false);
    expect(nextSaveDue(rec, fever(), 5000 + 3 * 3600)).toBe(true);
  });
  it("a fixed-duration stage clears a previous stage's rolled duration", async () => {
    const { marker, victim } = target();
    await enterStage(victim, marker, 1, deps({ rollDice: async () => 2 }));
    await enterStage(victim, marker, 2, deps({ rollDice: vi.fn() }));
    expect(recordOf(marker).stageDuration).toBeUndefined();
    expect(nextSaveDue(recordOf(marker), fever(), 5000 + 86400)).toBe(true);
  });
  it("an unusable roll (no roller, a throw, 0) leaves no duration: no save falls due, and the GM is told", async () => {
    for (const rollDice of [undefined, async () => { throw new Error("no dice"); }, async () => 0, async () => NaN]) {
      const { marker, victim } = target();
      const d = deps({ rollDice });
      await enterStage(victim, marker, 1, d);
      expect(recordOf(marker).stageDuration).toBeUndefined();
      expect(nextSaveDue(recordOf(marker), fever(), 999999999)).toBe(false);
      expect(d.whisper).toHaveBeenCalledWith(expect.stringMatching(/1d4 hours/));
    }
  });
  it("validation: a stage with both a duration and durationDice, or a bad formula/unit, disables the entry", () => {
    const withStage = (patch) => structuredClone(raw).map((e) => (e.slug === "flea-fever" ? { ...e, stages: e.stages.map((s, i) => (i === 0 ? { ...s, ...patch } : s)) } : e));
    for (const patch of [{ duration: 60 }, { durationDice: { formula: "banana", unitSeconds: 3600 } }, { durationDice: { formula: "1d4", unitSeconds: 0 } }, { durationDice: { formula: "1d4" } }]) {
      expect(loadAfflictionTable(withStage(patch), { hashOf: descriptionHash }).disabled.map((d) => d.slug), JSON.stringify(patch)).toContain("flea-fever");
    }
  });
});
