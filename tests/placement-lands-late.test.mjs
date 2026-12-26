// #3820: v14's displace move animates and the document keeps its OLD position until it lands (#3581). Every batch-1 site whose caller reads the token right
// after the awaited placement is checked with a token whose document lands LATE (80 ms after the move starts): the awaited call returns only once it landed.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { moveCreatureTo } from "../scripts/forced-move-single.mjs";
import { walkLeapMove } from "../scripts/combat-leaves-3.mjs";
import { placeBeyond } from "../scripts/tumble-through.mjs";
import { liveAttachDeps } from "../scripts/attach-rider.mjs";
import { executeInfestedShadow, infestedShadowPairs, shadowEntryFor, setShadowTable } from "../scripts/infested-shadow.mjs";
import { board, TABLE } from "./helpers/infested-shadow-board.mjs";

const LATE_MS = 80;
/** A TokenDocument-shaped token whose move lands after LATE_MS (the real v14 shape: x/y keep the old value until then). */
function lateToken(x, y, extra = {}) {
  const t = { x, y, width: 1, height: 1, elevation: 0, ...extra };
  t.move = vi.fn(async ({ x: nx, y: ny, elevation }) => { setTimeout(() => { t.x = nx; t.y = ny; if (elevation !== undefined) t.elevation = elevation; }, LATE_MS); return true; });
  t.update = vi.fn(async (c) => { Object.assign(t, c); });
  return t;
}
beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "info").mockImplementation(() => {}); });
afterEach(() => { setShadowTable(null); vi.restoreAllMocks(); });

describe("a caller that reads the token right after the awaited placement sees it landed", () => {
  it("forced-move-single moveCreatureTo (Warding Shift's ally and Step)", async () => {
    const t = lateToken(100, 100);
    expect(await moveCreatureTo(t, { gx: 3, gy: 2 }, 100)).toBe(true);
    expect([t.x, t.y]).toEqual([300, 200]);
  });
  it("combat-leaves-3 walkLeapMove (a Leap, Exit Stage): followSwallowed reads the new square right after", async () => {
    const t = lateToken(0, 0);
    const combatant = { id: "c", name: "c", token: t, actor: {} };
    const combat = { id: "cb", scene: { grid: { size: 100, distance: 5 } }, getFlag: () => undefined, combatants: [combatant] };
    expect(await walkLeapMove(combat, combatant, { cell: { gx: 4, gy: 1 } })).toBe(true);
    expect([t.x, t.y]).toEqual([400, 100]);
  });
  it("tumble-through placeBeyond (Distracting Halfling)", async () => {
    const mk = (id, gx) => ({ id, name: id, isDefeated: false, token: lateToken(gx * 100, 0, { id: `t-${id}` }), actor: { id, name: id, type: "npc", system: { traits: { value: [] } } } });
    const mover = mk("m", 0), target = mk("t", 1);
    const combat = { id: "cb", scene: { grid: { size: 100, distance: 5 }, width: 2000, height: 2000, walls: { contents: [] }, regions: Object.assign([], { contents: [] }), tokens: Object.assign([], { contents: [] }) }, combatants: [mover, target], getFlag: () => undefined };
    const ok = await placeBeyond(combat, mover, target);
    if (ok) expect(mover.token.x).toBe(200); // landed at the far side before the call returned
    else expect(mover.token.move).not.toHaveBeenCalled(); // no free far-side square on this bare board: nothing moved
  });
  it("attach-rider's live moveToken dep (an attacher following its host)", async () => {
    const t = lateToken(0, 0);
    const deps = liveAttachDeps({ scene: { grid: { size: 100 } } });
    await deps.moveToken({ token: t }, { gx: 2, gy: 3 });
    expect([t.x, t.y]).toEqual([200, 300]);
  });
  it("infested-shadow: the Strike is made with the token on the stand-in square, and Otari ends on his exact start square", async () => {
    setShadowTable(TABLE);
    const b = board({ foes: { host: [4, 0], target: [5, 0] } });
    delete b.core.move; // the real placeToken, not the board's synchronous stand-in
    const t = lateToken(b.user.token.x, b.user.token.y, { id: b.user.token.id });
    b.user.token = t;
    const at = [];
    b.core.npcStrikeSeries = vi.fn(async () => { at.push([t.x, t.y]); return ["success"]; });
    const entry = shadowEntryFor(b.item, TABLE);
    const [pair] = infestedShadowPairs(b.combat, b.user, entry, b.core);
    const r = await executeInfestedShadow(b.combat, b.user, b.item, { hostId: pair.host.id, targetId: pair.target.id }, b.core);
    expect(r.performed).toBe(true);
    expect(at).toEqual([[pair.cell.gx * 100, pair.cell.gy * 100]]); // the Strike read the landed stand-in square, not the start
    expect([t.x, t.y]).toEqual([0, 0]); // and he is back on the exact start square when the call returns
  });
});
