import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateAllySingleTable, allySingleEntryFor, LEFT_OUT } from "../scripts/npc-ally-single-table.mjs";

// #1759: the audit of every real single-ally text (accepted or left out, with the missing part). Regenerate the
// fixture with UPDATE_NPC_ALLY_SINGLE_AUDIT=1 after reviewing a new variant into the table or into LEFT_OUT.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
const FIXTURE = new URL("./fixtures/npc-ally-single-audit.json", import.meta.url);

/** One audit row per real text: accepted (its entry key) or left out (its reason), or unreviewed. */
export function auditRows(all = [...slice.entries, ...slice.leftOut], table = entries) {
  return all.map((f) => {
    const entry = allySingleEntryFor(f.item, table);
    const left = LEFT_OUT.find((l) => l.name === f.name);
    if (entry) return { name: f.name, descriptionHash: f.descriptionHash, actors: f.actors, status: "accepted", key: entry.key };
    if (left) return { name: f.name, descriptionHash: f.descriptionHash, actors: f.actors, status: "left out", missing: left.reason };
    return { name: f.name, descriptionHash: f.descriptionHash, actors: f.actors, status: "unreviewed" };
  });
}

describe("the single-ally audit", () => {
  it("covers every real text with no unreviewed variant", () => {
    const rows = auditRows();
    expect(rows.filter((r) => r.status === "unreviewed")).toEqual([]);
    expect(rows.filter((r) => r.status === "accepted")).toHaveLength(22); // #1949: + Artificer's Command; #3042: + Bodyguard's Defense and the two Activate Defenses texts; #3224: + the Ninth Army Bodyguard's Defense
    expect(rows.filter((r) => r.status === "left out")).toHaveLength(27); // #3042: Mend Soul is modeled (the grab-save table); + the never-offered texts; #3224: the Ninth Army Bodyguard's Defense is an entry now
  });
  it("lists Serve Tea and Profane Gift with the part the table cannot express", () => {
    const rows = auditRows();
    const tea = rows.find((r) => r.name === "Serve Tea");
    expect(tea).toMatchObject({ status: "left out" });
    expect(tea.missing).toMatch(/Interact/);
    const gifts = rows.filter((r) => r.name === "Profane Gift");
    expect(gifts).toHaveLength(3);
    for (const g of gifts) expect(g).toMatchObject({ status: "left out" });
    expect(gifts[0].missing).toMatch(/telepathic link/);
  });
  it("fails on a new unreviewed variant: a changed text of an accepted ability, or an unknown ability", () => {
    const f = slice.entries.find((x) => x.name === "Medic!");
    const changed = { ...f, item: { ...f.item, system: { ...f.item.system, description: { value: f.item.system.description.value.replace("adjacent", "nearby") } } } };
    expect(descriptionHash(changed.item.system.description.value)).not.toBe(f.descriptionHash);
    expect(auditRows([changed])[0].status).toBe("unreviewed");
    expect(auditRows([{ ...f, name: "Brand New Ability", item: { ...f.item, name: "Brand New Ability" } }])[0].status).toBe("unreviewed");
  });
  it("matches the committed audit fixture", () => {
    const rows = auditRows();
    if (process.env.UPDATE_NPC_ALLY_SINGLE_AUDIT === "1") writeFileSync(FIXTURE, JSON.stringify(rows, null, 1) + "\n");
    expect(rows).toEqual(JSON.parse(readFileSync(FIXTURE, "utf8")));
  });
});
