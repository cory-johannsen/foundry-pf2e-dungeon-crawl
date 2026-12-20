// #2805: the defeat seam end to end. The REAL applyDefeatIfReducedToZero (HP to 0) on a grabber holding two creatures releases both
// (record, carry block, Grabbed) and posts one release line per captive; a captive another grabber also holds keeps its condition.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyDefeatIfReducedToZero } from "../scripts/dungeon-combat.mjs";
import { grabEntriesOf } from "../scripts/dungeon-strike-riders.mjs";
import { ability, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installStrikeGlobals();
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
});

const held = (id, gx, gy, slug = "grabbed") => {
  const c = opponent(id, gx, gy);
  const conds = [{ id: `c-${slug}`, type: "condition", slug, value: 1 }];
  c.actor.conditions = conds;
  c.actor.hasCondition = (s) => conds.some((x) => x.slug === s);
  c.actor.decreaseCondition = vi.fn(async (s) => { const i = conds.findIndex((x) => x.slug === s); if (i >= 0) conds.splice(i, 1); });
  return c;
};

describe("the real defeat seam releases a grabber's captives and says so", () => {
  it("two captives, one also held by another grabber", async () => {
    const a = held("a", 2, 1);
    const b = held("b", 1, 2);
    const w = setup({ item: ability({ name: "Grab" }), strikes: [], opponents: [a, b], picks: [] });
    const ogre = opponent("ogre", 3, 1);
    ogre.parent = w.combat;
    w.combat.combatants.push?.(ogre);
    let grabs = {
      npc: { targets: [{ targetId: "a", targetActorUuid: "Actor.a", limb: "jaws", round: 1, condition: "grabbed" }, { targetId: "b", targetActorUuid: "Actor.b", limb: "tail", round: 1, condition: "grabbed" }] },
      ogre: { targets: [{ targetId: "a", targetActorUuid: "Actor.a", limb: null, round: 1, condition: "grabbed" }] },
    };
    const getFlag = w.combat.getFlag;
    w.combat.getFlag = (m, k) => (k === "grabs" ? grabs : getFlag(m, k));
    w.combat.setFlag = vi.fn(async (_m, k, v) => { if (k === "grabs") grabs = Object.fromEntries(Object.entries({ ...grabs, ...v }).filter(([key, val]) => !key.startsWith("-=") && val !== null && !(v[`-=${key}`] === null))); });
    w.npc.actor.system.attributes.hp = { value: 0, max: 20 };
    w.npc.toggleDefeated = vi.fn(async () => { w.npc.isDefeated = true; });
    w.npc.actor.type = "npc";
    await applyDefeatIfReducedToZero(w.npc);
    expect(grabEntriesOf(w.combat, "npc")).toEqual([]);
    expect(b.actor.hasCondition("grabbed")).toBe(false);
    expect(a.actor.hasCondition("grabbed")).toBe(true);
    const lines = ChatMessage.create.mock.calls.map((c) => c[0].content).filter((c) => /can no longer hold it/.test(c));
    expect(lines).toHaveLength(2);
    expect(lines.join()).toMatch(/b is released/);
    void MODULE;
  });
});
