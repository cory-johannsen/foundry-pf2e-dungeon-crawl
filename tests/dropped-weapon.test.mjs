// #2277 Task 2: the pure builders and choosers of the dropped-weapon loot token (dropPlan, the actor data, the token source) and
// the Foundry-touching dropWeaponsAt over an in-memory world (a loot actor, a token and the item moves, with a rollback at each step).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildDroppedWeaponActorData, dropPlan, dropWeaponsAt, droppedTokenSource, isDroppedWeaponToken } from "../scripts/dropped-weapon.mjs";
import { wieldedWeapons } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { MODULE_ID, REAL, docPistol, installWorld, liveWeapon, osSetup, stackOf } from "./helpers/ostentatious-fixture.mjs";

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

describe("dropPlan (pure)", () => {
  const loaded = () => docPistol({ rounds: 1 });
  const empty = () => docPistol({ rounds: 0 });
  it("a critical success reloads every wielded firearm that can be reloaded, up to two, and drops nothing", () => {
    const [a, b] = [empty(), empty()];
    expect(dropPlan("criticalSuccess", [a, b])).toEqual({ reload: [a.id, b.id], drop: [] });
    expect(dropPlan("criticalSuccess", [loaded(), b])).toEqual({ reload: [b.id], drop: [] });
    const full = [loaded(), loaded()];
    expect(dropPlan("criticalSuccess", full)).toEqual({ reload: [], drop: [] });
    expect(dropPlan("criticalSuccess", [a, b], { canReload: (w) => w.id === a.id })).toEqual({ reload: [a.id], drop: [] });
  });
  it("a success reloads one firearm: the one with the fewest rounds, then the first", () => {
    const [a, b] = [empty(), empty()];
    expect(dropPlan("success", [a, b])).toEqual({ reload: [a.id], drop: [] });
    const half = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1, capacity: 2 });
    const none = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0, capacity: 2 });
    expect(dropPlan("success", [half, none]).reload).toEqual([none.id]);
    expect(dropPlan("success", [none, half]).reload).toEqual([none.id]);
    expect(dropPlan("success", [loaded(), loaded()])).toEqual({ reload: [], drop: [] });
    expect(dropPlan("success", [a, b], { canReload: (w) => w.id === b.id }).reload).toEqual([b.id]);
  });
  it("a failure drops one firearm and one round: the loaded one, else the first", () => {
    const [l, e] = [loaded(), empty()];
    expect(dropPlan("failure", [l, e])).toEqual({ reload: [], drop: [{ weaponId: l.id, rounds: 1 }] });
    expect(dropPlan("failure", [e, l])).toEqual({ reload: [], drop: [{ weaponId: l.id, rounds: 1 }] });
    const [l2, l3] = [loaded(), loaded()];
    expect(dropPlan("failure", [l2, l3]).drop).toEqual([{ weaponId: l2.id, rounds: 1 }]);
    const [e2, e3] = [empty(), empty()];
    expect(dropPlan("failure", [e2, e3]).drop).toEqual([{ weaponId: e2.id, rounds: 1 }]);
  });
  it("a critical failure drops both firearms and a round for each", () => {
    const [l, e] = [loaded(), empty()];
    expect(dropPlan("criticalFailure", [l, e])).toEqual({ reload: [], drop: [{ weaponId: l.id, rounds: 1 }, { weaponId: e.id, rounds: 1 }] });
  });
  it("an unknown degree or a malformed pair plans nothing", () => {
    expect(dropPlan("weird", [loaded(), empty()])).toEqual({ reload: [], drop: [] });
    expect(dropPlan("failure", null)).toEqual({ reload: [], drop: [] });
    expect(dropPlan("failure", [loaded()])).toEqual({ reload: [], drop: [] });
  });
});

