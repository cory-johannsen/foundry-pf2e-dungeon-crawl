import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { takeSpellControl } from "../scripts/spells-in-play-turn.mjs";
import { recordOf, writeRecord } from "../scripts/spells-in-play.mjs";
import { makeScene } from "./helpers/spells-in-play-scene.mjs";

// #2346: the turn module. Task 2 here: takeSpellControl, the dependency Manipulate Flames takes control through.
const mk = (id, actorUuid, tokenId) => ({ id, name: id, actor: { uuid: actorUuid }, token: { id: tokenId }, isDefeated: false });
const dragon = mk("c1", "Actor.dragon1", "dragonTok");
const goblin = mk("c2", "Actor.gob1", "gobTok");

describe("takeSpellControl", () => {
  it("transfers control to the combatant: its token and actor, this round, until the end of its next turn", async () => {
    const scene = makeScene();
    const combat = { id: "cb", round: 4, turn: 1, scene, turns: [dragon, goblin], combatants: [dragon, goblin] };
    const rec = await takeSpellControl(combat, { id: "token:bz" }, dragon, { takenFromEnemy: true });
    expect(rec).toMatchObject({ sourceId: "token:bz", controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", sustainedRound: 4, until: { round: 5, turn: 1 }, takenFromEnemy: true });
    expect(recordOf(scene, "token:bz")).toEqual(rec);
  });
  it("an unknown or missing flag counts as not taken from an enemy", async () => {
    const scene = makeScene();
    const combat = { id: "cb", round: 2, turn: 0, scene, turns: [dragon], combatants: [dragon] };
    expect((await takeSpellControl(combat, { id: "token:bz" }, dragon)).takenFromEnemy).toBe(false);
  });
});
