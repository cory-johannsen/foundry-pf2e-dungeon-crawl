// #3985: We Are One (Beast Lord): the united-companion pair, sharing a space, Lesser cover, Off-Guard on each creature's first Strike per round
// and the occupancy exemption. Items come from the REAL pf2e 8.7.2 packs (the character's We Are One and Beast Lord Dedication feats, the NPC animal
// companion), never typed. Live shapes (read from pf2e, not recalled): an animal companion is an NPC with traits.value an Array [animal, minion];
// `actor.items` is a Collection (iterable); `item.slug` is derived; an unlinked token's actor is synthetic (isToken true) and `unsetFlag` does not
// remove a flag there (#3517), so the pair flag is cleared with clearFlag; two unlinked tokens of one actor share `actor.id`.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { buildPin } from "../tools/gen-we-are-one-pin.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  pairOf, pairUnited, unpair, unitedPartnerIds, sharingSpace, autoPairBeastLord, autoPairCombat, withWeAreOneToggle, setWeAreOnePin,
  handleUnitedTokenDeleted, registerUnitedCompanionHooks, coverSharedWith, companionEffectSource, carrierOf,
  UNITED_FLAG, EFFECT_FLAG, USED_FLAG, TOGGLE_DOMAIN, TOGGLE_OPTION,
} from "../scripts/united-companions.mjs";
import { toggleUnitedCompanion, handleUnitedCompanionHud } from "../scripts/united-companion-hud.mjs";
import { coverBetween } from "../scripts/cover-calc.mjs";
import { footprintGapSquares } from "../scripts/combat-primitives.mjs";
import {
  coverInputFor, withMarkedToggle, reportMoveOverlap, __test__otherCombatantFootprints as otherCombatantFootprints,
} from "../scripts/dungeon-combat.mjs";
import { hostileFootprints, trampleParties } from "../scripts/combat-leaves-2.mjs";
import { stubGlobals } from "./helpers/troop-fixture.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const pack = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8"));
const WE_ARE_ONE = pack("feats/archetype/beast-lord/level-14/we-are-one.json");
const DEDICATION = pack("feats/archetype/beast-lord/level-12/beast-lord-dedication.json");
const WOLF = pack("pfs-season-1-bestiary/1-04/animal-companion-wolf-1-2.json");
const PIN = JSON.parse(readFileSync(new URL("../data/united-companion-we-are-one.json", import.meta.url), "utf8"));
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

let n = 0;
/** A live-shaped embedded item: id (16 chars), derived slug, flags, setFlag, delete. */
function makeItem(owner, source, extra = {}) {
  const it = { ...structuredClone(source), id: `it${String(++n).padStart(14, "0")}`, slug: slugOf(source.name), flags: structuredClone(source.flags ?? {}), ...extra };
  it.setFlag = vi.fn(async (m, k, v) => { it.flags[m] = { ...(it.flags[m] ?? {}), [k]: v }; });
  it.delete = vi.fn(async () => { owner.items.delete(it); });
  return it;
}

/** A live-shaped actor: items a Set (Collection-like), flags, toggleRollOption, createEmbeddedDocuments, a synthetic (isToken) form that ignores unsetFlag. */
function makeActor(id, name, { type, feats = [], traits = [], synthetic = false } = {}) {
  const actor = {
    id, name, type, isToken: synthetic, items: new Set(), flags: { [MODULE]: {} }, system: { traits: { value: traits, size: { value: "med" } } },
    on: new Set(), toggles: [],
  };
  Object.defineProperty(actor, "itemTypes", { get: () => ({ effect: [...actor.items].filter((i) => i.type === "effect") }) });
  actor.getFlag = (m, k) => actor.flags[m]?.[k];
  actor.setFlag = vi.fn(async (m, k, v) => { actor.flags[m] = { ...(actor.flags[m] ?? {}), [k]: v }; });
  actor.unsetFlag = vi.fn(async (m, k) => { if (!synthetic) delete actor.flags[m]?.[k]; });
  actor.toggleRollOption = vi.fn(async (domain, option, itemId, value) => {
    actor.toggles.push({ domain, option, itemId, value });
    const key = `${domain}|${option}|${itemId}`;
    if (value) actor.on.add(key); else actor.on.delete(key);
  });
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => { const it = makeItem(actor, s); actor.items.add(it); return it; }));
  for (const f of feats) actor.items.add(makeItem(actor, f, { type: "feat" }));
  return actor;
}

