import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyReactionItem, EXECUTABLE_SHAPES } from "../scripts/npc-reaction-triggers.mjs";
import { NPC_REACTION_OVERRIDES, findReactionOverride } from "../scripts/npc-reaction-overrides.mjs";
import { GAZE_FAMILY } from "../scripts/npc-aura-linked-abilities.mjs";

// #1646: the ten real Petrifying Glance items (pf2e 8.5.0).
const rows = JSON.parse(readFileSync(new URL("./fixtures/npc-petrifying-glance-items.json", import.meta.url), "utf8"));
const itemOf = (row, html) => ({
  id: "g",
  name: row.name,
  type: "action",
  system: { ...row.system, description: { value: html ?? row.system.description.value } },
});

const GUARDS = [
  "If it fails, it's Slowed 1 for 1 minute as its body slowly stiffens",
  "If it fails, it becomes Slowed 1 for 1 minute as its body stiffens",
  "it gains the Slowed 1 condition for 1 minute as its body slowly stiffens",
];

describe("#1646 Petrifying Glance override entries", () => {
  it("has the ten real items", () => {
    expect(rows).toHaveLength(10);
  });

  it("every real Glance classifies as an executable saveCondition", () => {
    for (const row of rows) {
      const c = classifyReactionItem(itemOf(row));
      expect(c, row.creature).toMatchObject({
        trigger: { kind: "proximityStartTurn", params: { rangeFeet: 30 } },
        effect: {
          shape: "saveCondition",
          params: {
            save: "fortitude",
            failureConditions: [{ slug: "slowed", value: 1, durationSeconds: 60, sourceFamily: GAZE_FAMILY }],
            requiresSightIfVisual: true,
          },
        },
        executable: true,
        override: true,
      });
    }
  });

  it("the table holds an array of three guarded entries", () => {
    const entry = NPC_REACTION_OVERRIDES.get("petrifying glance");
    expect(Array.isArray(entry)).toBe(true);
    expect(entry.map((e) => e.verifiedAgainstSubstring)).toEqual(GUARDS);
  });

  it("each guard matches exactly its own group (4, 5, 1)", () => {
    const entry = NPC_REACTION_OVERRIDES.get("petrifying glance");
    const counts = entry.map((e) => rows.filter((r) => findReactionOverride(itemOf(r)) === e).length);
    expect(counts).toEqual([4, 5, 1]);
    for (const r of rows) {
      const plain = r.system.description.value.replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      expect(GUARDS.filter((g) => plain.includes(g)), r.creature).toHaveLength(1);
    }
  });

  it("a one-word change in the guard sentence disables the entry", () => {
    for (const row of rows) {
      const html = row.system.description.value.replace("body", "form");
      expect(html).not.toBe(row.system.description.value);
      expect(classifyReactionItem(itemOf(row, html)), row.creature).toMatchObject({ override: false, executable: false });
    }
  });

  it("the pre-existing entries still classify as before", () => {
    const bite = {
      name: "Avenging Bite",
      type: "action",
      system: {
        actionType: { value: "reaction" },
        description: { value: "<p>When a creature within the reach of the warg's bite attacks one of its allies, the warg can spend its reaction to make a jaws Strike against that creature.</p>" },
      },
    };
    expect(classifyReactionItem(bite)).toMatchObject({ effect: { shape: "counterStrike" }, executable: true, override: true });
    // #1888: Trip Up is hash-pinned now; the loose "must attempt a" text no longer matches it.
    expect(findReactionOverride({ name: "Trip Up", system: { description: { value: "<p>must attempt a Reflex</p>" } } })).toBeNull();
    expect(EXECUTABLE_SHAPES).toContain("counterStrike");
    expect(EXECUTABLE_SHAPES).toContain("saveCondition");
  });
});

describe("#1646 derived def carries the saveCondition params", () => {
  it("a Basilisk's Glance yields one derived saveCondition def", async () => {
    const { buildDerivedReactionDefs } = await import("../scripts/npc-reaction-triggers.mjs");
    const item = itemOf(rows.find((r) => r.creature === "Basilisk"));
    const defs = buildDerivedReactionDefs({ items: [item] });
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatchObject({ derived: true, triggers: ["proximityStartTurn"], shape: "saveCondition", limb: null });
    expect(defs[0].saveCondition.save).toBe("fortitude");
  });

  it("a counter-Strike def gains no shape key", async () => {
    const { buildDerivedReactionDefs } = await import("../scripts/npc-reaction-triggers.mjs");
    const bite = {
      id: "b",
      name: "Avenging Bite",
      type: "action",
      system: {
        actionType: { value: "reaction" },
        description: { value: "<p>When a creature within the reach of the warg's bite attacks one of its allies, the warg can spend its reaction to make a jaws Strike against that creature.</p>" },
      },
    };
    const [def] = buildDerivedReactionDefs({ items: [bite] });
    expect(def).not.toHaveProperty("shape");
    expect(def).not.toHaveProperty("saveCondition");
  });
});
