import { describe, it, expect, vi } from "vitest";
import { strikeUsable } from "../scripts/dungeon-combat.mjs";
import { enterForm, leaveForm, currentForm, formRestrictsStrike, restoreStaleSuspensions } from "../scripts/form-state.mjs";
import { makeCombatant, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1931: a form's `replacesStrikes` hides the creature's own Strikes (never the form's synthetic ones),
// and every exit gives them back because the creature's own Strike items are never touched.

function actorWithStrikes(slugs) {
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, actions: [] });
  const actor = npc.actor;
  const flags = {};
  actor.getFlag = (_ns, k) => flags[k];
  actor.setFlag = vi.fn(async (_ns, k, v) => { flags[k] = v; });
  actor.unsetFlag = vi.fn(async (_ns, k) => { delete flags[k]; });
  const items = new Map([["fx1", { id: "fx1" }]]);
  const own = slugs.map((slug) => {
    const weapon = makeWeapon({ id: `w-${slug}`, slug });
    weapon.actor = actor;
    weapon.system = { ...(weapon.system ?? {}), range: null, traits: { value: [] } };
    items.set(weapon.id, weapon);
    return makeStrike(weapon);
  });
  // The form's synthetic Strike: its item is not embedded on the actor.
  const synthetic = (() => {
    const weapon = makeWeapon({ id: "synthetic-fangs", slug: "fangs" });
    weapon.actor = actor;
    weapon.system = { ...(weapon.system ?? {}), range: null, traits: { value: [] } };
    return makeStrike(weapon);
  })();
  actor.items = Object.assign([], { get: (id) => items.get(id), values: () => items.values() });
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const id of ids) items.delete(id); });
  return { actor, flags, own, synthetic, items };
}
const record = (over = {}) => ({ slug: "bat", name: "Bat Form", entryKey: "change-shape|quasit", effectUuid: "Actor.npc.Item.fx1", dismissCost: 1, restricts: [], replacesStrikes: "all", ...over });

describe("forms that replace Strikes (#1931)", () => {
  it('"all": own Strikes are unusable while the form lasts, the form\'s synthetic Strike stays usable', async () => {
    const s = actorWithStrikes(["claw"]);
    expect(strikeUsable(s.own[0])).toBe(true);
    await enterForm(s.actor, record());
    expect(strikeUsable(s.own[0])).toBe(false);
    expect(strikeUsable(s.synthetic)).toBe(true);
  });

  it("a named list hides only the named own Strikes", async () => {
    const s = actorWithStrikes(["jaws", "claw", "tail"]);
    await enterForm(s.actor, record({ replacesStrikes: ["jaws", "claw"] }));
    expect(s.own.map(strikeUsable)).toEqual([false, false, true]);
  });

  it("Dismiss (leaveForm) gives the Strikes back", async () => {
    const s = actorWithStrikes(["claw"]);
    await enterForm(s.actor, record());
    await leaveForm(s.actor, { reason: "dismiss" });
    expect(strikeUsable(s.own[0])).toBe(true);
  });

  it("an effect deleted by hand reads as a stale record: Strikes are usable again and the record is cleaned", async () => {
    const s = actorWithStrikes(["claw"]);
    await enterForm(s.actor, record());
    s.items.delete("fx1");
    expect(strikeUsable(s.own[0])).toBe(true);
    expect(currentForm(s.actor)).toBeNull();
    await Promise.resolve();
    expect(s.flags.form).toBeUndefined();
  });

  it("a stale record at load is swept and the Strikes are usable", async () => {
    const s = actorWithStrikes(["claw"]);
    s.flags.form = record();
    s.items.delete("fx1");
    await restoreStaleSuspensions([s.actor]);
    expect(s.flags.form).toBeUndefined();
    expect(strikeUsable(s.own[0])).toBe(true);
  });

  it("combat end (leaveForm, reason combat-end) gives the Strikes back; the own Strike item was never changed", async () => {
    const s = actorWithStrikes(["claw"]);
    const before = JSON.stringify(s.own[0].item.system);
    await enterForm(s.actor, record());
    await leaveForm(s.actor, { reason: "combat-end" });
    expect(strikeUsable(s.own[0])).toBe(true);
    expect(JSON.stringify(s.own[0].item.system)).toBe(before);
  });

  it("entering another form replaces the first: Bat then Wolf leaves only the Wolf record", async () => {
    const s = actorWithStrikes(["claw"]);
    await enterForm(s.actor, record());
    s.items.set("fx2", { id: "fx2" });
    await enterForm(s.actor, record({ slug: "wolf", effectUuid: "Actor.npc.Item.fx2", replacesStrikes: ["claw"] }));
    expect(s.items.has("fx1")).toBe(false);
    expect(currentForm(s.actor)?.slug).toBe("wolf");
  });

  it("a form without replacesStrikes (and without restricts) hides nothing, and only strike actions are ever restricted", async () => {
    const s = actorWithStrikes(["jaws"]);
    await enterForm(s.actor, record({ replacesStrikes: undefined }));
    expect(strikeUsable(s.own[0])).toBe(true);
    await leaveForm(s.actor);
    await enterForm(s.actor, record());
    expect(formRestrictsStrike(s.actor, { type: "action", item: s.own[0].item })).toBe(false);
  });
});
