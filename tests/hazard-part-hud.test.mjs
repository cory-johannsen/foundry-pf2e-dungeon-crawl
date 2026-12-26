import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handlePartDisableHud, togglePartDisabled, partHudTitle, PART_HUD_ACTION } from "../scripts/hazard-part-hud.mjs";
import { isPartLive, liveParts, actionBudget, PART_DISABLED_FLAG } from "../scripts/hazard-parts.mjs";
import { mannequins, partToken, roomTile, MODULE } from "./helpers/hazard-parts-fixture.mjs";
import { liveHazard, FakeCollection } from "./helpers/hazard-pack.mjs";

// #3689: a GM-only token HUD button that marks a hazard part disabled (the `hazardPartDisabled` token flag); it rolls nothing and whispers the live-part count.
// Live shapes: renderTokenHUD(app, element) with `app.object.document` the token document and `element` an HTMLElement; a Foundry 14 token document has
// getFlag/setFlag/unsetFlag; the module's own flag is read back with getFlag.
const TABLE = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8")).entries;
const LANG = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const P = (c) => `<p>${c}</p>`;
const fmt = (k, d = {}) => String(LANG[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => d[n] ?? `{${n}}`);

function hud() {
  const children = [];
  const right = { append: (el) => children.push(el) };
  const root = { querySelector: (sel) => { if (sel === ".col.right") return right; const m = /data-action="([^"]+)"/.exec(sel); return m ? children.find((c) => c.dataset.action === m[1] && !c.removed) ?? null : null; } };
  return { root, children };
}
const saved = { document: globalThis.document, game: globalThis.game, ChatMessage: globalThis.ChatMessage };
let whispers;
beforeEach(() => {
  whispers = [];
  globalThis.document = { createElement: () => { const el = { dataset: {}, listeners: {}, attrs: {}, className: "", remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute(k, v) { el.attrs[k] = v; } }; return el; } };
  globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => LANG[k] ?? k, format: (k, d) => fmt(k, d) }, combat: null };
  globalThis.ChatMessage = { create: vi.fn(async (m) => { whispers.push(m.content); }), getWhisperRecipients: () => [{ id: "gm" }] };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { Object.assign(globalThis, saved); vi.restoreAllMocks(); });

/** A live-shaped token document: flags in a store, setFlag/unsetFlag/getFlag, `parent` the scene. */
function withFlags(token, scene) {
  const store = {};
  token.getFlag = (m, k) => (m === MODULE ? store[k] : undefined);
  token.setFlag = vi.fn(async (m, k, v) => { store[k] = v; });
  token.unsetFlag = vi.fn(async (m, k) => { delete store[k]; });
  token.parent = scene;
  return token;
}
const click = (btn) => btn.listeners.click({ preventDefault() {} });
const settle = () => new Promise((r) => setTimeout(r, 0));
const render = (token, deps = { table: TABLE }) => { const h = hud(); handlePartDisableHud({ object: { document: token } }, h.root, { deps }); return h; };
const setup = (opts = {}) => { const m = mannequins(opts); m.tokens.forEach((t) => withFlags(t, m.scene)); return m; };

