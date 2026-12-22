import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1759: each reviewed single-ally entry is described to the model with its ally and (for a Command) its choice,
// the heal or temporary HP, and the window.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries: allEntries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
// #1673: the Interpose entries (bond-target) are checked in tests/npc-interpose-table.test.mjs and tests/interpose-target.test.mjs.
// #2271: the Theater Phantasm's Spotlight is checked in tests/dungeon-combat-spotlight.test.mjs against the real items.
const entries = allEntries.filter((e) => e.targetFilter !== "bond-target" && e.targetFilter !== "event-striker" && e.key !== "ally-single|spotlight-theater-phantasm");

beforeAll(() => setAllySingleTable(allEntries));
afterAll(() => setAllySingleTable(null));

const itemFor = (entry) => slice.entries.find((f) => f.descriptionHash === entry.descriptionHash)?.item;
const describe1 = (entry, extra = {}) => describeNpcSelfAbility(parseSelfAbility(itemFor(entry)), { allyNames: ["Goblin Warrior"], effectSummary: "a bonus", durationLabel: "1 round", ...extra });

describe("single-ally vocabulary text (#1759)", () => {
  it("has a slice item and a parsed descriptor for every entry", () => {
    expect(entries).toHaveLength(22); // #1949: + Artificer's Command; #3042: + Bodyguard's Defense and the two Activate Defenses texts; #3224: + the Ninth Army Bodyguard's Defense
    for (const e of entries) expect(parseSelfAbility(itemFor(e))?.allySingleEntryKey, e.key).toBe(e.key);
  });
  it("names the ally for every entry, and the duration for an effect entry", () => {
    for (const e of entries) {
      const text = describe1(e, e.choices ? { choice: e.choices[0] } : {});
      expect(text, e.key).toContain("Goblin Warrior");
      if (e.effectUuid) expect(text, e.key).toContain("lasts 1 round");
    }
  });
  it("a Command states its choice for each option", () => {
    for (const e of entries.filter((x) => x.choices)) {
      for (const c of e.choices) expect(describe1(e, { choice: c }), `${e.key} ${c.key}`).toContain(`orders Goblin Warrior: ${c.label}`);
    }
  });
  it("a heal states its formula and the window; a heal with an effect states both", () => {
    const medic = entries.find((e) => e.name === "Medic!");
    expect(describe1(medic)).toBe("heals Goblin Warrior for 5d8+20 HP; Goblin Warrior cannot benefit again for 1 day");
    const damned = entries.find((e) => e.name === "Damned Restoration");
    expect(describe1(damned)).toBe("heals Goblin Warrior for 2d6 HP and buffs them: a bonus; lasts 1 round");
  });
  it("temp HP states its amount and, where the text gives one, the window", () => {
    expect(describe1(entries.find((e) => e.name === "Sting of the Lash"))).toBe("gives Goblin Warrior 5 temporary HP; lasts 1 round; Goblin Warrior cannot benefit again for 1 day");
    expect(describe1(entries.find((e) => e.key.includes("inspiring-display-cavern")))).toBe("gives Goblin Warrior 4 temporary HP; lasts 1 round");
  });
  it("a buff with a window states it (Words of Encouragement)", () => {
    expect(describe1(entries.find((e) => e.name === "Words of Encouragement"))).toBe("buffs Goblin Warrior: a bonus; lasts 1 round; Goblin Warrior cannot benefit again for 10 min");
  });
  it("a plain buff reads like the #981 wording", () => {
    expect(describe1(entries.find((e) => e.key === "ally-single|word-of-heroism-ancient"))).toBe("buffs Goblin Warrior: a bonus; lasts 1 round");
  });
});
