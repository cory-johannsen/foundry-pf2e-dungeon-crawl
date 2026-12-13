import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  MAELSTROM_RUNES, buildMaelstromFlowEffect, maelstromWeapons, executeMaelstromFlow, handleMaelstromFlowEffectDeleted, maelstromStateOf,
} from "../scripts/maelstrom-flow.mjs";

// #2242: Maelstrom Flow (pf2e 8.7.2 level 10 Magus feat, once per hour): an improvised weapon gains astral, corrosive, extending or frost
// for 1 minute, then it is destroyed; too hard or `unbreakable` it survives and the effect lasts to the end of the Magus's turn.

const MODULE = "pf2e-dungeon-crawl";
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/magus-spellstrike-slice.json", import.meta.url), "utf8")).items;
const feat = (value = 1) => ({ id: "f1", ...structuredClone(SLICE.find((i) => i.slug === "maelstrom-flow")), system: { ...structuredClone(SLICE.find((i) => i.slug === "maelstrom-flow")).system, frequency: { max: 1, per: "PT1H", value } } });
// Live shape: the module flag in item.flags["pf2e-dungeon-crawl"], hardness a derived Number, runes.property an Array.
const weapon = (over = {}) => ({
  id: "w1", name: "Table Leg", type: "weapon", slug: "table-leg",
  flags: { [MODULE]: { improvised: true } },
  system: { hardness: 0, runes: { potency: 0, striking: 0, property: [] }, equipped: { carryType: "held", handsHeld: 1 } },
  delete: vi.fn(async () => {}),
  ...over,
});
// The pf2e effect schema (read live via CONFIG.Item.dataModels.effect.defineSchema(), the #1966 lesson).
const DURATION_UNITS = ["rounds", "minutes", "hours", "days", "unlimited", "encounter"];
const EXPIRIES = ["turn-start", "turn-end", "round-end", null];
const actorWith = (weapons, { effects = [], level = 10, feats = [feat()] } = {}) => ({
  id: "mag", name: "Magus", uuid: "Actor.mag", system: { details: { level: { value: level } } },
  itemTypes: { weapon: weapons, effect: effects, feat: feats, action: [] },
  items: { get: (id) => weapons.find((w) => w.id === id) },
  createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `e${i}`, ...d }))),
});
const combatantOf = (actor) => ({ id: "c-mag", name: "Magus", actor, token: { uuid: "Token.mag" }, initiative: 15 });

