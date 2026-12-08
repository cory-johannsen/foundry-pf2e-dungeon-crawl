import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { validateProseTable, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const audit = load("tests/fixtures/npc-prose-audit.json");

const BY_CREATURE = {
  "Reef Octopus": { key: "ink-cloud|reef-octopus", hash: "166e2c2794a655", feet: 10, blocksSight: false },
  "Cecaelia Trapper": { key: "ink-cloud|cecaelia-trapper", hash: "13ca744f56b1fa", feet: 10, blocksSight: true },
  "Giant Octopus": { key: "ink-cloud|giant-octopus", hash: "1321071f45eec4", feet: 30, blocksSight: false },
  Kraken: { key: "ink-cloud|kraken", hash: "09985d8afdc66d", feet: 80, blocksSight: false },
};
const inkRows = audit.entries.filter((r) => r.ability === "Ink Cloud");
const inkEntries = table.filter((e) => e.name === "Ink Cloud");
const itemFor = (row, text = row.text) => ({ name: "Ink Cloud", system: { description: { value: `<p>${text}</p>` } } });

describe("Ink Cloud table entries (#1774)", () => {
  it("the table validates with zero problems and holds exactly the five entries", () => {
    expect(validateProseTable(table).problems).toEqual([]);
    expect(inkEntries.map((e) => e.key).sort()).toEqual([...Object.values(BY_CREATURE).map((c) => c.key), "ink-cloud|baolen"].sort());
  });

  it("the audit inventory has the four real rows, all shipped and expressible", () => {
    expect(inkRows.map((r) => r.creatures[0]).sort()).toEqual(Object.keys(BY_CREATURE).sort());
    for (const row of inkRows) {
      expect(row.descriptionHash).toBe(BY_CREATURE[row.creatures[0]].hash);
      expect(row).toMatchObject({ category: "zone", expressible: "yes", shipped: true });
      expect(row).not.toHaveProperty("missingPrimitive");
    }
  });

  for (const row of inkRows) {
    const who = row.creatures[0];
    const spec = BY_CREATURE[who];
    describe(who, () => {
      const entry = inkEntries.find((e) => e.key === spec.key);

      it("matches exactly its own entry through matchProseEntry, and a one-word change makes it stale", () => {
        const hit = matchProseEntry(table, itemFor(row));
        expect(hit.entry?.key).toBe(spec.key);
        expect(hit.stale).toBeNull();
        const changed = matchProseEntry(table, itemFor(row, row.text.replace("cloud", "fog")));
        expect(changed.entry).toBeNull();
        expect(changed.stale?.name).toBe("Ink Cloud");
      });

      it("its fixture hash is the real text's hash", () => {
        expect(entry.fixture).toEqual({ name: "Ink Cloud", cost: 1, descriptionHash: spec.hash });
        expect(descriptionHash(`<p>${row.text}</p>`)).toBe(spec.hash);
      });

      it("is a water-only 1-action cloud with the 2d6 recharge, a smell limitation and a 60 s zone", () => {
        expect(entry).toMatchObject({ cost: 1, requirements: ["onTerrain:water"], recharge: "2d6" });
        // The Kraken's text has no smell clause, so it lists none.
        if (who === "Kraken") expect(entry.limitations).toEqual([]);
        else expect(entry.limitations.join(" ")).toMatch(/smell/);
        const zone = entry.steps.find((s) => s.op === "createZone");
        expect(zone).toMatchObject({ shape: "emanation", distanceFeet: spec.feet, center: "self", duration: 60, followsSource: false, obscure: { blocksSight: spec.blocksSight } });
        expect(zone).not.toHaveProperty("terrain");
        expect(entry.summary).toContain(`${spec.feet}`);
        expect(entry.reviewer).toMatch(/Hidden|Undetected/);
        expect(entry.reviewer).toMatch(/1 minute|60 s/);
      });
    });
  }

  it("only the Kraken and the Baolen have a note step, and the Kraken carries the poison DC", () => {
    for (const e of inkEntries) {
      const notes = e.steps.filter((s) => s.op === "note");
      if (e.key === "ink-cloud|kraken") {
        expect(notes).toHaveLength(1);
        expect(notes[0].text).toMatch(/Fortitude DC 39/);
        expect(notes[0].text).toMatch(/4d6 poison/);
        expect(notes[0].text).toMatch(/Sickened 1/);
      } else if (e.key === "ink-cloud|baolen") expect(notes).toHaveLength(1);
      else expect(notes).toEqual([]);
    }
  });
});

// The Baolen (Revenge of the Runelords bestiary) is outside the five audited books, so it has no audit row; this is its real item text.
const BAOLEN_TEXT = "The kraken releases a cloud of black, venomous ink in an @Template[emanation|distance:80]. This cloud has no effect outside water. Creatures inside the ink cloud are exposed to retrocognitive ink poison and are Undetected while inside the cloud. The kraken can't use Ink Cloud again for [[/br 2d6 #Recharge Ink Cloud]]{2d6 rounds}, and the cloud dissipates after 1 minute.";

describe("Baolen Ink Cloud entry (#1774)", () => {
  const entry = table.find((e) => e.key === "ink-cloud|baolen");

  it("matches its real text, and a one-word change makes it stale", () => {
    const hit = matchProseEntry(table, { name: "Ink Cloud", system: { description: { value: `<p>${BAOLEN_TEXT}</p>` } } });
    expect(hit.entry?.key).toBe("ink-cloud|baolen");
    const changed = matchProseEntry(table, { name: "Ink Cloud", system: { description: { value: `<p>${BAOLEN_TEXT.replace("80", "90")}</p>` } } });
    expect(changed.entry).toBeNull();
    expect(changed.stale).not.toBeNull();
  });

  it("is an 80 ft non-sight-blocking water cloud from its own book with a retrocognitive note and no DC", () => {
    expect(entry).toMatchObject({ source: "revenge-of-the-runelords-bestiary", cost: 1, requirements: ["onTerrain:water"], recharge: "2d6" });
    const zone = entry.steps.find((s) => s.op === "createZone");
    expect(zone).toMatchObject({ distanceFeet: 80, duration: 60, followsSource: false, obscure: { blocksSight: false } });
    const notes = entry.steps.filter((s) => s.op === "note");
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toMatch(/retrocognitive/);
    expect(notes[0].text).not.toMatch(/DC \d/);
  });

  it("has no audit row (the audit covers five books)", () => {
    expect(audit.entries.some((r) => r.descriptionHash === "03c266e2c6484e")).toBe(false);
  });
});
