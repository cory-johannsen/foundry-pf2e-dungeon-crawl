// #2744: the stock pack Rocketeer is offered Rocketing Strafe's slide pistol option. The actor is built from the REAL pf2e 8.7.2 pack
// items (Rocketeer: Slide Pistol weapon + melee, Rounds (Slide Pistol) ammo, Rocketing Strafe), in the live prepared shape (capacity 5
// from the `capacity-5` trait, `isAmmoFor`, an `update` that changes the stack). The decision path is the real one: getPendingAgentTurn
// and applyAgentDecision. The world has no Rocketeer actor to read, so the shape comes from the pf2e source (~53295) and the pack.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, executeReload, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { loadedRounds } from "../scripts/firearm-state.mjs";
import { statBlockRounds, roundsLoaded, STAT_BLOCK_ROUNDS_FLAG } from "../scripts/stat-block-firearm.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, turnState } from "./helpers/feat-execution-fixture.mjs";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8"));
const PACKS = requirePf2eDataDir().packsDir; // version-checked (#1922)
const ROCKETEER = JSON.parse(readFileSync(`${PACKS}/pathfinder-npc-core/engineer/rocketeer.json`, "utf8"));
const packItem = (type, name) => JSON.parse(JSON.stringify(ROCKETEER.items.find((i) => i.type === type && i.name === name)));
const MODULE = "pf2e-dungeon-crawl";

const strafe = () => {
  const entry = FIXTURE.entries.find((e) => e.actor === "Rocketeer" && e.name === "Rocketing Strafe");
  return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
};

/** The pack's Slide Pistol weapon as the prepared actor holds it: capacity 5 (the `capacity-5` trait), no subitems. */
function preparedPistol({ capacity = 5, subitems = [] } = {}) {
  const source = packItem("weapon", "Slide Pistol");
  const weapon = { ...source, id: "w1", slug: "slide-pistol", subitems, system: { ...source.system, ammo: { ...source.system.ammo, capacity } }, flags: {}, isBroken: false };
  // the system's own attach: one round moves from the ammo stack into the weapon's subitems
  weapon.attach = vi.fn(async (ammo) => { weapon.subitems = [...weapon.subitems, { type: "ammo", quantity: 1, system: {} }]; ammo.quantity -= 1; });
  return weapon;
}
/** The pack's Rounds (Slide Pistol) x20 as the prepared actor holds it. */
function roundsStack(pistol, quantity = 20) {
  const source = packItem("ammo", "Rounds (Slide Pistol)");
  const item = { ...source, id: "a1", slug: "rounds-slide-pistol", quantity, isStowed: false, isMagazine: false };
  item.system = { ...source.system, quantity };
  item.isAmmoFor = (w) => w?.system?.ammo?.baseType === source.system.baseItem;
  item.update = vi.fn(async (changes) => { item.quantity = changes["system.quantity"]; item.system.quantity = item.quantity; });
  return item;
}

function pistolStrike() {
  const item = { ...packItem("melee", "Slide Pistol"), id: "m1", slug: "slide-pistol", type: "melee" };
  const strike = makeStrike(item);
  strike.slug = "slide-pistol";
  strike.label = "Slide Pistol";
  for (const variant of strike.variants) variant.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  return strike;
}

class DamageRoll {
  constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = 7; return this; }
  async alter() { return { total: 14 }; }
}

function setup({ weapon = preparedPistol(), withStack = true, stack = 20 } = {}) {
  const foe = makeCombatant({ id: "a", gx: 8, gy: 1, disposition: 1 });
  foe.token.elevation = 0;
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [strafe()], actions: [pistolStrike()] });
  mover.actor.system.movement.speeds = { fly: { value: 30 } };
  const ammo = withStack ? roundsStack(weapon, stack) : null;
  mover.actor.itemTypes.weapon = [weapon];
  mover.actor.itemTypes.ammo = ammo ? [ammo] : [];
  const flags = {};
  mover.actor.getFlag = (_m, key) => flags[key];
  mover.actor.setFlag = vi.fn(async (_m, key, value) => { foundrySetFlag(flags, key, value); });
  const combat = makeCombat(mover, [foe], { picks: [], actionsRemaining: 3, mapIncrement: 0, width: 24 });
  combat.turns = [mover, foe];
  const own = { agentControlled: true };
  mover.getFlag = (_m, key) => own[key];
  combat.combatant = mover;
  return { combat, mover, weapon, ammo, flags };
}