const lordActor = (extra = {}) => makeActor("lord-actor", "Beast Lord", { type: "character", feats: [DEDICATION, WE_ARE_ONE], ...extra });
const wolfActor = (id = "wolf-actor", extra = {}) => makeActor(id, "Wolf", { type: "npc", traits: [...WOLF.system.traits.value], ...extra });

let scene;
function token(id, gx, gy, actor, { disposition = 1, w = 1, h = 1 } = {}) {
  const t = { id, x: gx * G, y: gy * G, width: w, height: h, disposition, actor, parent: scene, flags: {}, getFlag: () => undefined, uuid: `Scene.s.Token.${id}`, name: actor.name };
  scene.tokens.push(t);
  return t;
}
function combatantOf(tok, { flags = {}, defeated = false } = {}) {
  return { id: `c-${tok.id}`, name: tok.name, tokenId: tok.id, token: tok, actor: tok.actor, isDefeated: defeated, getFlag: (_m, k) => flags[k], flags: {} };
}
function world({ walls = [] } = {}) {
  scene = { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: walls }, tokens: [] };
  const combat = { id: "combat1", round: 1, turn: 0, combatants: [], getFlag: () => undefined, scene };
  const add = (tok, opts) => { const c = combatantOf(tok, opts); combat.combatants.push(c); return c; };
  return { combat, add };
}

beforeEach(() => {
  stubGlobals();
  game.i18n.localize = (k) => k;
  globalThis.fromUuid = vi.fn(async () => null);
  setWeAreOnePin(PIN);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); setWeAreOnePin(null); });

describe("the pin matches the pack (pf2e 8.7.2)", () => {
  it("data/united-companion-we-are-one.json is exactly what the generator builds from the pack", () => {
    expect(PIN).toEqual(buildPin(check.packsDir));
    expect(PIN.descriptionHash).toBe(descriptionHash(WE_ARE_ONE.system.description.value));
  });
  it("the feat's rules are the toggleable we-are-one RollOption and the Off-Guard EphemeralEffect gated on it", () => {
    const [toggle, off] = WE_ARE_ONE.system.rules;
    expect(toggle).toMatchObject({ key: "RollOption", domain: TOGGLE_DOMAIN, option: TOGGLE_OPTION, toggleable: true });
    expect(off).toMatchObject({ key: "EphemeralEffect", selectors: TOGGLE_DOMAIN, predicate: [TOGGLE_OPTION] });
    expect(DEDICATION.system.rules).toEqual([]);
  });
  it("an animal companion is an NPC with the minion trait (a plain Array)", () => {
    expect(WOLF.type).toBe("npc");
    expect(WOLF.system.traits.value).toEqual(expect.arrayContaining(["animal", "minion"]));
  });
});

