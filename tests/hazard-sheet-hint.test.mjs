import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { hazardSheetHintHtml, renderHazardSheetHint, SHEET_HINT_ATTR } from "../scripts/hazard-sheet-hint.mjs";
import { HAZARD_FLAGS, channelsState } from "../scripts/hazard-flag-hints.mjs";
import { roomStepsProblems } from "../scripts/hazard-routine-room.mjs";

// #3759: a GM opening a hazard's sheet sees a collapsed, read-only block of the module flags that apply to it. Actors are the LIVE shape: an unlinked token's
// synthetic actor (it has `actor.token` and the BASE actor's id) and a world actor (no token), the module flags behind getFlag; a plain-flags variant too.
// The sheet root is what AppV1 hands the render hook: a jQuery-like array whose [0] is the element; the fake element offers only what the leaf uses.
const MOD = "pf2e-dungeon-crawl";
const LAVA = "Lava Flume Tube";
const PIT = "Drowning Pit";
const P = (x, y) => ({ x, y });
const entry = (k) => HAZARD_FLAGS.find((e) => e.key === k);
const flagged = (name, flags, extra = {}) => ({ id: "base-1", name, type: "hazard", getFlag: (_m, k) => flags[k], ...extra });
const tokenActor = (name, flags = {}) => flagged(name, flags, { token: { id: "tok-77" } });
const worldActor = (name, flags = {}) => flagged(name, flags, { token: null });

function sheetRoot({ withRoutine = true, withContent = true } = {}) {
  const log = [];
  const marked = () => log.some((l) => l.html.includes(SHEET_HINT_ATTR));
  const routineSection = { insertAdjacentHTML: (pos, html) => log.push({ at: "routine", pos, html }) };
  const editor = { closest: (s) => (s === ".section-container" ? routineSection : null) };
  const content = { insertAdjacentHTML: (pos, html) => log.push({ at: "content", pos, html }) };
  const el = {
    querySelector: (s) => {
      if (s === `[${SHEET_HINT_ATTR}]`) return marked() ? {} : null;
      if (s.includes("system.details.routine")) return withRoutine ? editor : null;
      if (s === "section.content") return withContent ? content : null;
      return null;
    },
  };
  return { html: [el], log };
}
const ROW = { name: LAVA };
const deps = (over = {}) => ({ routineFor: () => ROW, isGM: () => true, ...over });

describe("hazardSheetHintHtml", () => {
  it("lists only the flags that apply: a Lava Flume Tube has channels and disabledParts; a Drowning Pit only disabledParts; a Flood only floodKind", () => {
    const keysIn = (html) => HAZARD_FLAGS.filter((e) => html.includes(`<code>${e.key}</code>`)).map((e) => e.key);
    expect(keysIn(hazardSheetHintHtml(tokenActor(LAVA)))).toEqual(["channels", "disabledParts"]);
    expect(keysIn(hazardSheetHintHtml(worldActor(PIT)))).toEqual(["disabledParts"]);
    expect(keysIn(hazardSheetHintHtml(worldActor("Perilous Flash Flood")))).toEqual(["floodKind"]);
  });
  it("a hazard the registry does not list gets no block", () => {
    expect(hazardSheetHintHtml(worldActor("Spear Launcher"))).toBe("");
  });
  it("is a collapsed <details> with the marker, titled Dungeon Crawl GM flags, and read-only (no inputs, buttons, or scripts)", () => {
    const html = hazardSheetHintHtml(tokenActor(LAVA));
    expect(html).toMatch(/^<details data-pf2edc-hazard-flags>\s*<summary>Dungeon Crawl GM flags<\/summary>/);
    expect(html).not.toContain(" open");
    expect(html).not.toMatch(/<(input|button|select|textarea|script)/);
  });
  it("carries the registry's own words: shape, effect and example (read from the frozen registry entries, so an edit there is the block's edit)", () => {
    const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const html = decode(hazardSheetHintHtml(tokenActor(LAVA)));
    for (const k of ["channels", "disabledParts"]) for (const f of ["shape", "effect", "example"]) expect(html, `${k}.${f}`).toContain(entry(k)[f]);
  });
  it("shows the current state: channels '2 of 4 valid' as roomStepsProblems reads it, disabledParts its number", () => {
    const a = tokenActor(LAVA, { channels: [P(1, 1), P(2, 2), { x: "bad" }, { y: 4 }], disabledParts: 2 });
    const html = hazardSheetHintHtml(a);
    expect(channelsState(a).valid).toBe(2);
    expect(roomStepsProblems({ needsChannels: true, steps: [] }, a)).toEqual(["channels"]);
    expect(html).toContain("2 of 4 valid");
    expect(html).toContain("currently 2");
    expect(hazardSheetHintHtml(tokenActor(LAVA))).toContain("0 of 4 valid");
  });
  it("the console line uses the TOKEN id for an unlinked token's actor and the world actor's id otherwise", () => {
    const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"');
    expect(decode(hazardSheetHintHtml(tokenActor(LAVA)))).toContain(`canvas.scene.tokens.get("tok-77").actor.setFlag("${MOD}", "channels", `);
    const world = decode(hazardSheetHintHtml(worldActor(PIT)));
    expect(world).toContain(`game.actors.get("base-1").setFlag("${MOD}", "disabledParts", 1)`);
    expect(world).not.toContain("canvas.scene.tokens");
  });
  it("never offers unsetFlag: a clear is the empty form through setFlag ([] for channels, 0 for disabledParts)", () => {
    const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"');
    const html = decode(hazardSheetHintHtml(tokenActor(LAVA)));
    expect(html).not.toContain("unsetFlag");
    expect(html).toContain(`"channels", [])`);
    expect(html).toContain(`"disabledParts", 0)`);
  });
  it("reads the plain-flags actor the same way, and escapes a hostile name", () => {
    const plain = { id: "p", name: LAVA, type: "hazard", token: null, flags: { [MOD]: { channels: [P(1, 1), P(2, 2), P(3, 3), P(4, 4)] } } };
    expect(hazardSheetHintHtml(plain)).toContain("4 of 4 valid");
    expect(hazardSheetHintHtml({ ...worldActor(LAVA), name: LAVA, id: '"><script>' })).not.toContain("<script>");
  });
  it("a throwing actor read returns no block and does not throw", () => {
    const bad = { name: LAVA, id: "b", getFlag() { throw new Error("x"); }, get token() { throw new Error("y"); } };
    expect(() => hazardSheetHintHtml(bad)).not.toThrow();
  });
});

