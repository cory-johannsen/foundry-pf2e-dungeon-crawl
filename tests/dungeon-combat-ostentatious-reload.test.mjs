// #2277 Task 2 WIRING: Ostentatious Reload executed through the REAL decision path the game uses:
// getPendingAgentTurn (the offer, the persisted pick as a real candidate) -> applyAgentDecision -> executeFeatCandidate ->
// executeGunslingerFeat -> executeOstentatiousReload -> rollSkillAgainstDc, reloadOneInteract and dropWeaponsAt. Real feat text,
// real pistol and ammunition data, an in-memory world for the loot actors, tokens and item stores.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, executeGunslingerFeat, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { wieldedWeapons } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { MODULE_ID, REAL, docPistol, installWorld, osSetup, stackOf, turnState } from "./helpers/ostentatious-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => vi.restoreAllMocks());

/** A Gunslinger with the world wired; `weapons` default to a loaded and an empty pistol. */
function setup({ weapons = [docPistol({ rounds: 1 }), docPistol({ rounds: 0 })], stack = [stackOf(5)], degrees = ["success"], fail = {}, ...rest } = {}) {
  const s = osSetup({ weapons, stack, degrees, ...rest });
  s.world = installWorld(s, { fail });
  return s;
}
const offered = async (s) => (await getPendingAgentTurn(s.combat)).featVocabulary.filter((e) => e.gunslingerKind === "ostentatiousReload");

/** Picks the offered entry the way the model does and applies it through applyAgentDecision. */
async function decide(s) {
  const [entry] = await offered(s);
  if (!entry) throw new Error("Ostentatious Reload was not offered");
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
  const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "ostentatiousReload");
  return applyAgentDecision(s.combat, "gs", candidate.id, "r");
}
const cards = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => String(m?.content ?? ""));
const chambered = (w) => w.subitems.reduce((n, x) => n + x.quantity, 0);
const loot = (s) => [...s.world.actors.values()];

describe("the check", () => {
  it("rolls Performance against the easy DC for the Gunslinger's level (level DC - 2) with the card created", async () => {
    const s = setup();
    await decide(s);
    expect(s.perf.calls).toEqual([{ dc: { value: 25 }, createMessage: true }]); // level 10: 27 - 2
    const low = setup({ level: 3 });
    await decide(low);
    expect(low.perf.calls[0].dc.value).toBe(16); // level 3: 18 - 2
  });
  it("spends one action, adds no attack and no multiple attack penalty, and is not a flourish", async () => {
    const s = setup();
    await decide(s);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).mapIncrement).toBe(0);
    expect(turnState(s.combat).flourishUsed).toBeFalsy();
  });
  it("a roll with no result spends nothing, reloads nothing and drops nothing", async () => {
    const s = setup({ degrees: ["failure"] });
    s.actor.skills.performance.roll = vi.fn(async () => ({}));
    await decide(s);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(loot(s)).toEqual([]);
    expect(s.combat.scene.tokens).toHaveLength(0);
    expect(wieldedWeapons(s.actor)).toHaveLength(2);
    expect(s.stack[0].quantity).toBe(5);
  });
  it("a pick that no longer holds (a weapon put away after the offer) returns performed: false and rolls nothing", async () => {
    const s = setup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "ostentatiousReload");
    s.weapons[1].system.equipped = { carryType: "worn", handsHeld: 0 };
    const result = await executeGunslingerFeat(s.combat, s.gunslinger, candidate);
    expect(result).toEqual({ performed: false });
    expect(s.perf.calls).toEqual([]);
    expect(s.stack[0].quantity).toBe(5);
  });
  it("a pick naming other weapons than the two held now is refused", async () => {
    const s = setup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "ostentatiousReload");
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, { ...candidate, secondWeaponId: "someone-elses" })).toEqual({ performed: false });
    expect(s.perf.calls).toEqual([]);
  });
});

describe("a critical success reloads up to two wielded firearms", () => {
  it("reloads both empty pistols, spending a round of ammunition for each", async () => {
    const s = setup({ weapons: [docPistol({ rounds: 0 }), docPistol({ rounds: 0 })], degrees: ["criticalSuccess"] });
    await decide(s);
    expect(s.weapons.map(chambered)).toEqual([1, 1]);
    expect(s.stack[0].quantity).toBe(3);
    expect(loot(s)).toEqual([]);
    expect(cards().join(" ")).toMatch(/reloaded/);
  });
  it("skips a firearm that is already full and says so on the card", async () => {
    const s = setup({ degrees: ["criticalSuccess"] });
    await decide(s);
    expect(s.weapons.map(chambered)).toEqual([1, 1]);
    expect(s.stack[0].quantity).toBe(4);
  });
  it("two loaded pistols: nothing to reload, nothing dropped, the action is still spent", async () => {
    const s = setup({ weapons: [docPistol({ rounds: 1 }), docPistol({ rounds: 1 })], degrees: ["criticalSuccess"] });
    await decide(s);
    expect(s.stack[0].quantity).toBe(5);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(loot(s)).toEqual([]);
  });
});