describe("the pair record and the GM control", () => {
  it("pairUnited writes {actorId, tokenId} on BOTH actors and gives only the companion the tagged effect built from the pin", async () => {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor();
    const lt = token("lt", 3, 3, lord); const wt = token("wt", 4, 3, wolf, { disposition: 1 });
    w.add(lt); w.add(wt);
    expect(await pairUnited(lt, wt)).toBe(true);
    expect(pairOf(lord)).toEqual({ actorId: "wolf-actor", tokenId: "wt" });
    expect(pairOf(wolf)).toEqual({ actorId: "lord-actor", tokenId: "lt" });
    const fx = [...wolf.items].filter((i) => i.flags[MODULE]?.[EFFECT_FLAG] === true);
    expect(fx).toHaveLength(1);
    expect(fx[0].system.rules).toEqual(PIN.rules);
    expect([...lord.items].filter((i) => i.type === "effect")).toHaveLength(0);
    expect(carrierOf(lord, PIN)).toBe([...lord.items].find((i) => i.slug === "we-are-one"));
    expect(carrierOf(wolf, PIN)).toBe(fx[0]);
    await pairUnited(lt, wt); // idempotent: no second effect
    expect([...wolf.items].filter((i) => i.flags[MODULE]?.[EFFECT_FLAG] === true)).toHaveLength(1);
  });

  it("auto-pair finds the single companion", async () => {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor();
    token("lt", 3, 3, lord); token("wt", 8, 8, wolf);
    expect(await autoPairBeastLord(lord, scene, { combat: w.combat })).toBe(true);
    expect(pairOf(lord)?.tokenId).toBe("wt");
    expect(pairOf(wolf)?.tokenId).toBe("lt");
  });

  it("auto-pair refuses ambiguity: two minions pair nothing and write nothing", async () => {
    const lord = lordActor();
    world();
    token("lt", 3, 3, lord); token("w1", 8, 8, wolfActor("w1a")); token("w2", 9, 8, wolfActor("w2a"));
    expect(await autoPairBeastLord(lord, scene)).toBe(false);
    expect(pairOf(lord)).toBeNull();
    expect(lord.setFlag).not.toHaveBeenCalled();
  });

  it("auto-pair ignores a summoned minion (combatant flag minionOf), an opposed one, an already paired one and a Beast Lord without We Are One", async () => {
    const w = world();
    const lord = lordActor();
    token("lt", 3, 3, lord);
    const spirit = wolfActor("spirit"); const foe = wolfActor("foe"); const taken = wolfActor("taken"); const real = wolfActor("real");
    token("ts", 8, 8, spirit); token("tf", 9, 8, foe, { disposition: -1 }); token("tt", 10, 8, taken); token("tr", 11, 8, real);
    taken.flags[MODULE][UNITED_FLAG] = { actorId: "someone", tokenId: "tx" };
    w.add(scene.tokens.find((t) => t.id === "ts"), { flags: { minionOf: "c-lt" } });
    expect(await autoPairBeastLord(lord, scene, { combat: w.combat })).toBe(true);
    expect(pairOf(lord)?.tokenId).toBe("tr");
    const dedicationOnly = makeActor("d", "Dedicated", { type: "character", feats: [DEDICATION] });
    token("td", 1, 1, dedicationOnly);
    expect(await autoPairBeastLord(dedicationOnly, scene)).toBe(false);
  });

  it("auto-pair at combat start pairs every unpaired We Are One character", async () => {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor();
    w.add(token("lt", 3, 3, lord)); token("wt", 8, 8, wolf);
    await autoPairCombat(w.combat);
    expect(pairOf(wolf)?.actorId).toBe("lord-actor");
  });

  it("the GM control pairs the HUD token with another controlled token, else a targeted one, and a second press unpairs", async () => {
    world();
    const lord = lordActor(); const wolf = wolfActor("w1a"); const other = wolfActor("w2a");
    const lt = token("lt", 3, 3, lord); const w1 = token("w1", 8, 8, wolf); const w2 = token("w2", 9, 8, other);
    lord.flags[MODULE] = {}; // GM's choice: the second wolf, not the first
    expect(await toggleUnitedCompanion(lt, { controlled: [{ document: lt }, { document: w2 }], targets: [] })).toBe("paired");
    expect(pairOf(lord)?.tokenId).toBe("w2");
    expect(pairOf(other)?.tokenId).toBe("lt");
    expect(await toggleUnitedCompanion(lt)).toBe("unpaired");
    expect(pairOf(lord)).toBeNull();
    expect(pairOf(other)).toBeNull();
    expect([...other.items].filter((i) => i.type === "effect")).toHaveLength(0);
    expect(await toggleUnitedCompanion(lt, { controlled: [{ document: lt }], targets: new Set([{ document: w1 }]) })).toBe("paired");
    expect(pairOf(wolf)?.tokenId).toBe("lt");
    expect(await toggleUnitedCompanion(token("lonely", 0, 0, wolfActor("z")), { controlled: [], targets: [] })).toBe("none");
  });

  it("the HUD button is GM-only and one per render", () => {
    world();
    const t = token("lt", 3, 3, lordActor());
    const buttons = [];
    const root = { querySelector: (s) => (s === ".col.right" ? null : buttons[0] ?? null), append: (b) => buttons.push(b) };
    const els = [];
    globalThis.document = { createElement: () => { const b = { dataset: {}, setAttribute() {}, addEventListener() {}, remove: () => buttons.splice(0) }; els.push(b); return b; } };
    handleUnitedCompanionHud({ object: { document: t } }, root);
    expect(buttons).toHaveLength(1);
    handleUnitedCompanionHud({ object: { document: t } }, root);
    expect(buttons).toHaveLength(1);
    game.user.isGM = false;
    handleUnitedCompanionHud({ object: { document: t } }, root);
    expect(buttons).toHaveLength(0);
    delete globalThis.document;
  });
});

