import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { suspendMatchingEffects, restoreSuspended, sweepStaleSuspended } from "../scripts/npc-suspended-effects.mjs";
import { data, makeActor, persistentDamage, condition, effectItem, makeItem } from "./helpers/death-gasp-items.mjs";

// #1932: giving suspended effects back when the Death Gasp effect is gone.
const MODULE = "pf2e-dungeon-crawl";
const ENTRY = { key: "death-gasp-x", suspends: ["bleed", "death", "disease", "paralyzed", "poison", "sleep"] };
let clock;
beforeEach(() => { clock = { t: 10_000 }; globalThis.game = { time: { get worldTime() { return clock.t; } } }; });
afterEach(() => { delete globalThis.game; });

const venom = () => effectItem({ id: "venomxxxxxxxxxx", name: "Spider Venom", traits: ["poison"], duration: { unit: "rounds", value: 10, expiry: "turn-start", sustained: false }, start: 10_000 - 36 }, { now: () => clock.t });
const child = () => condition("sickened", { id: "sickenchildxxxxx", references: { parent: { id: "venomxxxxxxxxxx" } } });
const gaspEffect = () => makeItem({ _id: "gaspeffectid0001", name: "Effect: Death Gasp", type: "effect", system: { duration: { unit: "rounds", value: 8 }, start: { value: 10_000 }, traits: { value: [] }, rules: [] } });

/** An actor mid-breath: Death Gasp effect present, bleed/paralyzed/venom (+child) suspended. */
async function suspended(extra = []) {
  const items = [persistentDamage("bleed"), condition("paralyzed"), venom(), child(), ...extra];
  const gasp = gaspEffect();
  items.push(gasp);
  const actor = await makeActor(items);
  actor.now = () => clock.t;
  // Death Gasp's Immunity refuses new conditions/effects while the effect is on the actor.
  actor.createEmbeddedDocuments.mockImplementation(async (_t, sources, opts) => {
    actor.log.push(["create", sources.map((s) => s._id), opts]);
    if (items.includes(gasp)) throw new Error("immune");
    return sources.map((s) => { const it = makeItem(s, { now: () => clock.t }); items.push(it); return it; });
  });
  const before = items.filter((i) => i !== gasp).map((i) => i.toObject());
  const result = await suspendMatchingEffects(actor, gasp, ENTRY);
  return { actor, gasp, items, before, result };
}
const endBreath = (ctx) => { ctx.items.splice(ctx.items.indexOf(ctx.gasp), 1); };

