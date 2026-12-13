// #2288: tests added after the mutation sweep (test additions only; the implementation did not change): the guards the first
// sweep found no test pinning.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { preAttackAssist, recordFakeOutDamage } from "../scripts/gunslinger-ally-reactions.mjs";
import { ammoItem, combatOf, gunslinger, installWorld, liveWeapon, mk, scriptedStrike } from "./helpers/ally-reactions-fixture.mjs";

let world;
beforeEach(() => { world = installWorld(); });
afterEach(() => vi.restoreAllMocks());

const bow = () => ({ slug: "shortbow", isRanged: true, system: { range: 2000, ammo: null } });
function irScene({ gunOver = {}, weapon = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) } = {}) {
  const gun = gunslinger({ feats: ["instant-return"], weapons: [weapon], stack: [ammoItem("rounds-flintlock-pistol", 5)], x: 0, ...gunOver });
  const orc = mk({ id: "orc", x: 3, y: 0, disposition: -1, type: "npc", strikes: [scriptedStrike(bow(), { slug: "shortbow", outcome: "failure", total: 10, natural: 4, dc: 18 })] });
  return { gun, orc, combat: combatOf([orc, gun]), strike: gun.actor.system.actions[0] };
}

describe("Instant Return: reactor gates", () => {
  it("a partly loaded multi-chamber firearm is not 'unloaded'", async () => {
    const s = irScene({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1, capacity: 2 }) });
    await rollAndApplyStrike(s.combat, s.orc, s.gun);
    expect(s.strike.variants[0].roll).not.toHaveBeenCalled();
  });
  it("an unconscious Gunslinger, a non-character reactor, and a player with no connected owner are not offered it", async () => {
    const downed = irScene({ gunOver: { conditions: ["unconscious"] } });
    await rollAndApplyStrike(downed.combat, downed.orc, downed.gun);
    expect(downed.strike.variants[0].roll).not.toHaveBeenCalled();
    world = installWorld();
    const npc = irScene();
    npc.gun.actor.type = "npc";
    await rollAndApplyStrike(npc.combat, npc.orc, npc.gun);
    expect(npc.strike.variants[0].roll).not.toHaveBeenCalled();
    world = installWorld();
    const player = irScene({ gunOver: { agent: false } });
    game.users = Object.assign([], { activeGM: { isSelf: true }, get: () => null }); // nobody to ask
    await rollAndApplyStrike(player.combat, player.orc, player.gun); // resolves: no prompt is posted
    expect(player.strike.variants[0].roll).not.toHaveBeenCalled();
    expect(world.chat.some((c) => c.flags?.["pf2e-dungeon-crawl"]?.reactionPrompt)).toBe(false);
  });
  it("the public card tells the table to apply the ammunition's special effects", async () => {
    const s = irScene();
    await rollAndApplyStrike(s.combat, s.orc, s.gun);
    const card = world.chat.map((c) => c.content ?? "").find((c) => c.includes("Instant Return"));
    expect(card).toMatch(/Strikes back\. Apply any special effects of the triggering ammunition\./);
  });
});

function foScene({ aid = {}, orcX = 5 } = {}) {
  const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
  const gun = gunslinger({ feats: ["fake-out"], weapons: [pistol], x: 0, strikeScript: { total: 20, natural: 10, ...aid } });
  const allyStrike = scriptedStrike(bow(), { slug: "shortbow", total: 20, natural: 10, outcome: "success", dc: 15 });
  const ally = mk({ id: "archer", x: 0, y: 3, disposition: 1, type: "npc", strikes: [allyStrike] });
  const orc = mk({ id: "orc", x: orcX, y: 0, disposition: -1, type: "npc" });
  return { gun, pistol, ally, allyStrike, orc, combat: combatOf([ally, gun, orc]), aid: gun.actor.system.actions[0] };
}