describe("buildDroppedWeaponActorData and droppedTokenSource (pure)", () => {
  const weapon = () => docPistol({ rounds: 1 });
  it("is a PF2e loot actor showing the weapon's own image, players owning it, flagged with where it came from", () => {
    const w = weapon();
    const data = buildDroppedWeaponActorData(w, { ownerActorId: "gs" });
    expect(data).toMatchObject({ name: `${w.name} (dropped)`, type: "loot", img: REAL.pistol.img, ownership: { default: 3 } });
    expect(data.prototypeToken).toEqual({ name: w.name, texture: { src: REAL.pistol.img }, disposition: 0, width: 1, height: 1, actorLink: true });
    expect(data.flags[MODULE_ID].droppedWeapon).toEqual({ ownerActorId: "gs", weaponId: w.id, weaponSlug: "flintlock-pistol" });
  });
  it("falls back to a stock icon when the weapon has no image", () => {
    const w = weapon();
    w.img = undefined;
    expect(buildDroppedWeaponActorData(w, { ownerActorId: "gs" }).img).toBe("icons/svg/item-bag.svg");
  });
  it("the token source sits at the position with the weapon's image, linked, neutral, and carries the droppedWeapon token flag", () => {
    const w = weapon();
    const src = droppedTokenSource("loot1", w, { x: 300, y: 200, elevation: 5, level: "lvl1" });
    expect(src).toMatchObject({ name: `${w.name} (dropped)`, actorId: "loot1", actorLink: true, x: 300, y: 200, elevation: 5, level: "lvl1", width: 1, height: 1, disposition: 0, texture: { src: REAL.pistol.img } });
    expect(src.flags[MODULE_ID].droppedWeapon).toBe(true);
    expect(droppedTokenSource("loot1", w, { x: 1, y: 2 })).not.toHaveProperty("level");
  });
  it("isDroppedWeaponToken reads the token flag the plain way and through getFlag", () => {
    expect(isDroppedWeaponToken({ flags: { [MODULE_ID]: { droppedWeapon: true } } })).toBe(true);
    expect(isDroppedWeaponToken({ getFlag: (m, k) => m === MODULE_ID && k === "droppedWeapon" })).toBe(true);
    expect(isDroppedWeaponToken({ flags: { [MODULE_ID]: { coverItem: true } } })).toBe(false);
    expect(isDroppedWeaponToken({ flags: { [MODULE_ID]: { droppedWeapon: { ownerActorId: "gs" } } } })).toBe(false); // the actor's object flag is not the token flag
    expect(isDroppedWeaponToken(null)).toBe(false);
  });
});