beforeEach(() => {
  globalThis.game = { time: { worldTime: 1000 }, users: { activeGM: { isSelf: true } } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("maelstromWeapons", () => {
  it("held improvised weapons with no application on them", () => {
    const a = weapon(); const b = weapon({ id: "w2", flags: {} }); const c = weapon({ id: "w3", system: { hardness: 0, equipped: { carryType: "worn", handsHeld: 0 } } });
    expect(maelstromWeapons(actorWith([a, b, c])).map((w) => w.id)).toEqual(["w1"]);
    const applied = { type: "effect", flags: { [MODULE]: { maelstromFlow: { weaponId: "w1", rune: "frost", destroy: true, settled: false } } } };
    expect(maelstromWeapons(actorWith([a], { effects: [applied] }))).toEqual([]);
    expect(maelstromWeapons(null)).toEqual([]);
  });
});

describe("buildMaelstromFlowEffect", () => {
  const origin = { actor: "Actor.mag", token: "Token.mag", item: "Item.f1" };
  it("adds the rune through an AdjustStrike rule scoped to the weapon, and a one-minute duration", () => {
    const src = buildMaelstromFlowEffect({ weapon: weapon(), rune: "frost", destroy: true, worldTime: 1000, initiative: 15, origin });
    expect(src.name).toBe("Effect: Maelstrom Flow (frost)");
    expect(src.type).toBe("effect");
    expect(src.system.rules).toEqual([{ key: "AdjustStrike", mode: "add", property: "property-runes", value: "frost", definition: ["item:id:w1"] }]);
    expect(src.system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(src.flags[MODULE].maelstromFlow).toEqual({ weaponId: "w1", rune: "frost", destroy: true, settled: false });
    expect(src.flags[MODULE].agentSelfEffect).toBeUndefined(); // the combat-end sweep must leave it
    expect(src.system.start).toEqual({ value: 1000, initiative: 15 });
  });
  it("the weapon that is not destroyed gets the end-of-turn duration", () => {
    const src = buildMaelstromFlowEffect({ weapon: weapon(), rune: "astral", destroy: false, worldTime: 1000, initiative: null, origin });
    expect(src.system.duration).toEqual({ value: 0, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(src.system.start).toBeUndefined();
  });
  it("every duration is valid in pf2e's effect schema", () => {
    for (const destroy of [true, false]) {
      const { duration } = buildMaelstromFlowEffect({ weapon: weapon(), rune: "frost", destroy, worldTime: 0, initiative: 1, origin }).system;
      expect(DURATION_UNITS).toContain(duration.unit);
      expect(EXPIRIES).toContain(duration.expiry);
    }
  });
  it("the source never touches the weapon's own runes", () => {
    const w = weapon();
    buildMaelstromFlowEffect({ weapon: w, rune: "frost", destroy: true, worldTime: 0, initiative: 1, origin });
    expect(w.system.runes.property).toEqual([]);
  });
});

describe("executeMaelstromFlow", () => {
  const run = async (w = weapon(), { rune = "frost", level = 10, item = feat(), effects = [] } = {}) => {
    const actor = actorWith([w], { level, effects, feats: [item] });
    const spendUse = vi.fn(async () => {});
    const result = await executeMaelstromFlow(null, combatantOf(actor), { itemId: item.id, weaponId: w.id, rune }, { spendUse });
    return { actor, result, spendUse };
  };
  it("creates one effect, spends the frequency use once, and leaves the weapon untouched", async () => {
    const w = weapon();
    const { actor, result, spendUse } = await run(w);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [doc]] = actor.createEmbeddedDocuments.mock.calls[0];
    expect(doc.system.rules[0].value).toBe("frost");
    expect(doc.flags[MODULE].maelstromFlow.destroy).toBe(true);
    expect(spendUse).toHaveBeenCalledTimes(1);
    expect(w.system.runes.property).toEqual([]);
    expect(w.delete).not.toHaveBeenCalled();
    expect(result.text).toContain("destroyed after 1 minute");
  });
  it("Hardness above the level, or unbreakable: not destroyed, lasts to the end of the turn, with the reason", async () => {
    const hard = await run(weapon({ system: { hardness: 11, equipped: { carryType: "held", handsHeld: 1 } } }));
    expect(hard.actor.createEmbeddedDocuments.mock.calls[0][1][0].flags[MODULE].maelstromFlow.destroy).toBe(false);
    expect(hard.result.text).toContain("not destroyed: Hardness 11 exceeds level 10");
    const unb = await run(weapon({ flags: { [MODULE]: { improvised: true, unbreakable: true } } }));
    expect(unb.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.duration.expiry).toBe("turn-end");
    expect(unb.result.text).toContain("unbreakable");
    const equal = await run(weapon({ system: { hardness: 10, equipped: { carryType: "held", handsHeld: 1 } } }));
    expect(equal.actor.createEmbeddedDocuments.mock.calls[0][1][0].flags[MODULE].maelstromFlow.destroy).toBe(true);
  });
  it("is refused (nothing created, nothing spent) for an unknown rune, an unflagged weapon, a second application, a spent frequency", async () => {
    for (const [w, opts] of [
      [weapon(), { rune: "fire" }],
      [weapon({ flags: {} }), {}],
      [weapon(), { effects: [{ type: "effect", flags: { [MODULE]: { maelstromFlow: { weaponId: "w1", settled: false } } } }] }],
      [weapon(), { item: feat(0) }],
    ]) {
      const { actor, result, spendUse } = await run(w, opts);
      expect(result.performed).toBe(false);
      expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(spendUse).not.toHaveBeenCalled();
    }
  });
  it("a failing creation spends nothing", async () => {
    const w = weapon();
    const actor = actorWith([w]);
    actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    const spendUse = vi.fn();
    const result = await executeMaelstromFlow(null, combatantOf(actor), { itemId: "f1", weaponId: "w1", rune: "frost" }, { spendUse });
    expect(result.performed).toBe(false);
    expect(spendUse).not.toHaveBeenCalled();
  });
  it("the four runes are the feat's own", () => {
    expect(MAELSTROM_RUNES).toEqual(["astral", "corrosive", "extending", "frost"]);
  });
});

describe("handleMaelstromFlowEffectDeleted", () => {
  const effect = (over = {}, state = { weaponId: "w1", rune: "frost", destroy: true, settled: false }) => {
    const w = weapon();
    const actor = actorWith([w]);
    return { w, item: { id: `e-${Math.random()}`, type: "effect", name: "Effect: Maelstrom Flow (frost)", isExpired: true, parent: actor, flags: { [MODULE]: { maelstromFlow: state } }, system: {}, ...over } };
  };
  const whisper = vi.fn(async () => {});
  beforeEach(() => whisper.mockClear());
  it("natural expiry destroys the weapon once and tells the GM", async () => {
    const { w, item } = effect();
    await handleMaelstromFlowEffectDeleted(item, { whisper });
    await handleMaelstromFlowEffectDeleted(item, { whisper }); // a second deleteItem for the same effect
    expect(w.delete).toHaveBeenCalledTimes(1);
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(whisper.mock.calls[0][0]).toContain("Table Leg is destroyed");
  });
  it("an effect removed by hand, or one that was never to destroy, leaves the weapon", async () => {
    const hand = effect({ isExpired: false });
    await handleMaelstromFlowEffectDeleted(hand.item, { whisper });
    expect(hand.w.delete).not.toHaveBeenCalled();
    const kept = effect({}, { weaponId: "w1", rune: "frost", destroy: false, settled: false });
    await handleMaelstromFlowEffectDeleted(kept.item, { whisper });
    expect(kept.w.delete).not.toHaveBeenCalled();
  });
  it("only the active GM client acts; an unrelated effect or a deleted actor is ignored", async () => {
    const a = effect();
    globalThis.game.users.activeGM.isSelf = false;
    await handleMaelstromFlowEffectDeleted(a.item, { whisper });
    expect(a.w.delete).not.toHaveBeenCalled();
    globalThis.game.users.activeGM.isSelf = true;
    await handleMaelstromFlowEffectDeleted({ type: "effect", flags: {}, parent: null }, { whisper });
    const gone = effect();
    gone.item.parent._deleting = true;
    await handleMaelstromFlowEffectDeleted(gone.item, { whisper });
    expect(gone.w.delete).not.toHaveBeenCalled();
  });
  it("without a readable isExpired it compares the end time with the world clock", async () => {
    const a = effect({ isExpired: undefined, system: { start: { value: 900 }, duration: { value: 1, unit: "minutes", expiry: "turn-start" } } });
    globalThis.game.time.worldTime = 900 + 59; // not yet a minute
    await handleMaelstromFlowEffectDeleted(a.item, { whisper });
    expect(a.w.delete).not.toHaveBeenCalled();
    const b = effect({ isExpired: undefined, system: { start: { value: 900 }, duration: { value: 1, unit: "minutes", expiry: "turn-start" } } });
    globalThis.game.time.worldTime = 900 + 60;
    await handleMaelstromFlowEffectDeleted(b.item, { whisper });
    expect(b.w.delete).toHaveBeenCalledTimes(1);
  });
  it("a failing weapon delete is logged, never thrown", async () => {
    const { w, item } = effect();
    w.delete.mockRejectedValueOnce(new Error("locked"));
    await expect(handleMaelstromFlowEffectDeleted(item, { whisper })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
  it("maelstromStateOf reads the flag", () => {
    expect(maelstromStateOf(effect().item)).toMatchObject({ weaponId: "w1" });
    expect(maelstromStateOf({ flags: {} })).toBeNull();
  });
});

describe("module wiring", () => {
  it("module.mjs registers the deleteItem handler", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('from "./maelstrom-flow.mjs"');
    expect(src).toMatch(/Hooks\.on\("deleteItem",\s*\(item\)\s*=>\s*handleMaelstromFlowEffectDeleted\(item\)\)/);
  });
});
