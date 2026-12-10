import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import {
  failureDegreeText, heightenedBlocks, spellReviewHash, spellRankFor, resolveSpellOutcome,
  loadSpellEquivalents, spellSlugOf,
} from "../scripts/npc-spell-outcome.mjs";

// #1105: the resolver, against the REAL Charm and Sleep text from pf2e 8.7.2
// (tests/fixtures/spells-charm-sleep-8.7.2.json, read from the spells-srd pack).
const { spells } = JSON.parse(readFileSync(new URL("./fixtures/spells-charm-sleep-8.7.2.json", import.meta.url), "utf8"));
const equivalentsRaw = () => JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8"));
const equivalents = () => loadSpellEquivalents(equivalentsRaw());
const docs = { charm: spells.charm, sleep: spells.sleep };
const getDocument = vi.fn(async (_uuid, slug) => docs[slug] ?? null);
const resolve = (slug, over = {}) =>
  resolveSpellOutcome({ spellUuid: `Compendium.pf2e.spells-srd.Item.${slug}`, slug, getDocument, equivalents: equivalents(), parse: (t) => parseDegreeBlock(t, { effects: true }), ...over });

describe("failureDegreeText (real 8.7.2 text)", () => {
  it("Charm's failure paragraph, rendered to plain text", () => {
    expect(failureDegreeText(spells.charm)).toBe(
      "The target's attitude becomes Friendly toward you. If it was Friendly, it becomes Helpful. It can't use hostile actions against you.",
    );
  });
  it("Sleep's failure paragraph (not the critical failure one)", () => {
    expect(failureDegreeText(spells.sleep)).toBe("The creature falls unconscious. If it's still unconscious after 1 minute, it wakes up automatically.");
  });
  it("is empty for a spell without a Failure paragraph", () => {
    expect(failureDegreeText({ system: { description: { value: "<p>No degrees.</p>" } } })).toBe("");
  });
});

describe("heightenedBlocks", () => {
  it("lists each fixed Heightened block with its rank", () => {
    expect(heightenedBlocks(spells.charm).map((b) => b.rank)).toEqual([4, 8]);
    expect(heightenedBlocks(spells.sleep)).toHaveLength(1);
    expect(heightenedBlocks(spells.sleep)[0].rank).toBe(4);
    expect(heightenedBlocks(spells.sleep)[0].text).toMatch(/1 round on a failure/);
  });
});

describe("spellSlugOf", () => {
  it("slugifies a spell name", () => {
    expect(spellSlugOf("Charm")).toBe("charm");
    expect(spellSlugOf("Mage Armor")).toBe("mage-armor");
  });
});