describe("dropWeaponsAt over an in-memory world", () => {
  const setup = (over = {}, fail = {}) => {
    const s = osSetup({ weapons: [docPistol({ rounds: 1 }), docPistol({ rounds: 0 })], stack: [stackOf(5)], ...over });
    const world = installWorld(s, { fail });
    return { s, world };
  };
  const lootOf = (world) => [...world.actors.values()];

  it("drops one firearm and a round: one loot actor and one token in the Gunslinger's space, the weapon and the round on the actor", async () => {
    const { s, world } = setup();
    const [loaded] = s.weapons;
    const out = await dropWeaponsAt(s.combat, s.gunslinger, [{ weaponId: loaded.id, rounds: 1 }]);
    expect(out.notes).toEqual([]);
    expect(out.dropped).toHaveLength(1);
    expect(lootOf(world)).toHaveLength(1);
    const [loot] = lootOf(world);
    expect(loot).toMatchObject({ type: "loot", img: REAL.pistol.img });
    expect(loot.items.map((i) => [i.type, i.name])).toEqual([["weapon", "Flintlock Pistol"], ["ammo", "Flintlock Pistol Rounds"]]);
    expect(loot.items.find((i) => i.type === "ammo").quantity).toBe(1);
    expect(loot.items.find((i) => i.type === "weapon").subitems.map((x) => x.quantity)).toEqual([1]); // its chambered round goes with it
    expect(s.combat.scene.tokens).toHaveLength(1);
    const [token] = s.combat.scene.tokens;
    expect(token).toMatchObject({ actorId: loot.id, x: 300, y: 200, elevation: 0, texture: { src: REAL.pistol.img } });
    expect(token.flags[MODULE_ID].droppedWeapon).toBe(true);
    expect(s.actor.itemTypes.weapon.map((w) => w.id)).not.toContain(loaded.id);
    expect(wieldedWeapons(s.actor)).toHaveLength(1);
    expect(s.stack[0].quantity).toBe(4);
  });
  it("the dropped weapon is no longer wielded and is stored worn with no hands on the loot actor", async () => {
    const { s, world } = setup();
    await dropWeaponsAt(s.combat, s.gunslinger, [{ weaponId: s.weapons[0].id, rounds: 0 }]);
    const [loot] = lootOf(world);
    const w = loot.items.find((i) => i.type === "weapon");
    expect(w.system.equipped).toEqual({ carryType: "worn", handsHeld: 0 });
    expect(w.system.containerId).toBeNull();
    expect(wieldedWeapons(loot)).toEqual([]);
  });
  it("a critical failure drops both with one round each: two actors, two tokens, two rounds off a stack of five", async () => {
    const { s, world } = setup();
    const out = await dropWeaponsAt(s.combat, s.gunslinger, s.weapons.map((w) => ({ weaponId: w.id, rounds: 1 })));
    expect(out.dropped).toHaveLength(2);
    expect(lootOf(world)).toHaveLength(2);
    expect(s.combat.scene.tokens).toHaveLength(2);
    expect(wieldedWeapons(s.actor)).toEqual([]);
    expect(s.stack[0].quantity).toBe(3);
    expect(lootOf(world).every((l) => l.items.filter((i) => i.type === "ammo").length === 1)).toBe(true);
  });
  it("a stack of exactly one round is deleted rather than set to zero, and a second round with none left is simply not dropped", async () => {
    const { s, world } = setup({ stack: [stackOf(1)] });
    const out = await dropWeaponsAt(s.combat, s.gunslinger, s.weapons.map((w) => ({ weaponId: w.id, rounds: 1 })));
    expect(out.dropped).toHaveLength(2);
    expect(s.actor.itemTypes.ammo).toEqual([]);
    const rounds = lootOf(world).flatMap((l) => l.items.filter((i) => i.type === "ammo"));
    expect(rounds).toHaveLength(1);
  });
  it("a missing round drops none: the weapon still drops and the note says so", async () => {
    const { s, world } = setup({ stack: [] });
    const out = await dropWeaponsAt(s.combat, s.gunslinger, [{ weaponId: s.weapons[0].id, rounds: 1 }]);
    expect(out.dropped).toHaveLength(1);
    expect(lootOf(world)[0].items.map((i) => i.type)).toEqual(["weapon"]);
    expect(out.notes.join(" ")).toMatch(/no round|no ammunition/i);
  });
  it("a weapon that is no longer wielded is skipped with nothing created", async () => {
    const { s, world } = setup();
    const out = await dropWeaponsAt(s.combat, s.gunslinger, [{ weaponId: "gone", rounds: 1 }]);
    expect(out.dropped).toEqual([]);
    expect(lootOf(world)).toEqual([]);
    expect(s.combat.scene.tokens).toHaveLength(0);
  });

  describe("a failure at any step rolls back what was created and lets nothing be lost", () => {
    const untouched = (s, world, originalStack) => {
      expect(lootOf(world)).toEqual([]);
      expect(s.combat.scene.tokens).toHaveLength(0);
      expect(s.actor.itemTypes.weapon.map((w) => w.id)).toEqual(s.weapons.map((w) => w.id));
      expect(s.stack[0].quantity).toBe(originalStack);
      expect(wieldedWeapons(s.actor)).toHaveLength(2);
    };
    it.each([
      ["the loot actor cannot be created", { lootActor: true }],
      ["the token cannot be created", { token: true }],
      ["the loot items cannot be created", { lootItems: true }],
      ["the round stack cannot be decremented", { updateRound: true }],
      ["the weapon cannot be deleted from the Gunslinger", { deleteWeapon: true }],
    ])("%s", async (_name, fail) => {
      const { s, world } = setup({}, fail);
      const out = await dropWeaponsAt(s.combat, s.gunslinger, [{ weaponId: s.weapons[0].id, rounds: 1 }]);
      expect(out.dropped).toEqual([]);
      expect(out.notes.join(" ")).toMatch(/could not drop/i);
      untouched(s, world, 5);
    });
    it("the round stack of one cannot be deleted: the weapon stays, the stack stays", async () => {
      const { s, world } = setup({ stack: [stackOf(1)] }, { deleteRound: true });
      const out = await dropWeaponsAt(s.combat, s.gunslinger, [{ weaponId: s.weapons[0].id, rounds: 1 }]);
      expect(out.dropped).toEqual([]);
      untouched(s, world, 1);
    });
    it("the second drop failing leaves the first drop in place and the second undone", async () => {
      const { s, world } = setup();
      const real = s.combat.scene.createEmbeddedDocuments.getMockImplementation();
      let calls = 0;
      s.combat.scene.createEmbeddedDocuments.mockImplementation(async (...args) => {
        if (++calls === 2) throw new Error("injected: the second token failed");
        return real(...args);
      });
      const out = await dropWeaponsAt(s.combat, s.gunslinger, s.weapons.map((w) => ({ weaponId: w.id, rounds: 1 })));
      expect(out.dropped).toHaveLength(1);
      expect(out.notes.join(" ")).toMatch(/could not drop/i);
      expect(lootOf(world)).toHaveLength(1);
      expect(s.combat.scene.tokens).toHaveLength(1);
      expect(wieldedWeapons(s.actor)).toHaveLength(1);
      expect(s.stack[0].quantity).toBe(4);
    });
  });
});
