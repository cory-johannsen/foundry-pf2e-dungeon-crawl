import { describe, it, expect } from "vitest";
import { htmlToLines, findEncounterBlock, parseEncounterBlock } from "../scripts/journal-encounter-block.mjs";
import { splitForceSections, parseSectionBlock, parseTaggedCreatures } from "../scripts/journal-encounter-forces.mjs";

// #2406/#2407. The live shape: a journal page's text.content is ProseMirror HTML, one <p> per line; the block reader
// (htmlToLines + findEncounterBlock) hands the parser plain `Key: value` lines.
const SPEC_LINES = [
  "Environment: forest", "Creatures: Troll x2",
  "Force: Bandits", "Traits: humanoid", "Creatures: Bandit Captain, Ruffian x3", "Hostility: all",
  "Force: Hunters", "Creatures: Elf Scout (ally)", "Allied: yes",
];
const SPEC_HTML = `<p>The camp.</p><p>Encounter:</p>${SPEC_LINES.map((l) => `<p>${l}</p>`).join("")}<p>Some closing prose.</p>`;
const blockFromHtml = (html) => findEncounterBlock(htmlToLines(html));

describe("splitForceSections", () => {
  it("splits the spec example into the top block and two sections (plain lines)", () => {
    const { top, sections } = splitForceSections(SPEC_LINES);
    expect(top).toEqual(["Environment: forest", "Creatures: Troll x2"]);
    expect(sections.map((s) => s.name)).toEqual(["Bandits", "Hunters"]);
    expect(sections[0].lines).toEqual(["Traits: humanoid", "Creatures: Bandit Captain, Ruffian x3", "Hostility: all"]);
    expect(sections[1].lines).toEqual(["Creatures: Elf Scout (ally)", "Allied: yes"]);
  });
  it("splits the same way from ProseMirror HTML paragraphs (live shape)", () => {
    const block = blockFromHtml(SPEC_HTML);
    expect(block).toEqual(SPEC_LINES);
    expect(splitForceSections(block).sections.map((s) => s.name)).toEqual(["Bandits", "Hunters"]);
  });
  it("matches Force: in any case and keeps a bold key's text", () => {
    const block = blockFromHtml("<p>Encounter:</p><p><strong>FORCE:</strong>&nbsp;Wolves</p><p>creatures: Wolf x2</p>");
    const { top, sections } = splitForceSections(block);
    expect(top).toEqual([]);
    expect(sections).toEqual([{ name: "Wolves", lines: ["creatures: Wolf x2"] }]);
  });
  it("a flat block has no sections and its top is the block unchanged", () => {
    const flat = ["Traits: undead", "Creatures: Ghoul x2", "Foo: bar"];
    expect(splitForceSections(flat)).toEqual({ top: flat, sections: [] });
  });
  it("an empty Force: name is not a section and stays where it is", () => {
    const { top, sections } = splitForceSections(["Traits: undead", "Force:", "Creatures: Ghoul"]);
    expect(sections).toEqual([]);
    expect(top).toEqual(["Traits: undead", "Force:", "Creatures: Ghoul"]);
  });
  it("never throws on junk", () => {
    expect(splitForceSections(null)).toEqual({ top: [], sections: [] });
    expect(splitForceSections(undefined)).toEqual({ top: [], sections: [] });
  });
});

describe("the top block stays as today", () => {
  it("parseEncounterBlock's default table still reports Hostility, Allied and Force as unknown keys", () => {
    const out = parseEncounterBlock(["Hostility: all", "Allied: yes", "Force: X", "Traits: undead"]);
    expect(out.unknownKeys).toEqual(["Hostility", "Allied", "Force"]);
    expect(out.fields).toEqual({ traits: "undead" });
  });
  it("parseEncounterBlock takes an optional key table", () => {
    const out = parseEncounterBlock(["Hostility: all", "Traits: undead"], { hostility: "hostility" });
    expect(out.fields).toEqual({ hostility: "all" });
    expect(out.unknownKeys).toEqual(["Traits"]);
  });
});

describe("parseSectionBlock", () => {
  it("reads Traits, Exclude, Creatures, Hostility and Allied, keys in any case", () => {
    const out = parseSectionBlock(["TRAITS: humanoid", "exclude: undead", "Creatures: A", "creatures: B x2", "hostility: all", "Allied: yes"]);
    expect(out.fields).toEqual({ traits: "humanoid", exclude: "undead", creatures: "A, B x2", hostility: "all", allied: "yes" });
    expect(out.ignoredKeys).toEqual([]);
    expect(out.unknownKeys).toEqual([]);
  });
  it("lists the encounter-wide keys as ignored and does not read them", () => {
    const out = parseSectionBlock(["Environment: forest", "Boss: yes", "Difficulty: severe", "Loot: Torch", "Pay NPC gear: yes", "Creatures: A"]);
    expect(out.fields).toEqual({ creatures: "A" });
    expect(out.ignoredKeys).toEqual(["Environment", "Boss", "Difficulty", "Loot", "Pay NPC gear"]);
    expect(out.unknownKeys).toEqual([]);
  });
  it("lists an unknown key as unknown, not ignored", () => {
    const out = parseSectionBlock(["Foo: bar", "Creatures: A"]);
    expect(out.unknownKeys).toEqual(["Foo"]);
    expect(out.ignoredKeys).toEqual([]);
  });
});

describe("parseTaggedCreatures", () => {
  it("no tag: tag null", () => {
    expect(parseTaggedCreatures("Ghoul x2, Troll")).toEqual([{ name: "Ghoul", count: 2, tag: null }, { name: "Troll", count: 1, tag: null }]);
  });
  it("(ally) and (hostile), alone and after a count marker, any case", () => {
    expect(parseTaggedCreatures("Elf Scout (ally)")).toEqual([{ name: "Elf Scout", count: 1, tag: "ally" }]);
    expect(parseTaggedCreatures("Ruffian x3 (hostile)")).toEqual([{ name: "Ruffian", count: 3, tag: "hostile" }]);
    expect(parseTaggedCreatures("2x Orc (Ally)")).toEqual([{ name: "Orc", count: 2, tag: "ally" }]);
    expect(parseTaggedCreatures("Orc 2x (HOSTILE)")).toEqual([{ name: "Orc", count: 2, tag: "hostile" }]);
  });
  it("the tag is stripped before the count is read (a tag never reaches the name)", () => {
    expect(parseTaggedCreatures("Wolf x2 (ally), Bear")).toEqual([{ name: "Wolf", count: 2, tag: "ally" }, { name: "Bear", count: 1, tag: null }]);
  });
  it("another parenthesis is left in the name", () => {
    expect(parseTaggedCreatures("Wolf (young)")).toEqual([{ name: "Wolf (young)", count: 1, tag: null }]);
  });
  it("junk in, empty out", () => {
    expect(parseTaggedCreatures("")).toEqual([]);
    expect(parseTaggedCreatures(undefined)).toEqual([]);
    expect(parseTaggedCreatures(" , (ally)")).toEqual([]);
  });
});
