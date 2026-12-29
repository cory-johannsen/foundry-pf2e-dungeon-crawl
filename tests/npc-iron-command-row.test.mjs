// #4189 Task 1: the reader of an NPC Iron Command's own numbers and the hash-pinned reviewed row, over the REAL pf2e 8.7.2 items (read from the pinned data checkout at run time).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { readIronCommandNumbers } from "../scripts/npc-reactions-ally.mjs";
import { REACTION_DEFS, reactionItemsFor } from "../scripts/npc-reactions.mjs";

const PACKS = requirePf2eDataDir().packsDir;
const FILES = {
  interrogator: "pfs-season-3-bestiary/3-04/tyrannical-interrogator.json",
  bheldis: "blood-lords-bestiary/book-6-ghost-kings-rage/seldeg-bheldis.json",
  bhedlis: "claws-of-the-tyrant-bestiary/3-of-blood-and-faith/seldeg-bhedlis.json",
};
const packItem = (k) => JSON.parse(readFileSync(join(PACKS, FILES[k]), "utf8")).items.find((i) => i.name === "Iron Command");
// the live shape of an action item on an actor: type, name, system.actionType, system.description (and a Set/Array of traits on the actor, not the item)
const live = (item) => ({ id: `i-${item.name}`, name: item.name, type: "action", system: structuredClone(item.system) });
const withHtml = (html) => ({ system: { description: { value: html } } });
const htmlOf = (k) => packItem(k).system.description.value;

describe("readIronCommandNumbers over the three real texts", () => {
  it("reads the dice and the extra damage of the Interrogator and both Seldegs", () => {
    expect(readIronCommandNumbers(live(packItem("interrogator")))).toEqual({ dice: 2, extra: 1 });
    expect(readIronCommandNumbers(live(packItem("bheldis")))).toEqual({ dice: 5, extra: 3 });
    expect(readIronCommandNumbers(live(packItem("bhedlis")))).toEqual({ dice: 6, extra: 3 });
  });
  it("is null for two damage enrichers, no extra-damage sentence, two such sentences, a non-d6 dice enricher, an unreadable duration and an empty description", () => {
    const h = htmlOf("bheldis");
    expect(readIronCommandNumbers(withHtml(h + " @Damage[1d6[mental]]"))).toBeNull();
    expect(readIronCommandNumbers(withHtml(h + " @Damage[1d6[fire]]"))).toBeNull(); // a second enricher of another type still makes the text ambiguous
    expect(readIronCommandNumbers(withHtml(h.replace("deal an additional 3 damage", "deal more damage")))).toBeNull();
    expect(readIronCommandNumbers(withHtml(h + " Strikes deal an additional 2 damage."))).toBeNull();
    expect(readIronCommandNumbers(withHtml(h.replace("5d6[mental]", "5d8[mental]")))).toBeNull();
    expect(readIronCommandNumbers(withHtml(h.replace("5d6[mental]", "5d6[fire]")))).toBeNull();
    expect(readIronCommandNumbers(withHtml(h.replace("until the end of his next turn", "for a minute")))).toBeNull();
    expect(readIronCommandNumbers(withHtml(""))).toBeNull();
    expect(readIronCommandNumbers({})).toBeNull();
    expect(readIronCommandNumbers(null)).toBeNull();
  });
  it("reads the Interrogator's 'deal 1 extra damage' wording and not a bare number elsewhere", () => {
    expect(readIronCommandNumbers(withHtml(htmlOf("interrogator").replace("deal 1 extra damage", "deal 4 extra damage")))).toEqual({ dice: 2, extra: 4 });
  });
});

describe("the iron-command-npc row", () => {
  const row = () => REACTION_DEFS.find((d) => d.id === "iron-command-npc");
  it("is pinned to exactly the three real texts and opts in to the NPC path with its own geometry", () => {
    expect(row()).toMatchObject({
      label: "Iron Command", triggers: ["enemyDamagesSelf"], kind: "selfChoice", enemyChoice: "ironCommand", npcReactor: true, withinFeet: 15, ironCommandFromText: true, priority: 6,
    });
    expect(row().match.test("Iron Command")).toBe(true);
    expect([...row().descriptionHashes].sort()).toEqual(["interrogator", "bheldis", "bhedlis"].map((k) => descriptionHash(htmlOf(k))).sort());
    expect(row().descriptionHashes).toHaveLength(3);
  });
  it("the champion row is unchanged (no npcReactor, no hashes, no withinFeet)", () => {
    const c = REACTION_DEFS.find((d) => d.id === "iron-command");
    expect(c.npcReactor).toBeUndefined();
    expect(c.descriptionHashes).toBeUndefined();
    expect(c.withinFeet).toBeUndefined();
  });
  it("an NPC actor with each real text lists the row; one word changed does not", () => {
    for (const k of Object.keys(FILES)) {
      const ids = reactionItemsFor({ type: "npc", items: [live(packItem(k))] }).map((f) => f.def.id);
      expect(ids, k).toContain("iron-command-npc");
    }
    const edited = live(packItem("bheldis"));
    edited.system.description.value = edited.system.description.value.replace("impertinent", "insolent");
    expect(reactionItemsFor({ type: "npc", items: [edited] }).map((f) => f.def.id)).not.toContain("iron-command-npc");
  });
  it("a champion actor with the champion's own Iron Command (an unpinned text) lists iron-command and never the NPC row", () => {
    const champion = { name: "Iron Command", type: "action", system: { actionType: { value: "reaction" }, description: { value: "<p>A champion's own text.</p>" } } };
    const ids = reactionItemsFor({ type: "character", items: [champion] }).map((f) => f.def.id);
    expect(ids).toContain("iron-command");
    expect(ids).not.toContain("iron-command-npc");
  });
});
