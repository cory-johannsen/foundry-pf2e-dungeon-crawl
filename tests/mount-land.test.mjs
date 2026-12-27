import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { landMountFor, executeLandMount, airborneMountOf, LAND_MOUNT_POSTURE } from "../scripts/mount-land.mjs";
import { groundMountsAtEndOfTurn, FLY_ENDS_ON_SURFACE_FLAG } from "../scripts/mount-fall.mjs";
import { FLEW_FLAG, landToken, executeHoverOrLand } from "../scripts/flyer-fall.mjs";
import { buildMovementCandidates, extraActionPermits } from "../scripts/agent-candidates.mjs";
import { publicActionLabel } from "../scripts/agent-action-display.mjs";
import { resetCatFallDriftWarning } from "../scripts/cat-fall.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #3643: the owner's AI lands its rank-5 Marvelous Mount. Live shapes: the owner is an NPC combatant (actor.type "npc", an unlinked token); the mount is a
// minion combatant (flag minionOf = the owner's combatant id, mountOf while ridden), its actor carries the flag flyEndsOnSurface, token elevation is a number of feet.
const MOD = "pf2e-dungeon-crawl";
const G = 100;

function mountOf({ elevation = 10, id = "m1", flagged = true, defeated = false, hp = 40, flew = false } = {}) {
  const store = { walkOnWater: true, ...(flagged ? { [FLY_ENDS_ON_SURFACE_FLAG]: true } : {}), ...(flew ? { [FLEW_FLAG]: { round: 3, turn: 1 } } : {}) };
  const actor = {
    id: `${id}-actor`, name: "Phantom Steed", type: "npc", isToken: true, system: { attributes: { hp: { value: hp } }, movement: { speeds: { land: { value: 60 }, fly: { value: 60 } } } },
    items: [], itemTypes: { effect: [], action: [] },
    getFlag: (scope, key) => (scope === MOD ? store[key] : undefined), setFlag: vi.fn(async (scope, key, v) => { store[key] = v; }), unsetFlag: vi.fn(async () => {}),
  };
  const token = { id: `t-${id}`, x: 400, y: 400, width: 2, height: 2, elevation, actor, update: vi.fn(async function (change) { Object.assign(this, change); }) };
  const flags = { minionOf: "owner1", mountOf: "owner1" };
  return { id, name: "Phantom Steed", isDefeated: defeated, actor, token, getFlag: (scope, key) => (scope === MOD ? flags[key] : undefined) };
}
function ownerOf({ type = "npc", elevation = 0 } = {}) {
  const actor = { id: "owner-actor", name: "Graveknight", type, getFlag: () => undefined, setFlag: vi.fn() };
  return { id: "owner1", name: "Graveknight", actor, token: { id: "t-owner", elevation, actor, update: vi.fn(async function (c) { Object.assign(this, c); }) }, getFlag: () => undefined };
}
const world = (mounts, owner = ownerOf()) => ({ owner, combat: { id: "c1", round: 3, turn: 1, scene: { id: "s1", grid: { size: G, distance: 5 } }, combatants: [owner, ...mounts] } });
beforeEach(() => { resetCatFallDriftWarning(); vi.spyOn(console, "warn").mockImplementation(() => {}); });

describe("landMountFor", () => {
  it("offers the one-action candidate for an NPC owner whose flagged mount is airborne", () => {
    const { owner, combat } = world([mountOf()]);
    expect(landMountFor(combat, owner, { actionsRemaining: 3 })).toMatchObject({ id: "fly:land-mount", type: "stride", posture: "landMount", targetId: null, cost: 1 });
    expect(LAND_MOUNT_POSTURE).toBe("landMount");
  });
  it.each([
    ["a mount on the ground", () => mountOf({ elevation: 0 }), "npc", 3],
    ["an unflagged (rank 4 or 6) mount", () => mountOf({ flagged: false }), "npc", 3],
    ["a defeated mount", () => mountOf({ defeated: true }), "npc", 3],
    ["a mount at 0 HP", () => mountOf({ hp: 0 }), "npc", 3],
    ["a character owner", () => mountOf(), "character", 3],
    ["no actions left", () => mountOf(), "npc", 0],
  ])("no offer for %s", (_n, mk, type, actions) => {
    const { owner, combat } = world([mk()], ownerOf({ type }));
    expect(landMountFor(combat, owner, { actionsRemaining: actions })).toBeNull();
  });
  it("a mount that already flew this turn is still offered (another Fly action)", () => {
    const { owner, combat } = world([mountOf({ flew: true })]);
    expect(landMountFor(combat, owner, { actionsRemaining: 2 })).not.toBeNull();
  });
  it("never throws on a missing combat or owner", () => {
    expect(landMountFor(null, null, { actionsRemaining: 3 })).toBeNull();
    expect(airborneMountOf(null, null)).toBeNull();
  });
});

