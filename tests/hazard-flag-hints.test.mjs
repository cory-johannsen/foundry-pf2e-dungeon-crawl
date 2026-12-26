import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { HAZARD_FLAGS, cardHintsHtml, flagHintHtml, consoleLineFor, channelsState, readmeTable, floodKindHint, FLOOD_KINDS, README_BEGIN, README_END } from "../scripts/hazard-flag-hints.mjs";
import { readHazardFlag } from "../scripts/hazard-room-state.mjs";
import { roomStepsProblems, channelsOf, validChannel } from "../scripts/hazard-routine-room.mjs";

// #3678: the registry of GM-set hazard flags and the hint the GM card builds from it.
// Live shape (hazard-turn.mjs, hazard-room-state.mjs readHazardFlag): the hazard's flags are module flags on the hazard TOKEN's own actor (an
// UNLINKED token: a per-token synthetic actor), read with `getFlag(scope, key)` else the plain `flags[scope][key]` object. A token flag
// (`hazardPartDisabled`, hazard-parts.mjs) is read from the TokenDocument the same way. Both shapes are covered below.
const MOD = "pf2e-dungeon-crawl";
// escapeHTML is Foundry's (named entities) live and the module's numeric-entity fallback here: decode both
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const P = (x, y) => ({ x, y });
const FOUR = [P(1, 2), P(3, 4), P(5, 6), P(7, 8)];
const live = (name, flags = {}) => ({ id: "a-1", name, type: "hazard", getFlag: vi.fn((s, k) => (s === MOD ? flags[k] : undefined)) });
const plain = (name, flags = {}) => ({ id: "a-1", name, type: "hazard", flags: { [MOD]: flags } });
const LAVA = "Lava Flume Tube";
const PIT = "Drowning Pit";
const entry = (k) => HAZARD_FLAGS.find((e) => e.key === k);

describe("HAZARD_FLAGS", () => {
  it("lists exactly the four GM-set flags, each with scope, shape, example, hazards and effect, frozen", () => {
    expect(HAZARD_FLAGS.map((e) => e.key)).toEqual(["channels", "disabledParts", "floodKind", "hazardPartDisabled"]);
    expect(Object.isFrozen(HAZARD_FLAGS)).toBe(true);
    for (const e of HAZARD_FLAGS) {
      expect(["actor", "token"], e.key).toContain(e.scope);
      for (const f of ["shape", "example", "effect"]) expect(typeof e[f] === "string" && e[f].length > 0, `${e.key}.${f}`).toBe(true);
      expect(Array.isArray(e.hazards) && e.hazards.length > 0, e.key).toBe(true);
    }
    expect(entry("hazardPartDisabled").scope).toBe("token");
    expect(entry("channels").scope).toBe("actor");
    expect(entry("channels").hazards).toEqual([LAVA]);
    expect(entry("disabledParts").hazards).toEqual([LAVA, PIT]);
  });
  it("the floodKind entry carries FLOOD_KINDS as its values", () => {
    expect(entry("floodKind").values).toEqual([...FLOOD_KINDS]);
    expect(FLOOD_KINDS).toEqual(["acidicRunoff", "batteringWaves", "repulsiveRefuse", "sharpDebris", "stickyGoo"]);
  });
});

describe("consoleLineFor", () => {
  it("an actor flag is written on the hazard TOKEN's own actor, so an unlinked hazard works", () => {
    expect(consoleLineFor(entry("channels"), "tok-9")).toBe(`canvas.scene.tokens.get("tok-9").actor.setFlag("${MOD}", "channels", [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }])`);
    expect(consoleLineFor(entry("disabledParts"), "tok-9")).toBe(`canvas.scene.tokens.get("tok-9").actor.setFlag("${MOD}", "disabledParts", 1)`);
    expect(consoleLineFor(entry("floodKind"), "tok-9")).toContain(`.actor.setFlag("${MOD}", "floodKind", "`);
  });
  it("a token flag uses the token's own setFlag, never the actor's", () => {
    expect(consoleLineFor(entry("hazardPartDisabled"), "tok-9")).toBe(`canvas.scene.tokens.get("tok-9").setFlag("${MOD}", "hazardPartDisabled", true)`);
  });
  it("what the actor line writes is what the readers read back (getFlag and plain flags shapes)", () => {
    // the line writes flags[MOD].channels = the array literal; both live shapes of that actor must read it back through readHazardFlag/channelsOf
    const written = FOUR;
    for (const a of [live(LAVA, { channels: written }), plain(LAVA, { channels: written })]) {
      expect(readHazardFlag(a, "channels")).toEqual(written);
      expect(channelsOf(a).every(validChannel) && channelsOf(a).length).toBe(4);
      expect(channelsState(a)).toMatchObject({ valid: 4, total: 4 });
    }
    // and the literal the line pastes parses to four valid points
    const lit = consoleLineFor(entry("channels"), "t").match(/"channels", (\[.*\])\)$/)[1];
    const parsed = new Function(`return ${lit}`)();
    expect(parsed.length).toBe(4);
    expect(parsed.every(validChannel)).toBe(true);
  });
});