describe("when the button shows", () => {
  it("a GM sees it on a part token of a parts hazard (data-action, title and aria-label from the language file)", () => {
    const { anchor } = setup();
    const h = render(anchor);
    expect(h.children).toHaveLength(1);
    expect(h.children[0].dataset.action).toBe(PART_HUD_ACTION);
    expect(h.children[0].attrs.title).toBe(fmt("PF2EDC.Hazard.PartHud.Disable", { name: "Malevolent Mannequin", actions: 3 }));
    expect(h.children[0].attrs["aria-label"]).toBe(h.children[0].attrs.title);
    expect(h.children[0].className).not.toMatch(/active/);
  });
  it("not for a player, a token with no parts row, a token with no actor; a hazard with a single actor but no parts row has none", () => {
    const { anchor } = setup();
    globalThis.game.user.isGM = false;
    expect(render(anchor).children).toHaveLength(0);
    globalThis.game.user.isGM = true;
    expect(render({ ...anchor, actor: null }).children).toHaveLength(0);
    const steam = withFlags({ id: "s", actor: liveHazard("steam-jet-5-6"), x: 0, y: 0 }, {});
    expect(render(steam).children).toHaveLength(0);
    const pc = withFlags({ id: "p", actor: { id: "pc", type: "character", system: { details: {} } }, x: 0, y: 0 }, {});
    expect(render(pc).children).toHaveLength(0);
  });
  it("a re-render leaves one button; its title and class follow the token's flag at render time", async () => {
    const { anchor } = setup();
    const h = hud();
    const app = { object: { document: anchor } };
    handlePartDisableHud(app, h.root, { deps: { table: TABLE } });
    handlePartDisableHud(app, h.root, { deps: { table: TABLE } });
    expect(h.children.filter((c) => !c.removed)).toHaveLength(1);
    await anchor.setFlag(MODULE, PART_DISABLED_FLAG, true);
    handlePartDisableHud(app, h.root, { deps: { table: TABLE } });
    const btn = h.children.filter((c) => !c.removed)[0];
    expect(btn.className).toMatch(/active/);
    expect(btn.attrs.title).toBe(fmt("PF2EDC.Hazard.PartHud.Disabled", { name: "Malevolent Mannequin" }));
  });
  it("a token name is escaped in the whisper", async () => {
    const m = setup();
    m.tokens[0].name = "<b>x</b>";
    await togglePartDisabled(m.tokens[0], { table: TABLE });
    expect(whispers[0]).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
  it("accepts a jQuery-style element (element[0])", () => {
    const { anchor } = setup();
    const h = hud();
    handlePartDisableHud({ object: { document: anchor } }, [h.root], { deps: { table: TABLE } });
    expect(h.children).toHaveLength(1);
  });
});

describe("the click", () => {
  it("sets the flag (the part is no longer live) and whispers the count; a second click clears it", async () => {
    const m = setup();
    const h = render(m.tokens[1]);
    click(h.children[0]);
    await settle();
    expect(m.tokens[1].setFlag).toHaveBeenCalledWith(MODULE, PART_DISABLED_FLAG, true);
    expect(isPartLive(m.tokens[1])).toBe(false);
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toBe(P(fmt("PF2EDC.Hazard.PartHud.Whisper", { token: m.tokens[1].name ?? m.tokens[1].id, live: 2, total: 3, actions: 6 })));
    const again = render(m.tokens[1]);
    click(again.children[0]);
    await settle();
    expect(m.tokens[1].unsetFlag).toHaveBeenCalledWith(MODULE, PART_DISABLED_FLAG);
    expect(isPartLive(m.tokens[1])).toBe(true);
    expect(whispers[1]).toBe(P(fmt("PF2EDC.Hazard.PartHud.WhisperEnabled", { token: m.tokens[1].name ?? m.tokens[1].id, live: 3, total: 3, actions: 9 })));
  });
  it("the counts are liveParts/actionBudget's of the bound set (a destroyed part counts lost too)", async () => {
    const m = setup({ hps: [70, 0, 70] });
    const r = await togglePartDisabled(m.tokens[0], { table: TABLE });
    expect(r).toEqual({ disabled: true, live: 1, total: 3 });
    const parts = [m.tokens[0], m.tokens[1], m.tokens[2]];
    expect(liveParts(parts)).toHaveLength(1);
    expect(actionBudget(parts)).toBe(3);
  });
  it("counts are omitted when the set does not bind (two tokens for count 3)", async () => {
    const m = setup({ n: 2 });
    const r = await togglePartDisabled(m.tokens[0], { table: TABLE });
    expect(r).toEqual({ disabled: true });
    expect(whispers[0]).toBe(P(fmt("PF2EDC.Hazard.PartHud.WhisperNoCount", { token: m.tokens[0].name ?? m.tokens[0].id })));
  });
  it("the Telekinetic Swarm Trap (lostWhen disabled) counts the part lost on the flag alone", async () => {
    const base = liveHazard("telekinetic-swarm-trap");
    expect(TABLE.find((e) => e.name === base.name)?.parts?.lostWhen).toBe("disabled");
    const t = withFlags({ id: "c1", x: 100, y: 100, width: 1, height: 1, actor: base }, {});
    expect(partHudTitle(TABLE.find((e) => e.name === base.name), false)).toMatch(/disabled/);
    await t.setFlag(MODULE, PART_DISABLED_FLAG, true);
    expect(isPartLive(t, { lostWhen: "disabled" })).toBe(false);
  });
  it("Swarm Trap counts: a destroyed (0 HP) cloud still acts, so only the flag takes a part off the count (lostWhen disabled)", async () => {
    const base = liveHazard("telekinetic-swarm-trap");
    const row = TABLE.find((e) => e.name === base.name);
    const count = row.parts.count;
    const tokens = Array.from({ length: count }, (_x, i) => withFlags(partToken(base, `c${i}`, 100 + i * 200, 100, { hp: 0 }), null));
    const scene = { id: "sc", grid: { size: 100, distance: 5 }, tiles: new FakeCollection([["r", roomTile("r1", 0, 0, 3000, 1000)]]), tokens: new FakeCollection(tokens.map((t) => [t.id, t])), walls: { contents: [] } };
    tokens.forEach((t) => { t.parent = scene; });
    const r = await togglePartDisabled(tokens[0], { table: TABLE });
    expect(r).toEqual({ disabled: true, live: count - 1, total: count });
  });
  it("rolls nothing and a throwing flag write whispers 'could not mark' and never throws", async () => {
    const m = setup();
    m.tokens[0].setFlag = vi.fn(async () => { throw new Error("denied"); });
    const rollSpy = vi.fn();
    globalThis.game.pf2e = { Check: { roll: rollSpy } };
    await expect(togglePartDisabled(m.tokens[0], { table: TABLE })).resolves.toMatchObject({ disabled: false, error: true });
    expect(whispers[0]).toBe(P(fmt("PF2EDC.Hazard.PartHud.Failed", { token: m.tokens[0].name ?? m.tokens[0].id })));
    expect(rollSpy).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });
  it("an unreadable row or a throwing render never throws out of the hook", () => {
    expect(() => handlePartDisableHud(null, null)).not.toThrow();
    expect(() => handlePartDisableHud({ object: { document: { actor: { get system() { throw new Error("x"); } } } } }, hud().root)).not.toThrow();
  });
});

describe("language keys", () => {
  it("every PF2EDC.Hazard.PartHud key the leaf uses is in lang/en.json", () => {
    for (const k of ["Disable", "Disabled", "Whisper", "WhisperEnabled", "WhisperNoCount", "WhisperNoCountEnabled", "Failed"]) expect(LANG[`PF2EDC.Hazard.PartHud.${k}`], k).toBeTruthy();
  });
});
