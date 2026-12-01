import { describe, it, expect } from "vitest";
import {
  matchesFerocity,
  parseFerocityRider,
  ferocityOffered,
  dyingStrikeLimb,
  dyingStrikeIsRandom,
  parseDelayedBlast,
  squareDistance,
  inEmanation,
  isAdjacent,
  isCancelCheck,
} from "../scripts/npc-reactions-death.mjs";

const item = (name, html) => ({ name, system: { description: { value: html } } });
const GLOSSARY = "@Localize[PF2E.NPC.Abilities.Glossary.Ferocity]";

describe("Ferocity (#959)", () => {
  it("matches base and variant names", () => {
    expect(matchesFerocity(item("Ferocity", `<p>${GLOSSARY}</p>`))).toBe(true);
    expect(matchesFerocity(item("Mortic Ferocity", ""))).toBe(true);
    expect(matchesFerocity(item("Rage", ""))).toBe(false);
  });
  it("base Ferocity (bare glossary token) has no rider", () => {
    expect(parseFerocityRider(item("Ferocity", `<p>${GLOSSARY}</p>`))).toBeNull();
    expect(ferocityOffered(item("Ferocity", `<p>${GLOSSARY}</p>`))).toBe(true);
  });
  it("parses Mortic Ferocity's Concealed rider", () => {
    const html = `<p>The lifeleecher is surrounded by flickering fragments, becoming @UUID[Compendium.pf2e.conditionitems.Item.Concealed] until the end of their next turn.</p><hr /><p>${GLOSSARY}</p>`;
    expect(parseFerocityRider(item("Mortic Ferocity", html))).toEqual({ slug: "concealed", duration: "untilNextTurn" });
  });
  it("a variant with an unparseable rider is not offered", () => {
    const html = `<p>It also curses the nearest enemy.</p><hr /><p>${GLOSSARY}</p>`;
    expect(parseFerocityRider(item("Weird Ferocity", html))).toBeUndefined();
    expect(ferocityOffered(item("Weird Ferocity", html))).toBe(false);
  });
});

describe("dying strikes (#959)", () => {
  it("maps names to limbs", () => {
    expect(dyingStrikeLimb("Final Spite")).toBeNull();
    expect(dyingStrikeLimb("Death Frenzy")).toBe("claw");
    expect(dyingStrikeLimb("Death Slam")).toBe("tail");
    expect(dyingStrikeLimb("Rage")).toBeUndefined();
    expect(dyingStrikeIsRandom("Death Slam")).toBe(true);
    expect(dyingStrikeIsRandom("Final Spite")).toBe(false);
  });
});

describe("parseDelayedBlast (#959)", () => {
  const html =
    "<p>A clockwork dragon must use this reaction unless specifically programmed otherwise by its creator.</p>\n<p><strong>Trigger</strong> The clockwork dragon is reduced to 0 Hit Points.</p>\n<hr />\n<p><strong>Effect</strong> It explodes, dealing @Damage[12d10[piercing]|options:area-damage] damage in a @Template[emanation|distance:40] (@Check[reflex|dc:37|basic|options:area-effect] save).</p>\n<p>An adjacent creature can cancel it by succeeding at a @Check[thievery|dc:37|traits:action:disable-a-device] check.</p>";
  it("parses the real Clockwork Dragon text", () => {
    expect(parseDelayedBlast(item("Self-Destruct", html))).toEqual({
      damageFormula: "12d10",
      damageType: "piercing",
      distanceFeet: 40,
      save: "reflex",
      dc: 37,
      cancel: { statistic: "thievery", dc: 37 },
    });
  });
  it("returns null when an enricher is missing", () => {
    expect(parseDelayedBlast(item("Self-Destruct", "<p>It explodes eventually.</p>"))).toBeNull();
  });
});

describe("emanation geometry (#959)", () => {
  const a = { x: 0, y: 0, w: 1, h: 1 };
  it("adjacent squares are distance 1, diagonals included", () => {
    expect(squareDistance(a, { x: 1, y: 0, w: 1, h: 1 })).toBe(1);
    expect(squareDistance(a, { x: 1, y: 1, w: 1, h: 1 })).toBe(1);
    expect(isAdjacent(a, { x: 2, y: 0, w: 1, h: 1 })).toBe(false);
  });
  it("uses 5-10-5 diagonal counting", () => {
    expect(squareDistance(a, { x: 4, y: 4, w: 1, h: 1 })).toBe(4 + 2);
  });
  it("a 40-foot emanation reaches 8 squares, not 9", () => {
    expect(inEmanation(a, { x: 8, y: 0, w: 1, h: 1 }, 40)).toBe(true);
    expect(inEmanation(a, { x: 9, y: 0, w: 1, h: 1 }, 40)).toBe(false);
  });
  it("a large source measures from its edge", () => {
    expect(inEmanation({ x: 0, y: 0, w: 3, h: 3 }, { x: 10, y: 0, w: 1, h: 1 }, 40)).toBe(true);
  });
});

describe("isCancelCheck (#959)", () => {
  const msg = (total, options = ["action:disable-a-device"]) => ({
    flags: { pf2e: { context: { options } } },
    rolls: [{ total }],
  });
  it("needs a Disable a Device check meeting the DC", () => {
    expect(isCancelCheck(msg(37), 37)).toBe(true);
    expect(isCancelCheck(msg(36), 37)).toBe(false);
    expect(isCancelCheck(msg(40, ["action:hide"]), 37)).toBe(false);
  });
});