describe("executeLandMount", () => {
  it("lands the mount with a teleport write, records the Fly on the mount, deals no damage", async () => {
    const mount = mountOf();
    const { owner, combat } = world([mount]);
    const r = await executeLandMount(combat, owner, { posture: "landMount" });
    expect(r).toMatchObject({ performed: true });
    expect(r.text).toMatch(/Phantom Steed lands \(Fly to the ground, no fall damage\)/);
    expect(mount.token.update).toHaveBeenCalledWith({ elevation: 0 }, { pf2edcScripted: true });
    expect(mount.token.elevation).toBe(0);
    expect(mount.actor.setFlag).toHaveBeenCalledWith(MOD, FLEW_FLAG, { round: 3, turn: 1 });
    expect(owner.token.update).not.toHaveBeenCalled(); // the rider was on the ground already
  });
  it("brings a rider above the ground down with the mount", async () => {
    const { owner, combat } = world([mountOf()], ownerOf({ elevation: 10 }));
    await executeLandMount(combat, owner, {});
    expect(owner.token.elevation).toBe(0);
  });
  it("a stale offer (landed, unflagged, dead, or a character owner) costs nothing", async () => {
    for (const [m, o] of [[mountOf({ elevation: 0 }), ownerOf()], [mountOf({ flagged: false }), ownerOf()], [mountOf({ defeated: true }), ownerOf()], [mountOf(), ownerOf({ type: "character" })]]) {
      const { owner, combat } = world([m], o);
      const r = await executeLandMount(combat, owner, {});
      expect(r.performed).toBe(false);
      expect(m.token.update).not.toHaveBeenCalled();
    }
  });
  it("a failed elevation write is not performed", async () => {
    const mount = mountOf();
    mount.token.update = vi.fn(async () => { throw new Error("locked"); });
    const { owner, combat } = world([mount]);
    expect((await executeLandMount(combat, owner, {})).performed).toBe(false);
  });
  it("lands one mount per action: the first, the other still falls at turn end", async () => {
    const a = mountOf({ id: "a" }); const b = mountOf({ id: "b" });
    const { owner, combat } = world([a, b]);
    await executeLandMount(combat, owner, {});
    expect([a.token.elevation, b.token.elevation]).toEqual([0, 10]);
  });
  it("a mount left airborne still falls at the owner's turn end (#3614 unchanged)", async () => {
    const mount = mountOf();
    const { owner, combat } = world([mount]);
    const core = { applyFallToCombatant: vi.fn(async () => {}), postNote: vi.fn(async () => {}), rollSave: vi.fn(async () => "failure") };
    expect(await groundMountsAtEndOfTurn(combat, owner, core)).toBe(1);
    expect(core.applyFallToCombatant).toHaveBeenCalled();
  });
  it("a landed mount takes no fall at turn end", async () => {
    const mount = mountOf();
    const { owner, combat } = world([mount]);
    await executeLandMount(combat, owner, {});
    const core = { applyFallToCombatant: vi.fn(), postNote: vi.fn(), rollSave: vi.fn() };
    expect(await groundMountsAtEndOfTurn(combat, owner, core)).toBe(0);
    expect(core.applyFallToCombatant).not.toHaveBeenCalled();
  });
});

describe("shared pieces", () => {
  it("landToken writes the teleport update and reports a failure", async () => {
    const m = mountOf();
    expect(await landToken(m)).toBe(true);
    m.token.update = vi.fn(async () => { throw new Error("x"); });
    expect(await landToken(m)).toBe(false);
  });
  it("executeHoverOrLand for an NPC flyer still lands through the same write and still refuses one that flew", async () => {
    const m = mountOf();
    const core = { moverSpeedsOf: () => ({ fly: 60 }) };
    const r = await executeHoverOrLand({ round: 3, turn: 1 }, m, { posture: "land" }, core);
    expect(r).toMatchObject({ performed: true });
    expect(m.token.elevation).toBe(0);
    const flown = mountOf({ flew: true });
    expect((await executeHoverOrLand({ round: 3, turn: 1 }, flown, { posture: "land" }, core)).performed).toBe(false);
  });
  it("buildMovementCandidates includes a landMount input and omits it when null; the label reads 'Land the mount'", () => {
    const cand = { id: "fly:land-mount", type: "stride", posture: "landMount", targetId: null, cost: 1, summary: "x" };
    expect(buildMovementCandidates({ opponents: [], landMount: cand })).toEqual([cand]);
    expect(buildMovementCandidates({ opponents: [], landMount: null })).toEqual([]);
    expect(publicActionLabel(cand)).toBe("Land the mount");
    expect(extraActionPermits({ restrictTo: ["stride"] }, cand)).toBe(false);
  });
});

describe("wiring", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("dungeon-combat.mjs offers it beside the take-off and executes it before the hover/land branch; the leaf never imports it", () => {
    const dc = src("dungeon-combat.mjs");
    expect(dc).toMatch(/landMount: landMountFor\(combat, combatant, \{ actionsRemaining: turnState\.actionsRemaining \}\)/);
    expect(dc).toMatch(/candidate\.posture === "landMount"\) \{\n\s+executionResult = await executeLandMount\(combat, combatant, candidate\);[^\n]*\n\s+if \(!executionResult\.performed\) applied = \{ \.\.\.candidate, cost: 0 \};/);
    expect(src("mount-land.mjs")).not.toMatch(/from "\.\/dungeon-combat\.mjs"/);
  });
});