describe.skipIf(data.missing)("restoreSuspended", () => {
  it("gives back every item with its values; the remaining time is what was left, however long the breath lasted", async () => {
    const ctx = await suspended();
    expect(ctx.result.suspended).toHaveLength(4);
    clock.t += 3600;
    endBreath(ctx);
    const r = await restoreSuspended(ctx.actor, ctx.gasp.id);
    expect(r).toMatchObject({ restored: 4, dropped: false });
    const back = ctx.items.map((i) => i.toObject());
    for (const orig of ctx.before) {
      const got = back.find((b) => b._id === orig._id);
      expect(got, orig.name).toBeTruthy();
      if (orig.name !== "Spider Venom") expect(got).toEqual(orig);
    }
    const v = ctx.items.find((i) => i.id === "venomxxxxxxxxxx");
    expect(v.toObject().system.start.value).toBe(clock.t - 36);
    const created = ctx.actor.log.filter((l) => l[0] === "create").at(-1);
    expect(created[1].indexOf("venomxxxxxxxxxx")).toBeLessThan(created[1].indexOf("sickenchildxxxxx"));
    expect(created[2]).toEqual({ keepId: true });
    expect(ctx.actor.getFlag(MODULE, "suspendedEffects")).toEqual({});
  });
  it("is refused (and does nothing) while the Death Gasp effect still exists, and accepted after it is gone", async () => {
    const ctx = await suspended();
    const creates = () => ctx.actor.log.filter((l) => l[0] === "create").length;
    expect(await restoreSuspended(ctx.actor, ctx.gasp.id)).toMatchObject({ restored: 0 });
    expect(creates()).toBe(0);
    expect(ctx.actor.getFlag(MODULE, "suspendedEffects")[ctx.gasp.id]).toBeTruthy();
    endBreath(ctx);
    expect(await restoreSuspended(ctx.actor, ctx.gasp.id)).toMatchObject({ restored: 4 });
  });
  it("restoring twice is a no-op", async () => {
    const ctx = await suspended();
    endBreath(ctx);
    await restoreSuspended(ctx.actor, ctx.gasp.id);
    ctx.actor.createEmbeddedDocuments.mockClear();
    expect(await restoreSuspended(ctx.actor, ctx.gasp.id)).toEqual({ restored: 0, dropped: false });
    expect(ctx.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("drop discards the snapshot and restores nothing", async () => {
    const ctx = await suspended();
    endBreath(ctx);
    const before = ctx.items.length;
    expect(await restoreSuspended(ctx.actor, ctx.gasp.id, { drop: true })).toEqual({ restored: 0, dropped: true });
    expect(ctx.items).toHaveLength(before);
    expect(ctx.actor.getFlag(MODULE, "suspendedEffects")).toEqual({});
  });
  it("a creation failure keeps the record for the next sweep and logs", async () => {
    const ctx = await suspended();
    endBreath(ctx);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    ctx.actor.createEmbeddedDocuments.mockImplementationOnce(async () => { throw new Error("nope"); });
    const r = await restoreSuspended(ctx.actor, ctx.gasp.id);
    expect(r).toMatchObject({ restored: 0, failed: true });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    expect(ctx.actor.getFlag(MODULE, "suspendedEffects")[ctx.gasp.id].items).toHaveLength(4);
    expect(await restoreSuspended(ctx.actor, ctx.gasp.id)).toMatchObject({ restored: 4 });
  });
  it("an actor with no record writes no flag", async () => {
    const actor = await makeActor([]);
    expect(await restoreSuspended(actor, "nothingnothing00")).toEqual({ restored: 0, dropped: false });
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it("a second use after the first ended starts clean", async () => {
    const ctx = await suspended();
    endBreath(ctx);
    await restoreSuspended(ctx.actor, ctx.gasp.id);
    const gasp2 = makeItem({ ...gaspEffect().toObject(), _id: "gaspeffectid0002" });
    ctx.items.push(gasp2);
    const r = await suspendMatchingEffects(ctx.actor, gasp2, ENTRY);
    expect(r.suspended).toHaveLength(4);
    expect(Object.keys(ctx.actor.getFlag(MODULE, "suspendedEffects"))).toEqual(["gaspeffectid0002"]);
  });
});

describe.skipIf(data.missing)("sweepStaleSuspended", () => {
  it("restores a stale entry (its Death Gasp effect is gone) and returns the count", async () => {
    const ctx = await suspended();
    endBreath(ctx);
    expect(await sweepStaleSuspended([ctx.actor])).toBe(1);
    expect(ctx.items.map((i) => i.name).sort()).toEqual(["Paralyzed", "Persistent Damage", "Sickened", "Spider Venom"]);
  });
  it("ignores an entry whose effect is still present", async () => {
    const ctx = await suspended();
    expect(await sweepStaleSuspended([ctx.actor])).toBe(0);
    expect(ctx.actor.getFlag(MODULE, "suspendedEffects")[ctx.gasp.id]).toBeTruthy();
  });
  it("drops the entry for a creature at 0 HP or dying", async () => {
    const ctx = await suspended();
    endBreath(ctx);
    ctx.actor.system.attributes.hp.value = 0;
    expect(await sweepStaleSuspended([ctx.actor])).toBe(1);
    expect(ctx.items.map((i) => i.name)).toEqual([]);
    expect(ctx.actor.getFlag(MODULE, "suspendedEffects")).toEqual({});
  });
  it("skips actors with no record without writing", async () => {
    const actor = await makeActor([]);
    expect(await sweepStaleSuspended([actor, null])).toBe(0);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
});
