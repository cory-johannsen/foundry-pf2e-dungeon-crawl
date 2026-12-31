// #4459 (live check on 0.134.831): a route set DURING the mover's own turn survived that turn AND the next whole turn. Spec: the route lasts until the mover's turn ends. The store marks a rule
// `seen` only when an updateCombat change makes the mover current, which a route set while it is ALREADY current never sees; so forceRoute now records whether the mover is the current combatant.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createForcedRouteApi } from "../scripts/scratch-forced-route-api.mjs";
import { routeFor, setRoute, clearRoutesOfCombat, noteForcedRouteTurn } from "../scripts/scratch-forced-route.mjs";

const coll = (items) => ({ contents: items });
const mover = { id: "cb-npc", name: "zz npc", actor: { type: "npc", hasPlayerOwner: false } };
const other = { id: "cb-other", name: "zz other", actor: { type: "npc", hasPlayerOwner: false } };
const combatWith = (current) => ({ id: "c1", scene: { name: "zz-scratch run", flags: {} }, combatants: coll([mover, other]), combatant: current });
function api(combat) {
  return createForcedRouteApi({ isGM: () => true, getCombat: () => combat, assertHeld: vi.fn(), isPlayerActor: () => false });
}
const CELLS = [{ col: 2, row: 1 }];
beforeEach(() => clearRoutesOfCombat("c1"));

describe("a route's lifetime follows the mover's turn", () => {
  it("set DURING the mover's own turn: dropped as soon as the turn passes to someone else (not a whole turn later)", () => {
    const combat = combatWith(mover);
    api(combat).forceRoute("c1", "cb-npc", CELLS);
    noteForcedRouteTurn(combatWith(other)); // the turn passes
    expect(routeFor("c1", "cb-npc")).toBeNull();
  });
  it("set BEFORE the mover's turn (someone else is current): kept until the mover's turn has come and gone (unchanged)", () => {
    const a = api(combatWith(other));
    a.forceRoute("c1", "cb-npc", CELLS);
    noteForcedRouteTurn(combatWith(other));
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
    noteForcedRouteTurn(combatWith(mover));
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
    noteForcedRouteTurn(combatWith(other));
    expect(routeFor("c1", "cb-npc")).toBeNull();
  });
  it("set during the mover's own turn and still its turn: kept", () => {
    api(combatWith(mover)).forceRoute("c1", "cb-npc", CELLS);
    noteForcedRouteTurn(combatWith(mover));
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
  });
  it("a replacement made on someone else's turn is not 'seen' (it starts over for the mover's coming turn)", () => {
    api(combatWith(mover)).forceRoute("c1", "cb-npc", CELLS);
    api(combatWith(other)).forceRoute("c1", "cb-npc", CELLS);
    noteForcedRouteTurn(combatWith(other));
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
  });
  it("the store's own setRoute default is unchanged: not seen", () => {
    setRoute("c1", "cb-npc", [{ gx: 1, gy: 1 }]);
    noteForcedRouteTurn(combatWith(other));
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
  });
});