describe("sharing a space and adjacency", () => {
  async function pair({ lordCell = [3, 3], wolfCell = [3, 3], linked = true } = {}) {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor("wolf-actor", { synthetic: !linked });
    const lt = token("lt", ...lordCell, lord); const wt = token("wt", ...wolfCell, wolf);
    const lc = w.add(lt); const wc = w.add(wt);
    await pairUnited(lt, wt);
    return { ...w, lord, wolf, lt, wt, lc, wc };
  }

  it("apart tokens are not sharing; overlapping ones are", async () => {
    const apart = await pair({ wolfCell: [4, 3] });
    expect(sharingSpace(apart.combat, apart.lc, apart.wc)).toBe(false);
    const same = await pair();
    expect(sharingSpace(same.combat, same.lc, same.wc)).toBe(true);
    expect(sharingSpace(same.combat, same.wc, same.lc)).toBe(true);
  });

  it("overlapping tokens are adjacent: the footprint gap is zero in both axes", async () => {
    const { lt, wt } = await pair();
    expect(footprintGapSquares(lt, wt, G)).toEqual({ dx: 0, dy: 0 });
  });

  it("a pair record on one side only is not united", async () => {
    const s = await pair();
    s.wolf.flags[MODULE][UNITED_FLAG] = null;
    expect(sharingSpace(s.combat, s.lc, s.wc)).toBe(false);
  });

  it("a non-united pair on one cell is not sharing", () => {
    const w = world();
    const a = w.add(token("a", 3, 3, lordActor())); const b = w.add(token("b", 3, 3, wolfActor()));
    expect(sharingSpace(w.combat, a, b)).toBe(false);
  });

  it("a mounted pair counts as sharing even when the token footprints do not overlap", async () => {
    const s = await pair({ wolfCell: [9, 9] });
    expect(sharingSpace(s.combat, s.lc, s.wc)).toBe(false);
    s.wc.getFlag = (_m, k) => (k === "mountOf" ? s.lc.id : undefined);
    expect(sharingSpace(s.combat, s.lc, s.wc)).toBe(true);
  });

  it("two unlinked tokens of one actor share actor.id: only the token the record names is the partner", async () => {
    const w = world();
    const lord = lordActor();
    const wolfA = wolfActor("wolf-actor", { synthetic: true }); const wolfB = wolfActor("wolf-actor", { synthetic: true });
    const lt = token("lt", 3, 3, lord); const ta = token("ta", 3, 3, wolfA); const tb = token("tb", 3, 3, wolfB);
    const lc = w.add(lt); const ca = w.add(ta); const cb = w.add(tb);
    await pairUnited(lt, tb);
    expect(unitedPartnerIds(w.combat, lc)).toEqual(["c-tb"]);
    expect(sharingSpace(w.combat, lc, cb)).toBe(true);
    expect(sharingSpace(w.combat, lc, ca)).toBe(false);
  });
});

