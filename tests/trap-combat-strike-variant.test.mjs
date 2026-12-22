// #3451: triggerTrap's strike branch rolls the Strike variant the caller names (`deps.variant`, an index into `strike.variants`: 0 first Strike,
// 1 the -5 multiple attack penalty), so a hazard part's second Strike takes its own penalty. Without it the first variant rolls, as before.
// The real Malevolent Mannequins item is the actor; its Strike is shaped like a live NPC strike (variants: three, penalty 0, -5, -10).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { triggerTrap } from "../scripts/trap-combat.mjs";
import { liveHazard } from "./helpers/hazard-pack.mjs";

function mannequin() {
  const rolled = [];
  const variants = [0, 1, 2].map((i) => ({ label: i === 0 ? "Strike" : `MAP ${-5 * i}`, roll: vi.fn(async () => { rolled.push(i); }) }));
  const actor = liveHazard("malevolent-mannequins");
  actor.system = { ...actor.system, actions: [{ type: "strike", ready: true, variants, damage: vi.fn(async () => ({ total: 1 })), critical: vi.fn(async () => ({ total: 2 })) }] };
  return { actor, rolled, variants };
}
const victim = () => ({ actor: { applyDamage: vi.fn(async () => {}) }, token: { id: "t" } });

beforeEach(() => {
  globalThis.game = { user: { update: vi.fn(async () => {}), flags: {} }, messages: { contents: [{ flags: { pf2e: { context: { outcome: "success" } } } }] }, time: { worldTime: 1000 } };
});

describe("triggerTrap's variant seam (#3451)", () => {
  it("rolls variant 0 with no variant named (unchanged)", async () => {
    const m = mannequin();
    await triggerTrap(m.actor, victim());
    expect(m.rolled).toEqual([0]);
  });
  it("rolls variant 0 then 1 as named", async () => {
    const m = mannequin();
    await triggerTrap(m.actor, victim(), { variant: 0 });
    await triggerTrap(m.actor, victim(), { variant: 1 });
    expect(m.rolled).toEqual([0, 1]);
  });
  it("a variant the Strike does not have rolls nothing (never silently the first, which would drop the penalty)", async () => {
    for (const variant of [3, -1, 1.5, "1"]) {
      const m = mannequin();
      const v = victim();
      expect(await triggerTrap(m.actor, v, { variant }), String(variant)).toBeNull();
      expect(m.rolled, String(variant)).toEqual([]);
      expect(v.actor.applyDamage).not.toHaveBeenCalled();
    }
  });
});