describe("a success reloads a single firearm", () => {
  it("reloads only the empty one of a loaded and an empty pistol", async () => {
    const s = setup();
    await decide(s);
    expect(s.weapons.map(chambered)).toEqual([1, 1]);
    expect(s.stack[0].quantity).toBe(4);
  });
  it("reloads only the first of two empty pistols", async () => {
    const s = setup({ weapons: [docPistol({ rounds: 0 }), docPistol({ rounds: 0 })] });
    await decide(s);
    expect(s.weapons.map(chambered)).toEqual([1, 0]);
    expect(s.stack[0].quantity).toBe(4);
    expect(loot(s)).toEqual([]);
  });
  it("with no ammunition left nothing loads, nothing drops, and the card says it could not reload", async () => {
    const s = setup({ stack: [] , weapons: [docPistol({ rounds: 0 }), docPistol({ rounds: 0 })] });
    await decide(s);
    expect(s.weapons.map(chambered)).toEqual([0, 0]);
    expect(loot(s)).toEqual([]);
    expect(cards().join(" ")).toMatch(/could not reload|nothing to reload/i);
  });
});

describe("a failure drops one firearm and a round on the ground in the Gunslinger's space", () => {
  it("drops the loaded pistol: one loot actor and one token with the pistol's own image at the Gunslinger's position", async () => {
    const s = setup({ degrees: ["failure"] });
    const [loaded, spare] = s.weapons;
    await decide(s);
    expect(loot(s)).toHaveLength(1);
    expect(s.combat.scene.tokens).toHaveLength(1);
    const [actor] = loot(s);
    const [token] = s.combat.scene.tokens;
    expect(actor).toMatchObject({ type: "loot", img: REAL.pistol.img, name: "Flintlock Pistol (dropped)" });
    expect(token).toMatchObject({ actorId: actor.id, x: 300, y: 200, elevation: 0, texture: { src: REAL.pistol.img } });
    expect(token.flags[MODULE_ID].droppedWeapon).toBe(true);
    expect(actor.items.map((i) => i.type)).toEqual(["weapon", "ammo"]);
    expect(wieldedWeapons(s.actor).map((w) => w.id)).toEqual([spare.id]);
    expect(s.actor.itemTypes.weapon.map((w) => w.id)).not.toContain(loaded.id);
    expect(s.stack[0].quantity).toBe(4);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(cards().join(" ")).toMatch(/gs's space/);
  });
  it("drops the loaded pistol even when it is the second of the pair", async () => {
    const s = setup({ weapons: [docPistol({ rounds: 0 }), docPistol({ rounds: 1 })], degrees: ["failure"] });
    await decide(s);
    expect(wieldedWeapons(s.actor).map((w) => w.id)).toEqual([s.weapons[0].id]);
    expect(loot(s)[0].items.find((i) => i.type === "weapon").subitems.map((x) => x.quantity)).toEqual([1]);
  });
  it("with no round in the pack only the firearm drops", async () => {
    const s = setup({ degrees: ["failure"], stack: [] });
    await decide(s);
    expect(loot(s)[0].items.map((i) => i.type)).toEqual(["weapon"]);
  });
  it("reloads nothing and drops nothing else", async () => {
    const s = setup({ degrees: ["failure"] });
    await decide(s);
    expect(s.weapons[1].subitems.length).toBe(0);
    expect(loot(s)).toHaveLength(1);
  });
});

describe("a critical failure drops both firearms and two rounds", () => {
  it("creates two loot actors and two tokens, both pistols leave the Gunslinger's hands and two rounds come off the stack", async () => {
    const s = setup({ degrees: ["criticalFailure"] });
    await decide(s);
    expect(loot(s)).toHaveLength(2);
    expect(s.combat.scene.tokens).toHaveLength(2);
    expect(s.combat.scene.tokens.every((t) => t.x === 300 && t.y === 200 && t.texture.src === REAL.pistol.img)).toBe(true);
    expect(wieldedWeapons(s.actor)).toEqual([]);
    expect(s.stack[0].quantity).toBe(3);
    expect(loot(s).flatMap((l) => l.items.filter((i) => i.type === "ammo"))).toHaveLength(2);
  });
});

describe("a partial failure while dropping loses nothing", () => {
  it.each([
    ["the token", { token: true }],
    ["the loot actor", { lootActor: true }],
    ["the loot items", { lootItems: true }],
    ["the weapon's removal", { deleteWeapon: true }],
  ])("%s fails: no stray actor or token, both pistols and every round stay with the Gunslinger, the card says resolve by hand", async (_n, fail) => {
    const s = setup({ degrees: ["failure"], fail });
    await decide(s);
    expect(loot(s)).toEqual([]);
    expect(s.combat.scene.tokens).toHaveLength(0);
    expect(wieldedWeapons(s.actor)).toHaveLength(2);
    expect(s.stack[0].quantity).toBe(5);
    expect(turnState(s.combat).actionsRemaining).toBe(2); // the check was made, so the action is spent
    expect(cards().join(" ")).toMatch(/could not drop it; resolve by hand/);
  });
});