describe("Lesser cover to one another", () => {
  async function pairShared(wolfCell = [3, 3]) {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor();
    const lt = token("lt", ...[3, 3], lord, { disposition: 1 }); const wt = token("wt", ...wolfCell, wolf, { disposition: 1 });
    const foeA = wolfActor("foe-a"); const foe = token("ft", 8, 3, foeA, { disposition: -1 });
    const lc = w.add(lt); const wc = w.add(wt); const fc = w.add(foe);
    await pairUnited(lt, wt);
    return { ...w, lc, wc, fc, lord, wolf };
  }

  it("a target sharing its cell with its united partner has Lesser cover: an AC bonus of 1", async () => {
    const s = await pairShared();
    expect(coverSharedWith(s.combat, s.fc, s.lc)).toBe("c-wt");
    const input = coverInputFor(s.combat, s.fc, s.lc);
    expect(input.sharedWith).toBe("c-wt");
    expect(coverBetween(input)).toMatchObject({ level: "lesser", bonus: 1, source: "sharedSpace" });
    expect(coverBetween(coverInputFor(s.combat, s.fc, s.wc))).toMatchObject({ level: "lesser", bonus: 1 }); // both of them provide it
  });

  it("no change for a non-united pair, an apart pair, or a lord with no partner: the old input shape, no key", async () => {
    const s = await pairShared([3, 5]);
    const apart = coverInputFor(s.combat, s.fc, s.lc);
    expect("sharedWith" in apart).toBe(false);
    expect(coverBetween(apart).bonus).toBe(0);
    const w = world();
    const a = w.add(token("a", 3, 3, lordActor())); const b = w.add(token("b", 3, 3, wolfActor())); const foe = w.add(token("f", 8, 3, wolfActor("f"), { disposition: -1 }));
    const input = coverInputFor(w.combat, foe, a);
    expect("sharedWith" in input).toBe(false);
    expect(coverBetween(input).bonus).toBe(0);
    expect(b).toBeTruthy();
  });

  it("the attacker's own partner gives nothing; neither does the partner as the attacker", async () => {
    const s = await pairShared();
    // the lord (sharing with the wolf) attacks a foe: the foe has no partner, the lord's side gives nothing
    expect(coverSharedWith(s.combat, s.lc, s.fc)).toBeNull();
    expect("sharedWith" in coverInputFor(s.combat, s.lc, s.fc)).toBe(false);
    // the wolf striking the lord (its partner) is not covered by itself
    expect(coverSharedWith(s.combat, s.wc, s.lc)).toBeNull();
  });

  it("a defeated partner gives nothing", async () => {
    const s = await pairShared();
    s.wc.isDefeated = true;
    expect(coverSharedWith(s.combat, s.fc, s.lc)).toBeNull();
  });

  it("a higher cover still wins; a save or Stealth roll ignores Lesser", () => {
    const base = { attacker: { id: "a", gx: 0, gy: 0, size: "med" }, target: { id: "t", gx: 4, gy: 0, size: "med" }, creatures: [], coverCells: [], lineBlocked: false, sharedWith: "p" };
    expect(coverBetween(base)).toEqual({ level: "lesser", bonus: 1, source: "sharedSpace" });
    expect(coverBetween({ ...base, targetEffectLevel: "greater" })).toMatchObject({ level: "greater", bonus: 4 });
    expect(coverBetween({ ...base, targetEffectLevel: "standard" })).toMatchObject({ level: "standard", bonus: 2 });
    expect(coverBetween({ ...base, forRoll: "save" }).level).toBe("none");
    expect(coverBetween({ ...base, forRoll: "stealth" }).level).toBe("none");
    expect(coverBetween({ ...base, lineBlocked: true }).level).toBe("noLineOfEffect");
  });
});

