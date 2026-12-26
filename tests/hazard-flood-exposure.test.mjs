import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, resolveAfflictionForItem } from "../scripts/afflictions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";
import {
  FLOOD_KINDS, NOTHING_TARGETED, floodKindOf, floodCardHtml, floodCardFlags, exposeFloodTargets, bindFloodButton, installHazardFloodExposure,
} from "../scripts/hazard-flood-exposure.mjs";
import { HAZARD_FLAGS } from "../scripts/hazard-flag-hints.mjs";
import { hazardTurn } from "../scripts/hazard-turn.mjs";

// #3606: the Flash Flood's GM card and its Repulsive Refuse button. The hazard is the REAL pack actor in the LIVE shape (items a Collection, the module flag
// behind getFlag; a plain-flags variant too); targets are Token-shaped objects (game.user.targets is a Set of them).
const MOD = "pf2e-dungeon-crawl";
const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/perilous-flash-flood.json`, "utf8"));
const AFFLICTIONS = loadAfflictionTable(JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8")), { hashOf: descriptionHash });

function flood(kind, { live = true, name = pack.name } = {}) {
  const items = new FakeCollection();
  for (const i of structuredClone(pack.items)) items.set(i._id, { id: i._id, ...i });
  const store = kind === undefined ? {} : { floodKind: kind };
  const base = { id: "act-flood", name, type: "hazard", items, system: structuredClone(pack.system) };
  return live ? { ...base, getFlag: (_m, k) => store[k] } : { ...base, flags: { [MOD]: store } };
}
const creature = (id, { immune = false } = {}) => {
  const actor = { id: `a-${id}`, name: id, system: { attributes: { immunities: immune ? [{ type: "disease" }] : [] } } };
  return { id, name: id, actor, document: { id, name: id }, combatant: { id: `c-${id}`, tokenId: id, name: id, actor } };
};
function world(hazard, creatures) {
  const hazardToken = { id: "t-flood", actor: hazard };
  const combat = { id: "cmb", scene: { id: "scene", tokens: new Map([["t-flood", hazardToken]]) }, combatants: creatures.map((c) => c.combatant) };
  const deps = {
    isGM: () => true, targets: new Set(creatures), afflictions: { table: AFFLICTIONS },
    getScene: () => combat.scene, getCombat: () => combat, applyExposure: vi.fn(async () => "ok"), whisper: vi.fn(async () => {}),
  };
  return { hazardToken, combat, deps, card: { sceneId: "scene", hazardTokenId: "t-flood", combatId: "cmb" } };
}

describe("floodCardHtml", () => {
  it("is empty for any other hazard", () => {
    expect(floodCardHtml(flood("repulsiveRefuse", { name: "Lava Flume Tube" }))).toBe("");
    expect(floodKindOf(flood("repulsiveRefuse", { name: "Lava Flume Tube" }))).toBeNull();
  });
  it.each([true, false])("Repulsive Refuse names the kind, the contact sentence and one button (live=%s)", (live) => {
    const html = floodCardHtml(flood("repulsiveRefuse", { live }));
    expect(html).toContain("Repulsive Refuse");
    expect(html).toContain("come into contact with the flood waters are exposed to filth fever (Fortitude DC 20)");
    expect(html.match(/data-pf2edc-flood/g)).toHaveLength(1);
    expect(html).toContain("Expose the targeted creatures to filth fever (DC 20)");
  });
  it.each(["acidicRunoff", "batteringWaves", "sharpDebris", "stickyGoo"])("%s names the kind and has no button", (kind) => {
    const html = floodCardHtml(flood(kind));
    expect(html).not.toContain("data-pf2edc-flood");
    expect(html).toMatch(/Flood kind/);
  });
  it.each([undefined, "tidalWave", 7])("an unset or unknown flag (%s) shows the hint naming the flag and the five values, no button", (kind) => {
    const html = floodCardHtml(flood(kind));
    expect(html).not.toContain("data-pf2edc-flood");
    expect(html).toContain("floodKind");
    for (const k of FLOOD_KINDS) expect(html).toContain(k);
  });
  it("the unset-kind hint is the registry's floodKindHint, word for word (#3678)", () => {
    expect(floodCardHtml(flood(undefined))).toBe(`<p><em>Set this flood's kind with the actor flag ${MOD}.floodKind (acidicRunoff, batteringWaves, repulsiveRefuse, sharpDebris, stickyGoo) so the card can name it and offer its effects.</em></p>`);
    expect(FLOOD_KINDS).toBe(HAZARD_FLAGS.find((e) => e.key === "floodKind").values);
  });
  it("the card flags exist only for Repulsive Refuse", () => {
    expect(floodCardFlags(flood("repulsiveRefuse"), { sceneId: "s", hazardTokenId: "t", combatId: "c" })).toEqual({ [MOD]: { floodCard: { sceneId: "s", hazardTokenId: "t", combatId: "c", used: false } } });
    expect(floodCardFlags(flood("sharpDebris"), {})).toBeNull();
  });
  it("the pack's Flash Flood has the Filth Fever item with the disease trait and the DC 20 row hashes to it", () => {
    const item = pack.items.find((i) => i.name === "Filth Fever");
    expect(item.system.traits.value).toContain("disease");
    const def = resolveAfflictionForItem("Filth Fever", item.system.description.value, AFFLICTIONS, descriptionHash);
    expect(def?.name).toBe("Filth Fever");
    expect(def.save).toEqual({ type: "fortitude", dc: 20 });
  });
});

