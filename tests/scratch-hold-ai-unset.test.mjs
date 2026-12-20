import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleHoldCleared, aiTurnsHeld } from "../scripts/scratch-hold-ai.mjs";

// #3082 live FAIL: `scene.unsetFlag(M, "holdAi")` did not restart the held turn. Foundry 14's unsetFlag sends the `_del`
// operator, so the updateScene `changes` carry `flags[M].holdAi` as a ForcedDeletion instance (read live: no own properties,
// truthy, JSON `{"__$OPERATOR$__":"ForcedDeletion"}`), NOT the legacy `"-=holdAi"` key. Fixtures use that live shape.
const M = "pf2e-dungeon-crawl";
class ForcedDeletion {} // live: foundry.data.operators.ForcedDeletion, `class extends DataFieldOperator { constructor(_value) { super(); } }`
const sceneOf = (id, flags = {}) => ({ id, flags: { [M]: { ...flags } }, getFlag: (m, k) => (m === M ? flags[k] : undefined) });
const cbOf = (f = { agentControlled: true }) => ({ id: "g", isDefeated: false, getFlag: (_m, k) => f[k] });
let resume;
let saved;
beforeEach(() => {
  resume = vi.fn();
  saved = globalThis.foundry;
  globalThis.foundry = { data: { operators: { ForcedDeletion } } };
});
afterEach(() => { globalThis.foundry = saved; });
const run = (scene, changes, combat) => handleHoldCleared(scene, changes, { combats: [combat], isGm: () => true, resume });

describe("handleHoldCleared: every real way of clearing holdAi", () => {
  const shapes = {
    "A setFlag(false)": { flags: { [M]: { holdAi: false } } },
    "B unsetFlag (ForcedDeletion instance)": { flags: { [M]: { holdAi: new ForcedDeletion() } } },
    "B' unsetFlag as plain operator object (serialised)": { flags: { [M]: { holdAi: { "__$OPERATOR$__": "ForcedDeletion" } } } },
    "B'' unsetFlag with the foundry global absent": { flags: { [M]: { holdAi: { "__$OPERATOR$__": "ForcedDeletion" } } }, noFoundry: true },
    "C legacy -=holdAi key": { flags: { [M]: { "-=holdAi": null } } },
    "C namespace deleted (ForcedDeletion instance)": { flags: { [M]: new ForcedDeletion() } },
    "C namespace deleted (legacy key)": { flags: { [`-=${M}`]: null } },
  };
  for (const [name, changes] of Object.entries(shapes)) {
    it(`${name} restarts the held AI turn once`, async () => {
      const { noFoundry, ...c } = changes;
      if (noFoundry) delete globalThis.foundry;
      const scene = sceneOf("s1");
      const cb = cbOf();
      const combat = { id: "c1", scene, combatant: cb };
      expect(await run(scene, c, combat)).toBe(true);
      expect(resume).toHaveBeenCalledTimes(1);
      expect(resume).toHaveBeenCalledWith(combat, cb);
    });
  }
  it("setFlag true, an unrelated deletion and a deletion of another module's flag do not resume", async () => {
    const scene = sceneOf("s1", { holdAi: true });
    const combat = { id: "c1", scene, combatant: cbOf() };
    expect(await run(scene, { flags: { [M]: { holdAi: true } } }, combat)).toBe(false);
    const free = sceneOf("s1");
    const c2 = { id: "c1", scene: free, combatant: cbOf() };
    expect(await run(free, { flags: { [M]: { noRewards: new ForcedDeletion() } } }, c2)).toBe(false);
    expect(await run(free, { flags: { other: { holdAi: new ForcedDeletion() } } }, c2)).toBe(false);
    expect(await run(free, { flags: { other: new ForcedDeletion() } }, c2)).toBe(false);
    expect(resume).not.toHaveBeenCalled();
  });
  it("a deletion while the live flag still reads true does not resume", async () => {
    const scene = sceneOf("s1", { holdAi: true });
    expect(await run(scene, { flags: { [M]: { holdAi: new ForcedDeletion() } } }, { id: "c", scene, combatant: cbOf() })).toBe(false);
  });
  it("hold, clear, hold, clear cycles each resume once", async () => {
    const scene = sceneOf("s1");
    const combat = { id: "c1", scene, combatant: cbOf() };
    for (let i = 1; i <= 3; i++) {
      expect(await run(scene, { flags: { [M]: { holdAi: i % 2 ? new ForcedDeletion() : false } } }, combat)).toBe(true);
      expect(resume).toHaveBeenCalledTimes(i);
      expect(await run(scene, { flags: { [M]: { holdAi: true } } }, combat)).toBe(false);
    }
  });
});

describe("aiTurnsHeld reads only the combat's scene flag", () => {
  it("an unset flag (getFlag undefined) is not held; a combat flag named holdAi is ignored", () => {
    const scene = sceneOf("s1");
    expect(aiTurnsHeld({ scene, getFlag: () => true })).toBe(false);
  });
});
