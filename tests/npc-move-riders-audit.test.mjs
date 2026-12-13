import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { classifyReactionItem } from "../scripts/npc-reaction-triggers.mjs";

// #1898 audit: every real pf2e 8.7.2 item named Heads Will Roll!, Flying Leap, Rocketing Strafe, Darting Flurry or
// Opportune Dodge, as tools/audit-move-riders.mjs recorded it. The hashes come from the pack; the offered flags are
// re-derived here from the items in tests/fixtures/npc-move-multi-strike-8.7.2.json (the same texts).
const audit = JSON.parse(readFileSync(new URL("./fixtures/npc-move-riders-audit.json", import.meta.url), "utf8"));
const items = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8")).entries;

describe("#1898 move-plus-multi-Strike riders over real 8.7.2 text", () => {
  it("11 real items: 10 offered (6 Heads Will Roll!, Flying Leap, Rocketing Strafe, Darting Flurry, Opportune Dodge), the Desmohund's Flying Leap not", () => {
    expect(audit.rows).toHaveLength(11);
    expect(audit.offered).toBe(10);
    expect(audit.rows.filter((r) => !r.offered).map((r) => `${r.creature}: ${r.name}`)).toEqual(["Desmohund: Flying Leap"]);
    const offered = {};
    for (const r of audit.rows.filter((x) => x.offered)) offered[r.name] = (offered[r.name] ?? 0) + 1;
    expect(offered).toEqual({ "Darting Flurry": 1, "Heads Will Roll!": 6, "Flying Leap": 1, "Opportune Dodge": 1, "Rocketing Strafe": 1 });
  });
  it("every offered row names what is not modeled", () => {
    for (const r of audit.rows.filter((x) => x.offered)) expect(r.note.length, r.name).toBeGreaterThan(20);
  });
  it("each row's hash and offered flag match the real item run through the real parser", () => {
    for (const row of audit.rows) {
      const entry = items.find((e) => e.actor === row.creature && e.name === row.name);
      expect(entry, `${row.creature}: ${row.name}`).toBeDefined();
      expect(descriptionHash(entry.item.system.description.value), row.creature).toBe(row.descriptionHash);
      const offered = entry.item.system.actionType.value === "reaction"
        ? classifyReactionItem({ id: "x", name: row.name, type: "action", system: entry.item.system }).executable
        : parseMovementAbility(entry.item) !== null;
      expect(offered, `${row.creature}: ${row.name}`).toBe(row.offered);
    }
  });
});
