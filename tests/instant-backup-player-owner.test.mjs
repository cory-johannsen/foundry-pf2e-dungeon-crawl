// #2734 remainder: a player Gunslinger's OWN misfire must reach the Instant Backup Use/Decline card. The earlier player test injected `ownersFor`, which bypassed the guard in
// `playerReactionOwners` (`if (!sourceIsAi) return []`): that guard keeps a player from being prompted for another player's action, and the misfire's mover is the player's OWN
// combatant (live shape: a party actor, NOT agentControlled), so the real owner lookup returned [] and resolveReactions skipped the group with no prompt. These tests use the REAL owner lookup
// (no `ownersFor`), a live-shaped non-agentControlled mover, connected owners as game.users, and inject only the prompt itself.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { offerInstantBackup, installInstantBackup } from "../scripts/instant-backup.mjs";
import { liveWeapon, installGlobals } from "./helpers/firearm-fixture.mjs";
import { readFileSync } from "node:fs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/instant-backup-real.json", import.meta.url), "utf8")).feat;
const feat = () => ({ id: "feat1", name: REAL.name, type: REAL.type, system: structuredClone(REAL.system) });
function swappable(slug, over = {}) {
  const w = liveWeapon(slug, over);
  w.update = vi.fn(async (changes) => {
    for (const [key, value] of Object.entries(changes)) if (key.startsWith("system.equipped.")) w.system.equipped = { ...w.system.equipped, [key.split(".")[2]]: value };
  });
  return w;
}

let combat, marks, owner;
const player = (weapons, { agent = false, owned = true } = {}) => {
  const actor = { id: "gsa", type: "character", items: [...weapons, feat()], itemTypes: { weapon: weapons }, testUserPermission: (u, level) => owned && u.id === "u-owner" && level === "OWNER" };
  return { id: "gs", name: "Gunslinger", isDefeated: false, token: { id: "t" }, actor, getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined), parent: { scene: { id: "s1" } } };
};
beforeEach(async () => {
  installGlobals();
  marks = [];
  owner = { id: "u-owner", active: true, isGM: false };
  globalThis.game.users = [owner, { id: "u-gm", active: true, isGM: true }, { id: "u-other", active: true, isGM: false }];
  globalThis.game.settings = { get: () => ({}) }; // the run state (dungeonRuns) is empty: a one-off fight outside a run
  globalThis.game.actors = { party: { members: [{ id: "gsa" }] }, get: () => null };
  combat = { id: "c", round: 2, scene: { id: "s1" }, getFlag: () => ({}) };
  const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs");
  installInstantBackup(Object.freeze({ getReactionUsed: (_c, id, round) => marks.some((m) => m[0] === id && m[1] === round), markReactionUsed: async (_c, id, round) => { marks.push([id, round]); }, resolveReactions }));
});

describe("a player's own misfire reaches the prompt through the real owner lookup", () => {
  it("the owner is prompted and Use swaps the weapons; the non-owner and the GM are not asked", async () => {
    const released = swappable("flintlock-pistol");
    const backup = swappable("longsword", { carryType: "worn", handsHeld: 0 });
    const asked = [];
    const line = await offerInstantBackup(combat, player([released, backup]), released, {
      requestPlayerDecisionFor: async (_cmb, _reactor, owners, { candidates }) => {
        asked.push(owners.map((o) => o.id));
        return { choiceId: candidates[0].id, source: "player" };
      },
    });
    expect(asked).toEqual([["u-owner"]]);
    expect(line).toContain(backup.name);
    expect(backup.system.equipped.carryType).toBe("held");
    expect(marks).toEqual([["gs", 2]]);
  });
  it("Decline leaves the weapons and spends nothing", async () => {
    const released = swappable("flintlock-pistol");
    const backup = swappable("longsword", { carryType: "worn", handsHeld: 0 });
    const line = await offerInstantBackup(combat, player([released, backup]), released, {
      requestPlayerDecisionFor: async () => ({ choiceId: "decline", source: "player" }),
    });
    expect(line).toBeNull();
    expect(backup.update).not.toHaveBeenCalled();
    expect(marks).toEqual([]);
  });
  it("no connected owner: no prompt and no reaction (the unchanged #1386 rule)", async () => {
    owner.active = false;
    const released = swappable("flintlock-pistol");
    const backup = swappable("longsword", { carryType: "worn", handsHeld: 0 });
    const ask = vi.fn(async () => ({ choiceId: "x" }));
    expect(await offerInstantBackup(combat, player([released, backup]), released, { requestPlayerDecisionFor: ask })).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
  it("an actor that is not in the party is never prompted", async () => {
    globalThis.game.actors.party.members = [];
    const released = swappable("flintlock-pistol");
    const backup = swappable("longsword", { carryType: "worn", handsHeld: 0 });
    const ask = vi.fn(async () => ({ choiceId: "x" }));
    expect(await offerInstantBackup(combat, player([released, backup]), released, { requestPlayerDecisionFor: ask })).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("the guard still keeps a player from being prompted for another player's action", () => {
  it("a reaction triggered by a DIFFERENT non-AI mover does not prompt the reactor's owner", async () => {
    const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs");
    const reactor = player([]);
    const otherPlayer = { id: "p2", name: "Other", isDefeated: false, token: { id: "t2" }, actor: { id: "pa2" }, getFlag: () => false };
    const ask = vi.fn(async () => ({ choiceId: "x", source: "player" }));
    const def = { id: "instant-backup", label: "x", kind: "x", policy: () => true };
    await resolveReactions(combat, { trigger: "misfire", mover: otherPlayer, subject: otherPlayer, options: [{ reactor, def, ctx: {} }] }, async () => ({}), { requestPlayerDecisionFor: ask });
    expect(ask).not.toHaveBeenCalled();
  });
  it("even an `ownTrigger` event prompts only when the mover IS the reactor", async () => {
    const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs");
    const reactor = player([]);
    const otherPlayer = { id: "p2", name: "Other", isDefeated: false, token: { id: "t2" }, actor: { id: "pa2" }, getFlag: () => false };
    const ask = vi.fn(async () => ({ choiceId: "x", source: "player" }));
    const def = { id: "instant-backup", label: "x", kind: "x", policy: () => true };
    await resolveReactions(combat, { trigger: "misfire", mover: otherPlayer, subject: otherPlayer, ownTrigger: true, options: [{ reactor, def, ctx: {} }] }, async () => ({}), { requestPlayerDecisionFor: ask });
    expect(ask).not.toHaveBeenCalled();
  });
});
