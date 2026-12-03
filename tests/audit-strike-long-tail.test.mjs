import { describe, it, expect } from "vitest";
import { strikeLongTailRows, rankRows, environmentCount, buildReport } from "../tools/audit-strike-long-tail.mjs";

const item = (name, html, over = {}) => ({
  type: "action",
  name,
  system: { actionType: { value: "action" }, actions: { value: 1 }, description: { value: html }, ...over },
});
const actor = (pack, slug, items) => ({ pack, slug, name: slug, items });

const SACHET = "<p><strong>Requirements</strong> The centaur has at least one herbal sachet</p><hr /><p><strong>Effect</strong> The centaur loads a sachet, then makes a Strike; on a hit the target is sickened 1.</p>";
const ARMOR = "<p>The creature makes a Strike. On a hit, the target's armor takes 4 damage and is dented.</p>";
const RIDER = "<p>The creature makes a Strike. On a hit, the target is knocked prone and glows.</p>";
const TRIGGER = "<p><strong>Trigger</strong> A hovering moon rises over the lake</p><hr /><p><strong>Effect</strong> The creature makes a Strike.</p>";
const PLAIN = "<p>The creature jumps.</p>";

const actors = [
  actor("pathfinder-bestiary", "centaur", [item("Load Sachet", SACHET), item("Jump", PLAIN)]),
  actor("pathfinder-bestiary", "ram", [item("Gnaw Armor", ARMOR), item("Offered", RIDER)]),
  actor("pathfinder-bestiary-2", "ox", [item("Gnaw Armor", ARMOR), item("Reaction Strike", RIDER, { actionType: { value: "reaction" } })]),
  actor("pathfinder-monster-core", "imp", [item("Glow Hit", RIDER), item("Moon Strike", TRIGGER)]),
  actor("pathfinder-monster-core", "eel", [item("Glow Hit", RIDER)]),
  actor("pathfinder-monster-core-2", "owl", [item("Four Actions", RIDER, { actions: { value: null } })]),
];
const environments = {
  pathfinder_bestiary__centaur: ["any"],
  pathfinder_bestiary__ram: ["forest", "plains"],
  pathfinder_monster_core__imp: ["any"],
  pathfinder_monster_core__eel: ["swamp", "any"],
};
const parse = (it) => (it.name === "Offered" ? { shape: "x" } : null);

describe("strikeLongTailRows", () => {
  const rows = strikeLongTailRows(actors, { environments, parse });
  it("excludes offered, non-Strike and non-action abilities", () => {
    const names = rows.map((r) => r.name);
    expect(names).not.toContain("Offered");
    expect(names).not.toContain("Jump");
    expect(names).not.toContain("Reaction Strike");
    expect(names).not.toContain("Four Actions");
  });
  it("detects each family and reason", () => {
    const by = (n) => rows.find((r) => r.name === n);
    expect(by("Load Sachet")).toMatchObject({ family: "interactThenStrike", reason: "interact-then-strike", shape: null });
    expect(by("Gnaw Armor")).toMatchObject({ family: "strikeEquipment", reason: "equipment-effect" });
    expect(by("Glow Hit")).toMatchObject({ family: "oneOffRider", reason: "one-off-rider" });
    expect(by("Moon Strike").reason).toBe("unrecognized-trigger");
    expect(by("Gnaw Armor")).toMatchObject({ pack: "pathfinder-bestiary", actor: "ram" });
  });
});

describe("rankRows", () => {
  const rows = strikeLongTailRows(actors, { environments, parse });
  const ranked = rankRows(rows, { environments });
  const n = environmentCount(environments);
  it("counts the non-any environments", () => expect(n).toBe(3));
  it("computes frequency and score", () => {
    const g = (name) => ranked.find((x) => x.name === name);
    expect(g("Load Sachet")).toMatchObject({ creaturesSharingAbilityName: 1, encounterFrequency: 3, score: 3 });
    // ram: 2 envs, ox: missing => 1
    expect(g("Gnaw Armor")).toMatchObject({ creaturesSharingAbilityName: 2, encounterFrequency: 3, score: 6 });
    // imp any=3, eel [swamp, any] includes any => 3
    expect(g("Glow Hit")).toMatchObject({ creaturesSharingAbilityName: 2, encounterFrequency: 6, score: 12 });
  });
  it("sorts by score desc then name asc", () => {
    expect(ranked.map((g) => g.name)).toEqual(["Glow Hit", "Gnaw Armor", "Load Sachet", "Moon Strike"]);
    const tie = rankRows(
      [
        { pack: "p", actor: "b", name: "Zed", family: "oneOffRider", reason: "one-off-rider", item: {}, shape: null },
        { pack: "p", actor: "a", name: "Alpha", family: "oneOffRider", reason: "one-off-rider", item: {}, shape: null },
      ],
      { environments: {} },
    );
    expect(tie.map((g) => g.name)).toEqual(["Alpha", "Zed"]);
  });
  it("is deterministic", () => {
    const again = rankRows(strikeLongTailRows(actors, { environments, parse }), { environments });
    expect(again).toEqual(ranked);
  });
});

describe("buildReport", () => {
  const rows = strikeLongTailRows(actors, { environments, parse });
  const ranked = rankRows(rows, { environments });
  const md = buildReport(ranked, rows);
  it("prints per-family counts and the >= 5 members line", () => {
    expect(md).toMatch(/Per-family totals/);
    expect(md).toMatch(/oneOffRider: \d+ abilities, \d+ groups/);
    expect(md).toMatch(/groups with >= 5 members/);
  });
});
