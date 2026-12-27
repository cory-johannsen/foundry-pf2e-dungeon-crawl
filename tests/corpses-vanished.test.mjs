/**
 * #1938: a body that vanished (Crimson Shroud, #1747: "her body vanishes, leaving behind only her gear") is no corpse any ability can use.
 * Live shapes: the token flag `pf2e-dungeon-crawl.vanished` is the boolean true that `vanishOnDefeat` writes with `token.setFlag` and
 * `token.getFlag(module, "vanished")` reads back; the corpse record is the object `writeCorpseRecord` stores under the `corpse` flag (a number
 * `diedAtWorldTime`, `traits` an Array); a loot actor's `items` is an Array here and `inventory.coins` a plain record.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { isVanished, corpsesNear } from "../scripts/corpses.mjs";
import { isCorpseUsable, isRemovableCorpse } from "../scripts/corpse-cleanup.mjs";

const MODULE = "pf2e-dungeon-crawl";
const { entries: SLICE } = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8"));
const consumeFlesh = () => structuredClone(SLICE.find((e) => e.actor === "Ghoul" && e.name === "Consume Flesh").item);

const rec = (extra = {}) => ({ diedAtWorldTime: 0, x: 0, y: 0, traits: [], consumedBy: [], ...extra });
const tok = (id, record, { vanished = false, actor = null, x = 100 } = {}) => ({
  id, x, y: 0, actor,
  getFlag: (m, k) => (m !== MODULE ? undefined : k === "corpse" ? record : k === "vanished" && vanished ? true : undefined),
});
const lootActor = (items = []) => ({ id: "loot1", type: "loot", items, inventory: { coins: { pp: 0, gp: 0, sp: 0, cp: 0 } } });
const living = (id = "g1") => ({ id, uuid: `Scene.s.Token.${id}`, actor: { uuid: `Actor.${id}`, items: [consumeFlesh()] } });
const from = { x: 0, y: 0 };
const base = { adjacent: true, maxAgeSeconds: 3600, now: 10 };
const ids = (list) => list.map((c) => c.tokenId);

describe("isVanished", () => {
  it("is true only for the token flag vanished === true", () => {
    expect(isVanished(tok("a", rec(), { vanished: true }))).toBe(true);
    expect(isVanished(tok("a", rec()))).toBe(false);
    expect(isVanished({ getFlag: () => "yes" })).toBe(false);
    expect(isVanished({ getFlag: () => 1 })).toBe(false);
  });
  it("never throws: no token, no getFlag, a throwing getFlag", () => {
    expect(isVanished(null)).toBe(false);
    expect(isVanished(undefined)).toBe(false);
    expect(isVanished({})).toBe(false);
    expect(isVanished({ getFlag: () => { throw new Error("boom"); } })).toBe(false);
  });
});

describe("corpsesNear skips a vanished body (every picker reads it)", () => {
  it("returns the unvanished corpse and not the vanished one", () => {
    const tokens = [tok("kept", rec()), tok("gone", rec(), { vanished: true })];
    expect(ids(corpsesNear(tokens, from, base))).toEqual(["kept"]);
  });
  it("whatever the filters: allowNonFlesh, sameSpace, a size or trait filter, a PC record", () => {
    const gone = tok("gone", rec({ size: "med", traits: ["undead"] }), { vanished: true, x: 0 });
    expect(corpsesNear([gone], from, { ...base, allowNonFlesh: true })).toEqual([]);
    expect(corpsesNear([gone], from, { ...base, sameSpace: true, allowNonFlesh: true, minSize: "sm", requireTraits: ["undead"] })).toEqual([]);
    const pc = tok("pcgone", rec({ pc: true }), { vanished: true });
    expect(corpsesNear([pc], from, { ...base, includePcs: true })).toEqual([]);
  });
  it("destroyed and husk records behave as before, and a token with no vanished flag is unchanged", () => {
    const tokens = [tok("d", rec({ destroyed: true })), tok("h", rec({ husk: true })), tok("ok", rec())];
    expect(ids(corpsesNear(tokens, from, base))).toEqual(["ok"]);
    expect(ids(corpsesNear([tok("ok", rec())], from, { ...base, allowNonFlesh: true }))).toEqual(["ok"]);
  });
});

describe("isCorpseUsable and isRemovableCorpse", () => {
  const now = 10;
  it("a vanished body is not usable though a living Consume Flesh creature is in reach; an ordinary one is", () => {
    expect(isCorpseUsable(tok("c1", rec()), [living()], now)).toBe(true);
    expect(isCorpseUsable(tok("c1", rec(), { vanished: true }), [living()], now)).toBe(false);
  });
  it("a vanished token with its gear still on it is not removed; with empty loot it is", () => {
    const withGear = tok("c1", rec(), { vanished: true, actor: lootActor([{ type: "weapon" }]) });
    const emptied = tok("c1", rec(), { vanished: true, actor: lootActor() });
    expect(isRemovableCorpse(withGear, [living()], now)).toBe(false);
    expect(isRemovableCorpse(emptied, [living()], now)).toBe(true);
  });
  it("an emptied ordinary corpse that something can still eat stays, as before", () => {
    expect(isRemovableCorpse(tok("c1", rec(), { actor: lootActor() }), [living()], now)).toBe(false);
  });
  it("a PC record is never removed, vanished or not", () => {
    expect(isRemovableCorpse(tok("c1", rec({ pc: true }), { vanished: true, actor: lootActor() }), [living()], now)).toBe(false);
  });
});