describe("exposeFloodTargets", () => {
  it("exposes each targeted creature once through the hazard's Filth Fever item", async () => {
    const a = creature("a"); const b = creature("b");
    const w = world(flood("repulsiveRefuse"), [a, b]);
    const r = await exposeFloodTargets(w.card, w.deps);
    expect(r).toMatchObject({ exposed: ["a", "b"], skipped: [], failed: [] });
    expect(w.deps.applyExposure).toHaveBeenCalledTimes(2);
    const [ctx, effect] = w.deps.applyExposure.mock.calls[0];
    expect(effect).toEqual({ affliction: "Filth Fever" });
    expect(ctx.combatant).toMatchObject({ actor: w.hazardToken.actor, token: w.hazardToken, name: pack.name });
    expect(ctx.item.name).toBe("Filth Fever");
    expect(ctx.target).toBe(a.combatant);
    expect(ctx.afflictions.table).toBe(AFFLICTIONS);
  });
  it("a disease-immune creature is skipped and not exposed", async () => {
    const w = world(flood("repulsiveRefuse"), [creature("a", { immune: true }), creature("b")]);
    const r = await exposeFloodTargets(w.card, w.deps);
    expect(r).toMatchObject({ exposed: ["b"], skipped: ["a"] });
    expect(w.deps.applyExposure).toHaveBeenCalledTimes(1);
  });
  it("nothing targeted applies nothing", async () => {
    const w = world(flood("repulsiveRefuse"), []);
    expect(await exposeFloodTargets(w.card, w.deps)).toMatchObject({ none: true, exposed: [] });
    expect(w.deps.applyExposure).not.toHaveBeenCalled();
  });
  it("a token with no combatant, and a throwing exposure, are reported and the rest still run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = creature("a"); const b = creature("b"); const c = creature("c");
    const w = world(flood("repulsiveRefuse"), [a, b, c]);
    w.combat.combatants = [a.combatant, c.combatant]; // b is not in the combat
    w.deps.applyExposure = vi.fn(async (ctx) => { if (ctx.target === a.combatant) throw new Error("text changed"); });
    const r = await exposeFloodTargets(w.card, w.deps);
    expect(r).toMatchObject({ exposed: ["c"], failed: ["a", "b"] });
  });
  it("a hazard whose Filth Fever item is gone fails every target without throwing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = flood("repulsiveRefuse");
    for (const i of [...h.items]) if (i.name === "Filth Fever") h.items.delete(i.id);
    const w = world(h, [creature("a")]);
    expect((await exposeFloodTargets(w.card, w.deps)).failed).toEqual(["a"]);
  });
  it("through the real applyExposure a changed hazard text whispers 'by hand' and is reported failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = flood("repulsiveRefuse");
    for (const i of h.items) if (i.name === "Filth Fever") i.system.description.value += "<p>Edited.</p>";
    const w = world(h, [creature("a")]);
    const whisper = vi.fn(async () => {});
    delete w.deps.applyExposure;
    w.deps.afflictions = { table: AFFLICTIONS, hashOf: descriptionHash, whisper, post: vi.fn() };
    const r = await exposeFloodTargets(w.card, w.deps);
    expect(r.failed).toEqual(["a"]);
    expect(whisper.mock.calls.flat().join(" ")).toMatch(/by hand/);
  });
});