const pick = (combat, p) => { turnState(combat).maneuverPicks = p; };
// A pick only becomes a candidate when the real turn builder offered it, so "offered" = the persisted pick survives into `candidates`.
const PISTOL_PICK = [{ type: "npcMove", slug: "rocketing-strafe:pistol", targetId: "a", rationale: "r" }];
const RELOAD_PICK = [{ type: "feat", slug: "reload:slide-pistol", targetId: null, rationale: "r" }];
const offered = async (combat, picks, test) => {
  turnState(combat).maneuverPicks = picks;
  const turn = await getPendingAgentTurn(combat);
  const found = (turn?.candidates ?? []).some(test);
  turnState(combat).maneuverPicks = null;
  return found;
};
const offersPistol = (combat) => offered(combat, PISTOL_PICK, (c) => JSON.stringify(c).includes("rocketing-strafe:pistol"));
const offersReload = (combat) => offered(combat, RELOAD_PICK, (c) => c.kind === "reload" || c.slug === "reload:slide-pistol");

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
});

describe("the stock Rocketeer's pistol state (#2744)", () => {
  it("the pack weapon has no loaded subitems, which is why it was never offered; the stat-block model reads it as loaded to its prepared capacity", () => {
    const { mover, weapon } = setup();
    expect(loadedRounds(weapon)).toBe(0);
    expect(statBlockRounds(mover.actor, weapon)).toBe(5); // capacity-5 trait (prepared), not the pack source's 1
    expect(roundsLoaded(mover.actor, weapon)).toBe(5);
  });
  it("the capacity is the prepared one: a source-shaped capacity of 1 reads 1", () => {
    const { mover, weapon } = setup({ weapon: preparedPistol({ capacity: 1 }) });
    expect(statBlockRounds(mover.actor, weapon)).toBe(1);
  });
  it("the count is the flag, clamped to 0..capacity", () => {
    const { mover, weapon, flags } = setup();
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 2 };
    expect(statBlockRounds(mover.actor, weapon)).toBe(2);
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 99 };
    expect(statBlockRounds(mover.actor, weapon)).toBe(5);
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: -3 };
    expect(statBlockRounds(mover.actor, weapon)).toBe(0);
  });
  it("a pistol with real subitems (a world Rocketeer loaded through the system) is not a stat-block firearm: its own rounds count", () => {
    const { mover, weapon } = setup({ weapon: preparedPistol({ subitems: [{ type: "ammo", quantity: 2, system: {} }] }) });
    expect(statBlockRounds(mover.actor, weapon)).toBeNull();
    expect(roundsLoaded(mover.actor, weapon)).toBe(2);
  });
  it("no ammunition item in the inventory: not a stat-block firearm (never loaded, as before)", () => {
    const { mover, weapon } = setup({ withStack: false });
    expect(statBlockRounds(mover.actor, weapon)).toBeNull();
    expect(roundsLoaded(mover.actor, weapon)).toBe(0);
  });
  it("an ammo item that does not fit the pistol is not its ammunition: not a stat-block firearm", () => {
    const { mover, weapon, ammo } = setup();
    ammo.isAmmoFor = () => false;
    expect(statBlockRounds(mover.actor, weapon)).toBeNull();
  });
  it("a character's pistol is never a stat-block firearm", () => {
    const { mover, weapon } = setup();
    mover.actor.type = "character";
    expect(statBlockRounds(mover.actor, weapon)).toBeNull();
  });
});