describe("resolveSpellOutcome (#1105)", () => {
  it("the closed grammar cannot consume the real Charm text, so the reviewed equivalent is chosen", async () => {
    expect(parseDegreeBlock(failureDegreeText(spells.charm), { effects: true })).toBeNull();
    const r = await resolve("charm");
    expect(r.via).toBe("reviewed");
    expect(r.block.durationSeconds).toBe(3600);
    expect(r.block.conditions).toEqual([]);
    expect(r.block.effects).toEqual([expect.objectContaining({ kind: "hostileActionBlock", durationSeconds: 3600 })]);
    expect(r.block.effects[0].endsOn).toBe("hostileActionBySource");
    expect(r.spell).toMatchObject({ slug: "charm", name: "Charm", level: 1 });
  });

  it("Sleep resolves to a reviewed timed Unconscious that wakes on damage (1 minute, per the real failure text)", async () => {
    expect(parseDegreeBlock(failureDegreeText(spells.sleep), { effects: true })).toBeNull();
    const r = await resolve("sleep");
    expect(r.via).toBe("reviewed");
    expect(r.block.durationSeconds).toBe(60);
    expect(r.block.conditions).toEqual([{ slug: "unconscious" }]);
    expect(r.block.wakesOnDamage).toBe(true);
  });

  it("uses the grammar's block when it consumes the whole failure text", async () => {
    const block = { none: false, conditions: [{ slug: "frightened", value: 1, durationSeconds: 60 }], penalties: [], immuneSeconds: null };
    const parse = vi.fn(() => block);
    const r = await resolve("charm", { parse });
    expect(parse).toHaveBeenCalledWith(failureDegreeText(spells.charm));
    expect(r.via).toBe("spell");
    expect(r.block.conditions).toEqual([{ slug: "frightened", value: 1, durationSeconds: 60 }]);
  });

  it("a grammar block with penalties or no effect is unusable and falls to the equivalent", async () => {
    const withPenalty = { none: false, conditions: [], penalties: [{ selector: "perception", value: -1 }], immuneSeconds: null };
    expect((await resolve("charm", { parse: () => withPenalty })).via).toBe("reviewed");
    expect((await resolve("charm", { parse: () => ({ none: true, conditions: [], penalties: [] }) })).via).toBe("reviewed");
  });

  it("a spell with neither a grammar match nor an equivalent is none, with a reason", async () => {
    const r = await resolve("fear", { getDocument: async () => ({ name: "Fear", system: { slug: "fear", level: { value: 1 }, description: { value: "<p><strong>Failure</strong> The creature is stuffed with straw.</p>" } } }) });
    expect(r.via).toBe("none");
    expect(r.reason).toMatch(/no reviewed equivalent/);
  });

  it("a stale equivalent (the spell's text changed) is disabled", async () => {
    const changed = structuredClone(spells.sleep);
    changed.system.description.value = changed.system.description.value.replace("1 minute", "10 minutes");
    const r = await resolve("sleep", { getDocument: async () => changed });
    expect(r.via).toBe("none");
    expect(r.reason).toMatch(/changed since it was reviewed/);
  });

  it("a spell missing from the pack is none (never the equivalent alone)", async () => {
    const r = await resolve("charm", { getDocument: async () => null });
    expect(r.via).toBe("none");
    expect(r.reason).toMatch(/not found/);
  });

  it("a throwing pack read is none, never a rejection", async () => {
    const r = await resolve("charm", { getDocument: async () => { throw new Error("pack gone"); } });
    expect(r.via).toBe("none");
    expect(r.reason).toMatch(/pack gone/);
  });

  it("a spell with no Failure paragraph is none", async () => {
    const r = await resolve("charm", { getDocument: async () => ({ name: "Charm", system: { slug: "charm", level: { value: 1 }, description: { value: "<p>Nothing.</p>" } } }) });
    expect(r.via).toBe("none");
    expect(r.reason).toMatch(/no failure-degree/);
  });

  it("rank 4 Sleep scales: a failure lasts 1 round (the spell's 4th-rank heightening)", async () => {
    const r = await resolve("sleep", { rank: 4 });
    expect(r.block.durationSeconds).toBe(6);
    // The parts of the 4th-rank text the module does not model are told to the GM.
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toMatch(/prone/i);
  });

  it("rank 1 applies no heightening at all", async () => {
    expect((await resolve("sleep", { rank: 1 })).block.durationSeconds).toBe(60);
    expect((await resolve("charm", { rank: 1 })).notes).toEqual([]);
  });

  it("heightened text the table does not model falls back to the base effect with a GM note (Charm 4th)", async () => {
    const r = await resolve("charm", { rank: 4 });
    expect(r.via).toBe("reviewed");
    expect(r.block.durationSeconds).toBe(3600);
    expect(r.notes.join(" ")).toMatch(/heightened/i);
  });
});

describe("heightening the table understands, synthetic (no gmNote)", () => {
  it("applies the highest applicable understood duration and no note", async () => {
    const eq = equivalents();
    const sleep = eq.find((e) => e.slug === "sleep");
    sleep.heightened = [{ fromRank: 3, understood: true, durationSeconds: 30 }, { fromRank: 5, understood: true, durationSeconds: 12 }];
    expect((await resolve("sleep", { equivalents: eq, rank: 4 })).block.durationSeconds).toBe(30);
    const r = await resolve("sleep", { equivalents: eq, rank: 6 });
    expect(r.block.durationSeconds).toBe(12);
    expect(r.notes).toEqual([]);
  });
});

describe("spellRankFor", () => {
  const spell = { level: 1 };
  it("uses the entry's reviewed rank when given", () => {
    expect(spellRankFor({ entryRank: 3, creatureLevel: 20, spell })).toBe(3);
  });
  it("otherwise ceil(creature level / 2), at least the spell's own rank, at most 10", () => {
    expect(spellRankFor({ creatureLevel: 5, spell })).toBe(3);
    expect(spellRankFor({ creatureLevel: 1, spell: { level: 4 } })).toBe(4);
    expect(spellRankFor({ creatureLevel: 25, spell })).toBe(10);
  });
  it("accepts a spell document (system.level.value)", () => {
    expect(spellRankFor({ creatureLevel: 1, spell: spells.sleep })).toBe(1);
  });
});