function button() {
  const handlers = [];
  const el = { disabled: false, addEventListener: (_t, fn) => handlers.push(fn) };
  return { el, html: { querySelector: (s) => (s === "[data-pf2edc-flood]" ? el : null) }, click: async () => { for (const h of handlers) await h({ preventDefault() {} }); } };
}
const message = (card) => {
  const flags = { floodCard: card };
  return { getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
};

describe("bindFloodButton", () => {
  it("a GM click exposes once, marks the card used and a second click does nothing", async () => {
    const w = world(flood("repulsiveRefuse"), [creature("a")]);
    const b = button(); const m = message({ ...w.card, used: false });
    bindFloodButton(m, b.html, w.deps);
    await b.click(); await b.click();
    expect(w.deps.applyExposure).toHaveBeenCalledTimes(1);
    expect(m.setFlag).toHaveBeenCalledWith(MOD, "floodCard", { ...w.card, used: true });
    expect(b.el.disabled).toBe(true);
    expect(w.deps.whisper.mock.calls[0][0]).toMatch(/Exposed to filth fever \(DC 20\): a/);
  });
  it("nothing targeted leaves the button live and says so", async () => {
    const w = world(flood("repulsiveRefuse"), []);
    const b = button(); const m = message({ ...w.card, used: false });
    bindFloodButton(m, b.html, w.deps);
    await b.click();
    expect(b.el.disabled).toBe(false);
    expect(m.setFlag).not.toHaveBeenCalled();
    expect(w.deps.whisper).toHaveBeenCalledWith(`<p>${NOTHING_TARGETED}</p>`);
  });
  it("only immune targets: the card is not marked used and the button stays live", async () => {
    const w = world(flood("repulsiveRefuse"), [creature("a", { immune: true })]);
    const b = button(); const m = message({ ...w.card, used: false });
    bindFloodButton(m, b.html, w.deps);
    await b.click();
    expect(m.setFlag).not.toHaveBeenCalled();
    expect(b.el.disabled).toBe(false);
    expect(w.deps.whisper.mock.calls[0][0]).toMatch(/Immune to disease, skipped: a/);
  });
  it("a used card and a non-GM client get a disabled button with no handler", async () => {
    const w = world(flood("repulsiveRefuse"), [creature("a")]);
    const used = button(); bindFloodButton(message({ ...w.card, used: true }), used.html, w.deps);
    expect(used.el.disabled).toBe(true);
    const player = button(); bindFloodButton(message({ ...w.card, used: false }), player.html, { ...w.deps, isGM: () => false });
    expect(player.el.disabled).toBe(true);
    await player.click(); await used.click();
    expect(w.deps.applyExposure).not.toHaveBeenCalled();
  });
  it("a card with no flag or no button is left alone; install registers one render hook", () => {
    expect(() => bindFloodButton({ getFlag: () => undefined }, { querySelector: () => null }, {})).not.toThrow();
    const hooks = { on: vi.fn() };
    installHazardFloodExposure({ Hooks: hooks });
    expect(hooks.on).toHaveBeenCalledTimes(1);
    expect(hooks.on.mock.calls[0][0]).toBe("renderChatMessageHTML");
  });
});

describe("the hazard's GM card", () => {
  async function turn(actor) {
    const whisper = vi.fn(async () => {});
    const combatant = { id: "c-flood", name: actor.name, actor, token: { id: "t-flood" } };
    await hazardTurn({ id: "cmb", scene: { id: "scene" } }, combatant, { whisper, gmActive: () => true, endTurn: vi.fn(), table: [] });
    return whisper;
  }
  it("a Repulsive Refuse flood's card carries the button and the card flags; other kinds and other hazards add nothing to the call", async () => {
    const w = await turn(flood("repulsiveRefuse"));
    expect(w.mock.calls[0][0]).toContain("data-pf2edc-flood");
    expect(w.mock.calls[0][1]).toEqual({ [MOD]: { floodCard: { sceneId: "scene", hazardTokenId: "t-flood", combatId: "cmb", used: false } } });
    const s = await turn(flood("sharpDebris"));
    expect(s.mock.calls[0]).toHaveLength(1);
    expect(s.mock.calls[0][0]).toContain("Sharp Debris");
    const o = await turn(flood("repulsiveRefuse", { name: "Other Hazard" }));
    expect(o.mock.calls[0]).toHaveLength(1);
    expect(o.mock.calls[0][0]).not.toMatch(/data-pf2edc-flood|Flood kind|floodKind/);
  });
});

describe("wiring", () => {
  const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("hazard-turn imports the card, the leaf never imports dungeon-combat or hazard-action-trigger, module.mjs installs it", () => {
    expect(src("hazard-turn.mjs")).toMatch(/import \{ floodCardHtml, floodCardFlags \} from "\.\/hazard-flood-exposure\.mjs"/);
    expect(src("hazard-flood-exposure.mjs")).not.toMatch(/from "\.\/(dungeon-combat|hazard-action-trigger|hazard-turn)\.mjs"/);
    expect(src("module.mjs")).toMatch(/setHazardFloodAfflictionCore\(HAZARD_AFFLICTION_CORE\.afflictions\); installHazardFloodExposure\(\);/);
    expect(src("combat-primitives.mjs")).toMatch(/whisperGmContent\(content, flags = null\)/);
  });
});