describe("Off-Guard on the first Strike each round per creature", () => {
  async function setup({ wolfCell = [3, 3], rounds = null } = {}) {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor();
    const lt = token("lt", 3, 3, lord); const wt = token("wt", ...wolfCell, wolf);
    const foe = token("ft", 8, 3, wolfActor("foe-a"), { disposition: -1 });
    const lc = w.add(lt); const wc = w.add(wt); const fc = w.add(foe);
    await pairUnited(lt, wt);
    const target = { token: foe };
    /** One Strike: reports whether the toggle was ON while the roll ran. */
    const strike = async (c, outcome = "success", action = "strike") => {
      let seen = null;
      const out = await withMarkedToggle(w.combat, c, target, action, async () => { seen = c.actor.on.size > 0; return outcome; });
      return { seen, out };
    };
    return { ...w, lord, wolf, lc, wc, fc, strike };
  }

  it("the Beast Lord's first Strike is toggled (through the Strike wrapper) and cleared after; the second the same round is not", async () => {
    const s = await setup();
    const first = await s.strike(s.lc);
    expect(first.seen).toBe(true);
    expect(first.out.result).toBe("success");
    expect(s.lord.on.size).toBe(0);
    const featId = [...s.lord.items].find((i) => i.slug === "we-are-one").id;
    expect(s.lord.toggles[0]).toEqual({ domain: TOGGLE_DOMAIN, option: TOGGLE_OPTION, itemId: featId, value: true });
    expect(s.lord.toggles.at(-1).value).toBe(false);
    expect((await s.strike(s.lc)).seen).toBe(false);
    s.combat.round = 2;
    expect((await s.strike(s.lc)).seen).toBe(true);
  });

  it("a MISS spends it (the text has no hit condition)", async () => {
    const s = await setup();
    expect((await s.strike(s.lc, "failure")).seen).toBe(true);
    expect((await s.strike(s.lc, "success")).seen).toBe(false);
  });

  it("the companion has its own first Strike through its tagged effect, independent of the lord's", async () => {
    const s = await setup();
    const fx = [...s.wolf.items].find((i) => i.flags[MODULE]?.[EFFECT_FLAG] === true);
    expect((await s.strike(s.lc)).seen).toBe(true);
    expect((await s.strike(s.wc)).seen).toBe(true);
    expect(s.wolf.toggles[0]).toMatchObject({ itemId: fx.id, value: true });
    expect((await s.strike(s.wc)).seen).toBe(false);
    expect(fx.flags[MODULE][USED_FLAG]).toEqual({ combatId: "combat1", round: 1 });
  });

  it("a Strike made while apart does not spend it", async () => {
    const s = await setup({ wolfCell: [3, 4] });
    s.lc.token.x = 6 * G; // the lord steps away from its companion
    expect((await s.strike(s.lc)).seen).toBe(false);
    s.lc.token.x = 3 * G; s.lc.token.y = 4 * G; // and back
    expect((await s.strike(s.lc)).seen).toBe(true);
  });

  it("only a Strike is toggled", async () => {
    const s = await setup();
    expect((await s.strike(s.lc, "success", "seek")).seen).toBe(false);
    expect(s.lord.toggles).toEqual([]);
    expect((await s.strike(s.lc)).seen).toBe(true);
  });

  it("a mounted pair counts even with the footprints apart", async () => {
    const s = await setup({ wolfCell: [9, 9] });
    expect((await s.strike(s.lc)).seen).toBe(false);
    s.wc.getFlag = (_m, k) => (k === "mountOf" ? s.lc.id : undefined);
    expect((await s.strike(s.lc)).seen).toBe(true);
  });

  it("the toggle is cleared and the benefit spent even when the roll throws; a failing toggle runs the Strike without it", async () => {
    const s = await setup();
    await expect(withWeAreOneToggle(s.combat, s.lc, { token: s.fc.token }, "strike", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(s.lord.on.size).toBe(0);
    expect((await s.strike(s.lc)).seen).toBe(false);
    const t = await setup();
    t.lord.toggleRollOption = vi.fn(async () => { throw new Error("nope"); });
    const note = vi.fn();
    const run = vi.fn(async () => "success");
    expect(await withWeAreOneToggle(t.combat, t.lc, { token: t.fc.token }, "strike", run, { gmNote: note })).toBe("success");
    expect(run).toHaveBeenCalledOnce();
    expect(note).toHaveBeenCalledOnce();
  });

  it("a feat whose text no longer hashes to the pin is not driven", async () => {
    const s = await setup();
    setWeAreOnePin({ ...PIN, descriptionHash: "00000000000000" });
    expect((await s.strike(s.lc)).seen).toBe(false);
  });

  it("an unpaired creature just runs (no pin read)", async () => {
    const w = world();
    const c = w.add(token("x", 1, 1, lordActor()));
    setWeAreOnePin(null);
    const run = vi.fn(async () => "success");
    expect(await withWeAreOneToggle(w.combat, c, {}, "strike", run)).toBe("success");
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("the companion's effect and the clean-up", () => {
  async function pairedWorld({ synthetic = false } = {}) {
    const w = world();
    const lord = lordActor({ synthetic }); const wolf = wolfActor("wolf-actor", { synthetic });
    const lt = token("lt", 3, 3, lord); const wt = token("wt", 3, 3, wolf);
    w.add(lt); w.add(wt);
    await pairUnited(lt, wt);
    const effects = () => [...wolf.items].filter((i) => i.flags[MODULE]?.[EFFECT_FLAG] === true);
    return { ...w, lord, wolf, lt, wt, effects };
  }

  it("the effect carries the same two rules as the feat, tagged, and is present while paired", async () => {
    const s = await pairedWorld();
    const src = companionEffectSource(PIN);
    expect(src.system.rules).toEqual(WE_ARE_ONE.system.rules.map((r) => (r.uuid ? { ...r, uuid: "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg" } : r)));
    expect(src.flags[MODULE][EFFECT_FLAG]).toBe(true);
    expect(s.effects()).toHaveLength(1);
  });

  it("unpair removes the effect and the flag on both actors", async () => {
    const s = await pairedWorld();
    await unpair(s.lord, s.wolf);
    expect(s.effects()).toHaveLength(0);
    expect(pairOf(s.lord)).toBeNull();
    expect(pairOf(s.wolf)).toBeNull();
  });

  it("unpair clears an unlinked token's synthetic actor even though unsetFlag does not remove there (#3517)", async () => {
    const s = await pairedWorld({ synthetic: true });
    expect(pairOf(s.wolf)).not.toBeNull();
    await unpair(s.lord, s.wolf);
    expect(s.wolf.unsetFlag).toHaveBeenCalled();
    expect(pairOf(s.wolf)).toBeNull();
    expect(pairOf(s.lord)).toBeNull();
  });

  it("deleting the companion's token removes the lord's flag; deleting the lord's token removes the companion's effect and flag", async () => {
    const s = await pairedWorld();
    scene.tokens.splice(scene.tokens.indexOf(s.wt), 1);
    await handleUnitedTokenDeleted(s.wt);
    expect(pairOf(s.lord)).toBeNull();
    expect(s.effects()).toHaveLength(0); // its own actor cleaned too
    const t = await pairedWorld();
    scene.tokens.splice(scene.tokens.indexOf(t.lt), 1);
    await handleUnitedTokenDeleted(t.lt);
    expect(t.effects()).toHaveLength(0);
    expect(pairOf(t.wolf)).toBeNull();
    expect(pairOf(t.lord)).toBeNull();
  });

  it("a half-written pair (only the survivor records the deleted token) is cleaned from the survivor's record", async () => {
    const s = await pairedWorld();
    s.lord.flags[MODULE][UNITED_FLAG] = null;
    scene.tokens.splice(scene.tokens.indexOf(s.lt), 1);
    await handleUnitedTokenDeleted({ id: "lt", parent: scene, actor: null });
    expect(pairOf(s.wolf)).toBeNull();
    expect(s.effects()).toHaveLength(0);
  });

  it("the hooks: deleteToken cleans up on the active GM only", async () => {
    const s = await pairedWorld();
    const handlers = {};
    registerUnitedCompanionHooks({ on: (name, fn) => { handlers[name] = fn; } });
    expect(Object.keys(handlers).sort()).toEqual(["combatStart", "deleteToken"]);
    game.users = { activeGM: { isSelf: false } };
    handlers.deleteToken(s.wt);
    await Promise.resolve();
    expect(s.effects()).toHaveLength(1);
    game.users = { activeGM: { isSelf: true } };
    scene.tokens.splice(scene.tokens.indexOf(s.wt), 1);
    handlers.deleteToken(s.wt);
    await vi.waitFor(() => expect(s.effects()).toHaveLength(0));
  });
});

describe("occupancy: the pair may end in each other's cell, nobody else's", () => {
  const cellsOf = (fps) => fps.map((f) => `${f.gx},${f.gy}`).sort();
  async function crowd({ unitedPair = true, wolfDisposition = 1 } = {}) {
    const w = world();
    const lord = lordActor(); const wolf = wolfActor();
    const lt = token("lt", 3, 3, lord, { disposition: 1 }); const wt = token("wt", 4, 3, wolf, { disposition: wolfDisposition });
    const third = token("third", 5, 3, wolfActor("third-a"), { disposition: -1 });
    const allyThird = token("ally", 6, 3, wolfActor("ally-a"), { disposition: 1 });
    const lc = w.add(lt); const wc = w.add(wt); w.add(third); w.add(allyThird);
    if (unitedPair) await pairUnited(lt, wt);
    return { ...w, lc, wc };
  }

  it("otherCombatantFootprints (landing): the united partner's cell is free, a third creature's and an ally's cell still refused", async () => {
    const s = await crowd();
    expect(cellsOf(otherCombatantFootprints(s.combat, s.lc, G))).toEqual(["5,3", "6,3"]);
    expect(cellsOf(otherCombatantFootprints(s.combat, s.wc, G))).toEqual(["5,3", "6,3"]);
  });

  it("otherCombatantFootprints: a non-united pair is refused as before", async () => {
    const s = await crowd({ unitedPair: false });
    expect(cellsOf(otherCombatantFootprints(s.combat, s.lc, G))).toEqual(["4,3", "5,3", "6,3"]);
  });

  it("hostileFootprints (pathing): an opposed united companion does not wall its partner in; a stranger does", async () => {
    const s = await crowd({ wolfDisposition: -1 });
    expect(cellsOf(hostileFootprints(s.combat, s.lc, G))).toEqual(["5,3"]);
    const plain = await crowd({ unitedPair: false, wolfDisposition: -1 });
    expect(cellsOf(hostileFootprints(plain.combat, plain.lc, G))).toEqual(["4,3", "5,3"]);
  });

  it("reportMoveOverlap: ending in the partner's cell is not an overlap; ending in a third creature's is", async () => {
    const s = await crowd();
    const args = (c) => ({ combat: s.combat, combatant: c, kind: "stride", startCell: { gx: 3, gy: 3 }, goalCell: { gx: 4, gy: 3 }, steps: [], path: [], speedSquares: 6, gridSize: G });
    s.lc.token.x = 4 * G; // onto the companion
    expect(await reportMoveOverlap(args(s.lc))).toBe(false);
    s.lc.token.x = 5 * G; // onto the hostile third
    expect(await reportMoveOverlap(args(s.lc))).toBe(true);
    const plain = await crowd({ unitedPair: false });
    plain.lc.token.x = 4 * G; // a non-united pair is still reported
    expect(await reportMoveOverlap(args(plain.lc))).toBe(true);
  });

  it("trampleParties (carry blockers): an allied united partner is not a blocker, an allied stranger is", async () => {
    const s = await crowd();
    expect(trampleParties(s.combat, s.lc, "lg", G).blockers.map((f) => `${f.gx},${f.gy}`).sort()).toEqual(["6,3"]);
    const plain = await crowd({ unitedPair: false });
    expect(trampleParties(plain.combat, plain.lc, "lg", G).blockers.map((f) => `${f.gx},${f.gy}`).sort()).toEqual(["4,3", "6,3"]);
  });

  it("unitedPartnerIds lists only the partner", async () => {
    const s = await crowd();
    expect(unitedPartnerIds(s.combat, s.lc)).toEqual(["c-wt"]);
    expect(unitedPartnerIds(s.combat, s.wc)).toEqual(["c-lt"]);
    expect(unitedPartnerIds(s.combat, { id: "x", actor: lordActor() })).toEqual([]);
  });
});