describe("the stock Rocketeer through the real decision path (#2744)", () => {
  const PICK = [{ type: "npcMove", slug: "rocketing-strafe:pistol", targetId: "a", rationale: "r" }];
  const SHOT = "npcMove:ab1:approach:a:pistol";

  it("is offered the pistol option at the start (a loaded pistol) and no Reload (the pistol is full)", async () => {
    const { combat } = setup();
    expect(await offersPistol(combat)).toBe(true);
    expect(await offersReload(combat)).toBe(false);
  });

  it("a shot spends one loaded round from the module's count and none from the ammo stack", async () => {
    const { combat, ammo, flags, weapon, mover } = setup();
    pick(combat, PICK);
    await applyAgentDecision(combat, "npc", SHOT, "r");
    expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: 4 });
    expect(statBlockRounds(mover.actor, weapon)).toBe(4);
    expect(ammo.update).not.toHaveBeenCalled();
    expect(ammo.quantity).toBe(20);
    expect(JSON.stringify(combat.getFlag(MODULE, "agentLog").at(-1))).toContain("1 round spent");
  });

  it("with the last loaded round gone the option is not offered and Reload is; Reload loads one round and takes it off the stack; the option returns", async () => {
    const { combat, ammo, flags, weapon, mover } = setup();
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 1 };
    expect(await offersPistol(combat)).toBe(true);
    pick(combat, PICK);
    await applyAgentDecision(combat, "npc", SHOT, "r");
    expect(statBlockRounds(mover.actor, weapon)).toBe(0);
    turnState(combat).actionsRemaining = 3;
    turnState(combat).maneuverPicks = null;
    expect(await offersPistol(combat)).toBe(false);
    expect(await offersReload(combat)).toBe(true);
    pick(combat, [{ type: "feat", slug: "reload:slide-pistol", targetId: null, rationale: "r" }]);
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", `feat:${weapon.id}`, "r");
    expect(statBlockRounds(mover.actor, weapon)).toBe(1);
    expect(ammo.update).toHaveBeenCalledTimes(1);
    expect(ammo.quantity).toBe(19); // the stack is spent on the reload only
    expect(turnState(combat).actionsRemaining).toBe(2); // reload 1
    turnState(combat).maneuverPicks = null;
    expect(await offersPistol(combat)).toBe(true);
  });

  it("an empty ammo stack: no Reload, no pistol option once the loaded rounds are gone", async () => {
    const { combat, flags } = setup({ stack: 0 });
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 0 };
    expect(await offersPistol(combat)).toBe(false);
    expect(await offersReload(combat)).toBe(false);
  });

  it("a stale Reload (the pistol was filled since the offer) spends nothing", async () => {
    const { combat, ammo, flags, weapon } = setup();
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 4 };
    expect(await offersReload(combat)).toBe(true);
    pick(combat, [{ type: "feat", slug: "reload:slide-pistol", targetId: null, rationale: "r" }]);
    await getPendingAgentTurn(combat);
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 5 };
    await applyAgentDecision(combat, "npc", `feat:${weapon.id}`, "r");
    expect(ammo.update).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("executeReload with a cost that no longer matches the weapon's reload spends nothing (the same guard as a character's Reload)", async () => {
    const { combat, mover, ammo, flags, weapon } = setup();
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 2 };
    weapon.system.reload.value = "2";
    expect(await executeReload(combat, mover, { weaponId: weapon.id, cost: 1 })).toEqual({ performed: false });
    expect(ammo.update).not.toHaveBeenCalled();
    expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: 2 });
    expect(await executeReload(combat, mover, { weaponId: weapon.id, cost: 2 })).toMatchObject({ performed: true });
    expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: 3 });
  });

  it("(1) a stat-block pistol walks full -> five shots -> empty: not offered until Reload", async () => {
    const { combat, weapon, mover } = setup();
    for (let i = 0; i < 5; i++) {
      mover.token.x = 0; // it flew toward the foe last time; each turn starts at the same spot
      mover.token.y = G;
      turnState(combat).actionsRemaining = 3;
      turnState(combat).mapIncrement = 0;
      expect(await offersPistol(combat)).toBe(true);
      turnState(combat).actionsRemaining = 3;
      pick(combat, PICK);
      await applyAgentDecision(combat, "npc", SHOT, "r");
    }
    expect(statBlockRounds(mover.actor, weapon)).toBe(0);
    turnState(combat).actionsRemaining = 3;
    expect(await offersPistol(combat)).toBe(false);
    expect(await offersReload(combat)).toBe(true);
  });

  describe("a world Rocketeer whose pistol carries real subitems (the system's own model)", () => {
    const seen = async (weapon) => { const s = setup({ weapon }); expect(await offersPistol(s.combat)).toBe(true); return s; }; // first sight: the model is recorded

    it("is recorded as real the first time it is seen, and no module count is kept for it", async () => {
      const { flags, mover, weapon } = await seen(preparedPistol({ subitems: [{ type: "ammo", quantity: 2, system: {} }] }));
      expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: "real" });
      expect(statBlockRounds(mover.actor, weapon)).toBeNull();
    });
    it("(2) emptied to 0 subitems it stays empty: not offered and not refilled to the stat-block capacity", async () => {
      const weapon = preparedPistol({ subitems: [{ type: "ammo", quantity: 1, system: {} }] });
      const { combat, mover, ammo } = await seen(weapon);
      weapon.subitems = []; // every round spent through the system
      turnState(combat).actionsRemaining = 3;
      expect(await offersPistol(combat)).toBe(false);
      expect(statBlockRounds(mover.actor, weapon)).toBeNull();
      expect(roundsLoaded(mover.actor, weapon)).toBe(0);
      expect(ammo.update).not.toHaveBeenCalled();
    });
    it("(3) a Reload on it loads a real round through the weapon's own attach, never the stat-block capacity", async () => {
      const weapon = preparedPistol({ subitems: [{ type: "ammo", quantity: 1, system: {} }] });
      const { combat, mover, ammo, flags } = await seen(weapon);
      weapon.subitems = [];
      turnState(combat).actionsRemaining = 3;
      expect(await offersReload(combat)).toBe(true);
      pick(combat, RELOAD_PICK);
      await getPendingAgentTurn(combat);
      await applyAgentDecision(combat, "npc", `feat:${weapon.id}`, "r");
      expect(weapon.attach).toHaveBeenCalledTimes(1);
      expect(loadedRounds(weapon)).toBe(1);
      expect(roundsLoaded(mover.actor, weapon)).toBe(1); // one real round, not 5
      expect(ammo.update).not.toHaveBeenCalled(); // the stack is moved by attach, not by the module's count
      expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: "real" });
      turnState(combat).actionsRemaining = 3;
      expect(await offersPistol(combat)).toBe(true);
    });
    it("a full real pistol is offered no Reload", async () => {
      const { combat } = await seen(preparedPistol({ capacity: 1, subitems: [{ type: "ammo", quantity: 1, system: {} }] }));
      expect(await offersReload(combat)).toBe(false);
    });
  });

  it("a stat-block pistol is recorded as its capacity the first time it is seen", async () => {
    const { combat, flags } = setup();
    await getPendingAgentTurn(combat);
    expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: 5 });
  });
  it("an existing record is never rewritten by a later sighting", async () => {
    const { combat, flags, mover } = setup();
    flags[STAT_BLOCK_ROUNDS_FLAG] = { w1: 2 };
    await getPendingAgentTurn(combat);
    expect(flags[STAT_BLOCK_ROUNDS_FLAG]).toEqual({ w1: 2 });
    expect(mover.actor.setFlag).not.toHaveBeenCalled();
  });
});