describe("channelsState", () => {
  it("0 of 4 with no channels, for both actor shapes", () => {
    for (const a of [live(LAVA), plain(LAVA)]) expect(channelsState(a)).toMatchObject({ valid: 0, total: 4, readable: true });
  });
  it("2 of 4 with two valid points and one malformed", () => {
    const flags = { channels: [P(1, 1), { x: "a", y: 2 }, P(3, 3)] };
    for (const a of [live(LAVA, flags), plain(LAVA, flags)]) expect(channelsState(a)).toMatchObject({ valid: 2, total: 4 });
  });
  it("a disabled point still counts as a valid point", () => {
    expect(channelsState(live(LAVA, { channels: [{ ...P(1, 1), disabled: true }, P(2, 2)] })).valid).toBe(2);
  });
  it("an unreadable flag (getFlag throws) never throws: readable false", () => {
    const a = { getFlag: () => { throw new Error("boom"); } };
    expect(channelsState(a)).toMatchObject({ valid: 0, total: 4, readable: false });
  });
});

describe("flagHintHtml", () => {
  const ctx = (actor, extra = {}) => ({ tokenId: "tok-1", actor, hazardName: LAVA, ...extra });
  it("channels with none: names the flag, its shape, '0 of 4' and the paste-able line with the token id", () => {
    const html = flagHintHtml("channels", ctx(live(LAVA)));
    const text = decode(html);
    expect(text).toContain("channels");
    expect(text).toContain("four points { x, y } in scene pixels; a point may carry disabled: true");
    expect(text).toContain("0 of 4");
    expect(text).toContain(consoleLineFor(entry("channels"), "tok-1"));
  });
  it("channels with two valid and one malformed point: '2 of 4'", () => {
    const text = decode(flagHintHtml("channels", ctx(plain(LAVA, { channels: [P(1, 1), { x: 1 }, P(2, 2)] }))));
    expect(text).toContain("2 of 4");
    expect(text).not.toContain("0 of 4");
  });
  it("disabledParts shows its number, or 'not set (0)'", () => {
    expect(decode(flagHintHtml("disabledParts", ctx(live(PIT, { disabledParts: 2 }), { hazardName: PIT })))).toContain("currently 2");
    expect(decode(flagHintHtml("disabledParts", ctx(plain(PIT, { disabledParts: 3 }), { hazardName: PIT })))).toContain("currently 3");
    expect(decode(flagHintHtml("disabledParts", ctx(live(PIT), { hazardName: PIT })))).toContain("not set (0)");
  });
  it("a token flag gets the token form of the line", () => {
    const text = decode(flagHintHtml("hazardPartDisabled", { tokenId: "tok-1", actor: live("Malevolent Mannequins"), hazardName: "Malevolent Mannequins" }));
    expect(text).toContain(`canvas.scene.tokens.get("tok-1").setFlag("${MOD}", "hazardPartDisabled", true)`);
    expect(text).not.toContain(".actor.setFlag");
  });
  it("HTML in the hazard name and in the token id is escaped, in the text and in the line", () => {
    const html = flagHintHtml("channels", { tokenId: `x"><img src=x onerror=1>`, actor: live(LAVA), hazardName: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(decode(html)).toContain("<script>alert(1)</script>"); // present as text, never as markup
  });
  it("a malformed flag value is never injected as markup", () => {
    const html = flagHintHtml("disabledParts", ctx(live(PIT, { disabledParts: "<b>x</b>" }), { hazardName: PIT }));
    expect(html).not.toContain("<b>x</b>");
    expect(decode(html)).toContain("not readable");
  });
  it("an unreadable flag says 'not readable' and does not throw", () => {
    const a = { getFlag: () => { throw new Error("boom"); } };
    for (const k of ["channels", "disabledParts"]) {
      let html;
      expect(() => { html = flagHintHtml(k, ctx(a)); }).not.toThrow();
      expect(decode(html)).toContain("not readable");
    }
  });
  it("an unknown key is an empty string", () => {
    expect(flagHintHtml("nope", ctx(live(LAVA)))).toBe("");
  });
});

describe("the leaf's channel readers are copies of hazard-routine-room.mjs's (parity; importing them would close a cycle)", () => {
  it("channelsState counts exactly what roomStepsProblems calls valid, over odd values and both actor shapes", () => {
    const row = { needsChannels: true, steps: [] };
    const vals = [undefined, null, "x", 4, {}, [], [P(1, 1)], FOUR, [...FOUR, P(9, 9)], [P(1, 1), null, "a", { x: NaN, y: 1 }, { x: 1, y: Infinity }, [1, 2]], FOUR.map((c, i) => (i ? c : { ...c, disabled: true }))];
    for (const v of vals) for (const a of [live(LAVA, { channels: v }), plain(LAVA, { channels: v })]) {
      expect(channelsState(a), JSON.stringify(v)).toMatchObject({ readable: true, valid: channelsOf(a).filter(validChannel).length });
      const wired = roomStepsProblems(row, a, {}).length === 0;
      expect(wired, JSON.stringify(v)).toBe(channelsState(a).valid >= 4 && channelsOf(a).every(validChannel));
    }
  });
  it("the leaf imports nothing from hazard-routine-room.mjs", () => {
    expect(readFileSync(new URL("../scripts/hazard-flag-hints.mjs", import.meta.url), "utf8")).not.toMatch(/^import .*hazard-routine-room/m);
  });
});

describe("cardHintsHtml: which hint goes on which card", () => {
  const ROOM_ROW = { needsChannels: true, room: { kind: "lava" }, steps: [{ action: "raise" }] };
  const o = { tokenId: "t" };
  it("no reviewed row: nothing", () => expect(cardHintsHtml(null, ["channels"], live(LAVA), o)).toBe(""));
  it("disabledParts needs BOTH a room row and a registry hazard: a roomless row of Lava Flume Tube, or a room row of an unlisted hazard, gets none", () => {
    expect(decode(cardHintsHtml({ ...ROOM_ROW, room: undefined, needsChannels: false }, [], live(LAVA), o))).not.toContain("disabledParts");
    expect(decode(cardHintsHtml({ ...ROOM_ROW, needsChannels: false }, [], live("Some Other Pit"), o))).not.toContain("disabledParts");
    expect(decode(cardHintsHtml({ ...ROOM_ROW, needsChannels: false }, [], live(PIT, { disabledParts: 4 }), o))).toContain("currently 4");
  });
  it("channels only when the row's channels are the problem", () => {
    expect(decode(cardHintsHtml(ROOM_ROW, [], live(LAVA, { channels: FOUR }), o))).not.toContain("<code>channels</code>");
    expect(decode(cardHintsHtml(ROOM_ROW, ["channels"], live(LAVA), o))).toContain("<code>channels</code>");
  });
  it("never throws on a throwing actor", () => {
    expect(() => cardHintsHtml(ROOM_ROW, ["channels"], { getFlag: () => { throw new Error("x"); } }, o)).not.toThrow();
  });
});

describe("floodKindHint (the Flash Flood hint, same words as before #3678)", () => {
  it("is the exact sentence floodCardHtml has always posted, built from the registry", () => {
    expect(floodKindHint()).toBe(`<p><em>Set this flood's kind with the actor flag ${MOD}.floodKind (acidicRunoff, batteringWaves, repulsiveRefuse, sharpDebris, stickyGoo) so the card can name it and offer its effects.</em></p>`);
  });
});

describe("README table 'Hazard GM flags' (drift test)", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  it("readmeTable() lists every registry entry", () => {
    const t = readmeTable();
    for (const e of HAZARD_FLAGS) expect(t).toContain(`\`${e.key}\``);
  });
  it("the README holds exactly readmeTable() between the markers", () => {
    expect(README_BEGIN).toBe("<!-- hazard-gm-flags -->");
    const a = readme.indexOf(README_BEGIN), b = readme.indexOf(README_END);
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(readme.slice(a + README_BEGIN.length, b).trim()).toBe(readmeTable().trim());
  });
});

// Only a live check can confirm these (#3678 Task 1 / plan Step 6): the code reads above prove the readers see what the line writes on an actor
// of the live SHAPE, not that Foundry persists an unlinked token's `actor.setFlag` or copies it into the combat's synthetic actor.
describe("UNVERIFIED LIVE: an unlinked hazard token's flags", () => {
  it.todo("canvas.scene.tokens.get(id).actor.setFlag(MOD, 'channels', [...]) persists on an unlinked Lava Flume Tube token and getFlag/flags read it back");
  it.todo("the actor flag survives into combatant.actor (the combat's synthetic-actor copy) so hazardTurn's readHazardFlag sees it on the next turn");
  it.todo("canvas.scene.tokens.get(id).setFlag(MOD, 'hazardPartDisabled', true) is read by isPartLive on the part token");
});