describe("renderHazardSheetHint", () => {
  it("a GM sees the block, inserted after the routine section", () => {
    const { html, log } = sheetRoot();
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, html, deps())).toBe(true);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ at: "routine", pos: "afterend" });
    expect(log[0].html).toContain(SHEET_HINT_ATTR);
  });
  it("falls back to the end of section.content when the routine editor is not found, and does nothing with neither", () => {
    const a = sheetRoot({ withRoutine: false });
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, a.html, deps())).toBe(true);
    expect(a.log[0]).toMatchObject({ at: "content", pos: "beforeend" });
    const b = sheetRoot({ withRoutine: false, withContent: false });
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, b.html, deps())).toBe(false);
  });
  it("a player gets nothing, and a hazard with no reviewed routine row gets nothing", () => {
    const p = sheetRoot();
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, p.html, deps({ isGM: () => false }))).toBe(false);
    expect(p.log).toHaveLength(0);
    const n = sheetRoot();
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, n.html, deps({ routineFor: () => null }))).toBe(false);
    expect(n.log).toHaveLength(0);
  });
  it("a second render leaves one block", () => {
    const { html, log } = sheetRoot();
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, html, deps())).toBe(true);
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA) }, html, deps())).toBe(false);
    expect(log).toHaveLength(1);
  });
  it("an element without the array wrapper (sheet.element) works; a missing root, actor or a throwing read never throws", () => {
    const { html, log } = sheetRoot();
    expect(renderHazardSheetHint({ actor: tokenActor(LAVA), element: html[0] }, undefined, deps())).toBe(true);
    expect(log).toHaveLength(1);
    expect(() => renderHazardSheetHint(null, null, deps())).not.toThrow();
    expect(() => renderHazardSheetHint({}, [{}], deps())).not.toThrow();
    expect(() => renderHazardSheetHint({ actor: tokenActor(LAVA) }, html, deps({ routineFor: () => { throw new Error("x"); } }))).not.toThrow();
  });
});

describe("wiring", () => {
  it("module.mjs registers the sheet hook through safeRegister at ready", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('Hooks.once("ready", () => safeRegister("renderHazardSheetHint", () => Hooks.on("renderHazardSheetPF2e", (sheet, html) => renderHazardSheetHint(sheet, html, { routineFor }))));');
  });
  it("the title key is in lang/en.json", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Hazard.SheetFlags.Title"]).toBe("Dungeon Crawl GM flags");
  });
});