describe("Fake Out: the damage memory from a real Strike, end to end", () => {
  it("the Gunslinger's own damaging Strike (through finishDamageBy) earns the +1 on its next Aid roll in the same round", async () => {
    const s = foScene();
    s.combat.turn = 1; // the Gunslinger's own turn
    await rollAndApplyStrike(s.combat, s.gun, s.orc); // hits and damages the orc
    expect(s.orc.applyDamageCalls).toHaveLength(1);
    expect(s.gun.actor.flags.fakeOutDamage).toEqual([{ targetId: "orc", weaponKey: "flintlock-pistol", round: 1, turn: 1 }]);
    s.pistol.subitems.push({ type: "ammo", quantity: 1, system: { baseItem: "x" }, isMagazine: false }); // reloaded
    s.aid.calls.length = 0;
    s.combat.turn = 2; // later in the same round (the Gunslinger acted at turn 1)
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect((s.aid.calls[0].modifiers ?? []).filter((m) => m.type === "circumstance")).toEqual([expect.objectContaining({ modifier: 1 })]);
  });
  it("recording the same enemy and weapon twice keeps one, latest entry", async () => {
    const gun = gunslinger({ feats: ["fake-out"] });
    const t = { kind: "strike", damaged: 3, limb: "flintlock-pistol", attacker: gun, target: { id: "orc" } };
    const combat = combatOf([gun], { round: 2, turn: 0 });
    await recordFakeOutDamage(combat, t);
    combat.round = 3;
    await recordFakeOutDamage(combat, t);
    expect(gun.actor.flags.fakeOutDamage).toEqual([{ targetId: "orc", weaponKey: "flintlock-pistol", round: 3, turn: 0 }]);
  });
  it("without game.pf2e.Modifier the +1 is added to the Aid total by hand (14 + 1 = 15 is a success)", async () => {
    const s = foScene({ aid: { total: 14, natural: 8 } });
    s.gun.actor.flags.fakeOutDamage = [{ targetId: "orc", weaponKey: "flintlock-pistol", round: 1, turn: 1 }];
    s.combat.turn = 0; s.combat.round = 2;
    delete game.pf2e.Modifier;
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    const card = world.chat.map((c) => c.content ?? "").find((c) => c.includes("Fake Out"));
    expect(card).toMatch(/15 against DC 15 \(success\)/);
  });
  it("an ally's attack on the Gunslinger itself is not Aided by it", async () => {
    const s = foScene();
    await rollAndApplyStrike(s.combat, s.ally, s.gun);
    expect(s.aid.calls).toHaveLength(0);
  });
  it("a Gunslinger with no usable Strike for its weapon is not offered it", async () => {
    const s = foScene();
    s.gun.actor.system.actions = [];
    await rollAndApplyStrike(s.combat, s.ally, s.orc);
    expect(s.combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("preAttackAssist keeps the caller's own modifiers beside Fake Out's", () => {
  it("with no Fake Out reactor it returns the caller's modifiers unchanged, a copy; with none it returns {}", async () => {
    const s = foScene();
    s.gun.actor.items = s.gun.actor.items.filter((i) => i.name !== "Fake Out");
    const mine = { modifier: -2, type: "untyped" };
    const out = await preAttackAssist(s.combat, s.ally, s.orc, { modifiers: [mine] });
    expect(out.modifiers).toEqual([mine]);
    expect(out.modifiers).not.toBe(undefined);
    expect(await preAttackAssist(s.combat, s.ally, s.orc, null)).toEqual({});
  });
  it("with a Fake Out reactor the result holds the caller's modifier first, then Fake Out's", async () => {
    const s = foScene({ aid: { total: 26, natural: 12 } });
    const mine = { modifier: -2, type: "untyped" };
    const out = await preAttackAssist(s.combat, s.ally, s.orc, { modifiers: [mine] });
    expect(out.modifiers).toHaveLength(2);
    expect(out.modifiers[0]).toBe(mine);
    expect(out.modifiers[1]).toMatchObject({ slug: "fake-out", modifier: 2, type: "circumstance" });
  });
});

describe("Redirecting Shot: the DC without cover is what the AI policy weighs", () => {
  it("a lesser-cover DC of 27 is reachable on a 20 only once the cover is ignored (6 + 20 = 26 >= 26): it is used", async () => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    const gun = gunslinger({ feats: ["redirecting-shot"], weapons: [pistol], x: 0 });
    const allyStrike = scriptedStrike(bow(), { slug: "shortbow", total: 12, natural: 6, outcome: "failure", dc: 27 });
    const ally = mk({ id: "archer", x: 0, y: 3, disposition: 1, type: "npc", strikes: [allyStrike] });
    const orc = mk({ id: "orc", x: 5, y: 0, disposition: -1, type: "npc", items: [{ type: "effect", slug: "effect-cover", system: { slug: "effect-cover" }, flags: { pf2e: { rulesSelections: { cover: { level: "lesser" } } } } }] });
    world.d20s.push(20);
    await rollAndApplyStrike(combatOf([ally, gun, orc]), ally, orc);
    expect(world.rolls).toContain("1d20");
  });
  it("an unloaded Gunslinger is not even offered the prompt (a player run is not left waiting)", async () => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 });
    const gun = gunslinger({ feats: ["redirecting-shot"], weapons: [pistol], x: 0, agent: false });
    gun.actor.id = "pc-actor";
    gun.actor.testUserPermission = (u, lvl) => lvl === "OWNER" && u.id === "p1";
    const owner = { id: "p1", active: true, isGM: false };
    game.users = Object.assign([owner], { activeGM: { isSelf: true }, get: () => owner });
    game.actors.party.members = [{ id: "pc-actor" }];
    const allyStrike = scriptedStrike(bow(), { slug: "shortbow", total: 12, natural: 6, outcome: "failure", dc: 18 });
    const ally = mk({ id: "archer", x: 0, y: 3, disposition: 1, type: "npc", strikes: [allyStrike] });
    const orc = mk({ id: "orc", x: 5, y: 0, disposition: -1, type: "npc" });
    await rollAndApplyStrike(combatOf([ally, gun, orc]), ally, orc); // would hang on an unanswered prompt
    expect(world.chat.some((c) => c.flags?.["pf2e-dungeon-crawl"]?.reactionPrompt)).toBe(false);
  });
});
