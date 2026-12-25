import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, resolveAfflictionForItem, matchesSourceItem } from "../scripts/afflictions.mjs";

// #3665: the eight filth fever carriers, read from the real pf2e 8.7.2 pack items (never typed here). Each creature's own `Filth Fever` item must
// hash to a reviewed row of data/npc-afflictions.json, and the row's DC must be the item's own DC.
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const TABLE = loadAfflictionTable(JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8")), { hashOf: descriptionHash });

export const CARRIERS = [
  { name: "Enormous Rat", file: "pfs-season-4-bestiary/4-01/enormous-rat", dc: 14, strikes: ["Jaws"] },
  { name: "Giant Rat (PFS 3-98)", file: "pfs-season-3-bestiary/3-98/giant-rat-pfs-3-98", dc: 14, strikes: ["Jaws"] },
  { name: "Vulture Rat", file: "lost-omens-bestiary/travel-guide/vulture-rat", dc: 14, strikes: ["Jaws"] },
  { name: "Zombie Snake", file: "book-of-the-dead-bestiary/zombie-snake", dc: 14, strikes: ["Fangs"] },
  { name: "Carrion Golem", file: "pathfinder-bestiary-2/carrion-golem", dc: 19, strikes: ["Jaws", "Claw"] },
  { name: "Otyugh", file: "pathfinder-bestiary/otyugh", dc: 20, strikes: ["Jaws"] },
  { name: "Meat Guardian", file: "blood-lords-bestiary/book-2-graveclaw/meat-guardian", dc: 20, strikes: ["Jaws", "Claw"] },
  { name: "Injured Weak Otyugh", file: "pfs-season-1-bestiary/quests/injured-weak-otyugh", dc: 20, strikes: ["Jaws"], slug: "filth-fever-dc20-day" },
];
const readPack = (file) => JSON.parse(readFileSync(`${PACKS}/${file}.json`, "utf8"));
const filthItem = (actor) => actor.items.find((i) => i.name === "Filth Fever");

describe("every carrier's Filth Fever item resolves to a reviewed row (#3665)", () => {
  it("the table loads clean", () => expect(TABLE.disabled).toEqual([]));
  it.each(CARRIERS)("$name: the item's own hash matches a reviewed row whose DC is the item's DC", (c) => {
    const actor = readPack(c.file);
    expect(actor.name).toBe(c.name);
    const item = filthItem(actor);
    const html = item.system.description.value;
    expect(html).toContain(`dc:${c.dc}]`);
    const def = resolveAfflictionForItem("Filth Fever", html, TABLE, descriptionHash);
    expect(def?.save.dc).toBe(c.dc);
    if (c.slug) expect(def.slug).toBe(c.slug);
    // a hash match, not the name-only fallback (which is null for the shared name)
    expect(matchesSourceItem(def, html, { hashOf: descriptionHash })).toBe(true);
  });
  it.each(CARRIERS)("$name: every Strike naming filth-fever is on the pack's melee items", (c) => {
    const actor = readPack(c.file);
    const strikes = actor.items.filter((i) => i.type === "melee" && i.system.attackEffects?.value?.includes("filth-fever")).map((i) => i.name);
    expect(strikes.sort()).toEqual([...c.strikes].sort());
  });
});
