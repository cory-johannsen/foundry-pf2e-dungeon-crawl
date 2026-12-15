import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { reconcileDefenses, registerGuardianDefenseHooks, EFFECT_SLUG, DEFENSE_FLAG } from "../scripts/guardian-defenses.mjs";
import { registerBondHooks } from "../scripts/bond-lifecycle.mjs";
import { modifier, makeStatActor, Collection } from "./helpers/pf2e-statistics.mjs";
import { guardianWorld, fakeHooks, installFoundry, GUARDIAN_BOND, makeToken, MODULE } from "./helpers/guardian-world.mjs";
import { havePack, packGuardian, GUARDIAN_NAMES } from "./helpers/guardian-pack.mjs";

// #2360: reconcileDefenses puts ONE module-managed untyped-modifier effect on a bonded guardian's host so the host's AC and
// saves are max(guardian, host) exactly, and removes it when the pair ends. Worlds of the live shape (Collection scene.tokens,
// prepared statistics that really compute with pf2e's stacking rules, flags behind getFlag).

const effectsOn = (actor) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[DEFENSE_FLAG]);
const ruleSummary = (fx) => fx.system.rules.map((r) => `${r.selector}:${r.value}:${r.type}`);
const spy = (actor) => ({
  create: vi.spyOn(actor, "createEmbeddedDocuments"), update: vi.spyOn(actor, "updateEmbeddedDocuments"), del: vi.spyOn(actor, "deleteEmbeddedDocuments"),
});
let whispers;
beforeEach(() => { whispers = installFoundry(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("reconcileDefenses: the effect on the host", () => {
  it.each([["Collection", false], ["Array", true]])("a bonded guardian with higher AC creates one effect on the host (scene.tokens as a %s) and the host's AC is the guardian's", async (_n, asArray) => {
    const w = guardianWorld({ asArray });
    const out = await reconcileDefenses(w.scene);
    expect(out).toEqual({ created: 1, updated: 0, removed: 0 });
    const [fx] = effectsOn(w.host);
    expect(fx.name).toBe("Effect: Guardian Defenses (Chakanaj)");
    expect(fx.system.slug).toBe(EFFECT_SLUG);
    expect(ruleSummary(fx)).toEqual(["ac:5:untyped"]);
    expect(fx.flags[MODULE][DEFENSE_FLAG]).toEqual({ guardianActorId: "gA", guardianTokenId: "t-g" });
    expect(w.host.armorClass.value).toBe(25);
    expect(effectsOn(w.guardian)).toHaveLength(0);
  });
  it("each statistic independently: AC, fortitude, reflex and will each get a rule only where the guardian is higher", async () => {
    const w = guardianWorld({ guardian: { ac: 18, saves: { fortitude: 14, reflex: 5, will: 9 } }, host: { ac: 20, saves: { fortitude: 8, reflex: 9, will: 9 } } });
    await reconcileDefenses(w.scene);
    expect(ruleSummary(effectsOn(w.host)[0])).toEqual(["fortitude:6:untyped"]);
    expect(w.host.saves.fortitude.mod).toBe(14);
    expect(w.host.saves.reflex.mod).toBe(9);
    expect(w.host.armorClass.value).toBe(20);
    const all = guardianWorld({ guardian: { ac: 30, saves: { fortitude: 20, reflex: 20, will: 20 } }, host: { saves: { fortitude: 1, reflex: 2, will: 3 } } });
    await reconcileDefenses(all.scene);
    expect(ruleSummary(effectsOn(all.host)[0])).toEqual(["ac:10:untyped", "fortitude:19:untyped", "reflex:18:untyped", "will:17:untyped"]);
  });
  it("reconciling twice writes nothing and whispers nothing the second time", async () => {
    const w = guardianWorld();
    await reconcileDefenses(w.scene);
    const s = spy(w.host);
    const calls = whispers.length;
    expect(await reconcileDefenses(w.scene)).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(s.create).not.toHaveBeenCalled();
    expect(s.update).not.toHaveBeenCalled();
    expect(s.del).not.toHaveBeenCalled();
    expect(whispers).toHaveLength(calls);
    expect(w.host.armorClass.value).toBe(25);
  });
  it("host with a circumstance bonus (cover +2, raised shield): ends at EXACTLY the guardian's value (25 over 20 + 2 is 25, not 23)", async () => {
    const w = guardianWorld({ host: { mods: { ac: [modifier({ slug: "cover", modifier: 2, type: "circumstance" })] } } });
    await reconcileDefenses(w.scene);
    expect(ruleSummary(effectsOn(w.host)[0])).toEqual(["ac:3:untyped"]);
    expect(w.host.armorClass.value).toBe(25);
    const shield = guardianWorld({ host: { mods: { ac: [modifier({ slug: "raised-shield", modifier: 2, type: "circumstance" }), modifier({ slug: "frightened", modifier: -1, type: "status" })] } } });
    await reconcileDefenses(shield.scene);
    expect(shield.host.armorClass.value).toBe(25);
  });
  it("the other bonus ENDING (cover removed) and appearing again: the delta is recomputed and the host is max(guardian, host) each time", async () => {
    const cover = modifier({ slug: "cover", modifier: 2, type: "circumstance" });
    const w = guardianWorld({ host: { mods: { ac: [cover] } } });
    await reconcileDefenses(w.scene);
    expect(w.host.armorClass.value).toBe(25);
    w.host.mods.ac.length = 0;
    expect(w.host.armorClass.value).toBe(23);
    expect(await reconcileDefenses(w.scene)).toEqual({ created: 0, updated: 1, removed: 0 });
    expect(ruleSummary(effectsOn(w.host)[0])).toEqual(["ac:5:untyped"]);
    expect(w.host.armorClass.value).toBe(25);
    w.host.mods.ac.push(cover);
    expect(w.host.armorClass.value).toBe(27);
    await reconcileDefenses(w.scene);
    expect(w.host.armorClass.value).toBe(25);
    w.host.mods.ac = [modifier({ slug: "tower-shield", modifier: 6, type: "circumstance" })]; // the host now beats the guardian
    expect(w.host.armorClass.value).toBe(29); // 20 + 6 + the stale +3
    await reconcileDefenses(w.scene);
    expect(effectsOn(w.host)).toHaveLength(0);
    expect(w.host.armorClass.value).toBe(26);
  });
  it("the guardian's value changing (a condition on the guardian) updates the rules in place; equal removes the effect", async () => {
    const w = guardianWorld();
    await reconcileDefenses(w.scene);
    const id = effectsOn(w.host)[0].id;
    w.guardian.mods.ac = [modifier({ slug: "frightened", modifier: -2, type: "status" })];
    expect(await reconcileDefenses(w.scene)).toEqual({ created: 0, updated: 1, removed: 0 });
    expect(effectsOn(w.host).map((e) => e.id)).toEqual([id]);
    expect(ruleSummary(effectsOn(w.host)[0])).toEqual(["ac:3:untyped"]);
    expect(w.host.armorClass.value).toBe(23);
    w.guardian.mods.ac = [modifier({ slug: "frightened", modifier: -5, type: "status" })];
    expect(await reconcileDefenses(w.scene)).toEqual({ created: 0, updated: 0, removed: 1 });
    expect(w.host.armorClass.value).toBe(20);
  });
  it("a host higher than the guardian, or equal, gets no effect and nothing is created", async () => {
    for (const ac of [25, 30]) {
      const w = guardianWorld({ host: { ac } });
      expect(await reconcileDefenses(w.scene)).toEqual({ created: 0, updated: 0, removed: 0 });
      expect(effectsOn(w.host)).toHaveLength(0);
    }
  });
  it("the whisper names the host, the guardian and each modifier, once per change", async () => {
    const w = guardianWorld({ guardian: { saves: { fortitude: 14, reflex: 5, will: 5 } }, host: { saves: { fortitude: 8, reflex: 9, will: 5 } } });
    await reconcileDefenses(w.scene);
    expect(whispers).toHaveLength(1);
    expect(whispers[0].whisper).toEqual(["gm1"]);
    expect(whispers[0].content).toMatch(/Host/);
    expect(whispers[0].content).toMatch(/Chakanaj/);
    expect(whispers[0].content).toMatch(/\+5 AC/);
    expect(whispers[0].content).toMatch(/\+6 Fortitude/);
    expect(whispers[0].content).not.toMatch(/Reflex|Will/);
  });
});

describe("reconcileDefenses: the effect goes away", () => {
  const withEffectOn = async (opts) => { const w = guardianWorld(opts); await reconcileDefenses(w.scene); expect(effectsOn(w.host)).toHaveLength(1); whispers.length = 0; return w; };
  const gone = (w) => { expect(effectsOn(w.host)).toHaveLength(0); expect(w.host.armorClass.value).toBe(20); expect(whispers).toHaveLength(1); expect(whispers[0].content).toMatch(/Chakanaj/); };

  it("peel away (the bond record is gone) and a free guardian remove it, with one whisper", async () => {
    const a = await withEffectOn();
    delete a.guardian.flags.bond;
    expect(await reconcileDefenses(a.scene)).toEqual({ created: 0, updated: 0, removed: 1 });
    gone(a);
    const b = await withEffectOn();
    b.guardian.flags.bond = GUARDIAN_BOND("t-h", "free");
    await reconcileDefenses(b.scene);
    gone(b);
  });
  it("a defeated guardian combatant, a dead guardian and a guardian at 0 HP remove it", async () => {
    const a = await withEffectOn(); a.gToken.combatant.isDefeated = true; await reconcileDefenses(a.scene); gone(a);
    const b = await withEffectOn(); b.guardian.statuses.add("dead"); await reconcileDefenses(b.scene); gone(b);
    const c = await withEffectOn(); c.guardian.system.attributes.hp.value = 0; await reconcileDefenses(c.scene); gone(c);
  });
  it("a defeated host (combatant defeated, dead, 0 HP) removes it", async () => {
    const a = await withEffectOn(); a.hToken.combatant.isDefeated = true; await reconcileDefenses(a.scene); gone(a);
    const b = await withEffectOn(); b.host.statuses.add("dead"); await reconcileDefenses(b.scene); gone(b);
    const c = await withEffectOn(); c.host.system.attributes.hp.value = 0; await reconcileDefenses(c.scene); gone(c);
  });
  it("a deleted host token: the effect on its (linked, world) actor is found through the world actors and removed", async () => {
    const w = await withEffectOn();
    w.scene.tokens = new Collection([[w.gToken.id, w.gToken]]);
    const worldActors = new Collection([[w.host.id, w.host]]);
    expect(await reconcileDefenses(w.scene, { worldActors })).toEqual({ created: 0, updated: 0, removed: 1 });
    expect(effectsOn(w.host)).toHaveLength(0);
  });
  it("the host changing moves the effect to the new host", async () => {
    const w = guardianWorld();
    const h2 = makeStatActor({ id: "h2A", name: "Second", ac: 18 });
    w.scene.tokens.set("t-h2", makeToken(w.scene, "t-h2", h2));
    await reconcileDefenses(w.scene);
    w.guardian.flags.bond = GUARDIAN_BOND("t-h2");
    const out = await reconcileDefenses(w.scene);
    expect(out).toEqual({ created: 1, updated: 0, removed: 1 });
    expect(effectsOn(w.host)).toHaveLength(0);
    expect(ruleSummary(effectsOn(h2)[0])).toEqual(["ac:7:untyped"]);
    expect(h2.armorClass.value).toBe(25);
  });
});

describe("reconcileDefenses: robustness", () => {
  it("a token with no actor, a missing host token, an unreadable record and no scene never throw", async () => {
    const w = guardianWorld();
    w.scene.tokens.set("t-x", { id: "t-x", actor: null, parent: w.scene });
    expect(await reconcileDefenses(w.scene)).toEqual({ created: 1, updated: 0, removed: 0 });
    w.guardian.flags.bond = GUARDIAN_BOND("t-nobody");
    await expect(reconcileDefenses(w.scene)).resolves.toMatchObject({ removed: 1 });
    w.guardian.getFlag = () => { throw new Error("boom"); };
    await expect(reconcileDefenses(w.scene)).resolves.toBeDefined();
    await expect(reconcileDefenses(null)).resolves.toEqual({ created: 0, updated: 0, removed: 0 });
    await expect(reconcileDefenses(undefined)).resolves.toEqual({ created: 0, updated: 0, removed: 0 });
  });
  it("a write failing is logged, not thrown, and the next guardian still reconciles", async () => {
    const w = guardianWorld();
    vi.spyOn(console, "error").mockImplementation(() => {});
    w.host.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await expect(reconcileDefenses(w.scene)).resolves.toMatchObject({ created: 0 });
    expect(console.error).toHaveBeenCalled();
  });
  it("two guardians on one host: the higher value wins each statistic, the other carries no modifier, and the host is the max of all three", async () => {
    const w = guardianWorld({ guardian: { ac: 25 } });
    const g2 = makeStatActor({ id: "g2A", name: "Tattoo", ac: 27, saves: { fortitude: 20, reflex: 1, will: 1 }, flags: { bond: GUARDIAN_BOND("t-h") } });
    w.scene.tokens.set("t-g2", makeToken(w.scene, "t-g2", g2, { hidden: true }));
    w.guardian.saves; // keep both prepared
    await reconcileDefenses(w.scene);
    expect(w.host.armorClass.value).toBe(27);
    expect(w.host.saves.fortitude.mod).toBe(20);
    expect(await reconcileDefenses(w.scene)).toEqual({ created: 0, updated: 0, removed: 0 });
    const owners = effectsOn(w.host).map((e) => e.flags[MODULE][DEFENSE_FLAG].guardianActorId);
    expect(owners).toEqual(["g2A"]);
  });
});

describe.skipIf(!havePack)("the real guardians' numbers (pf2e 8.7.2 pack data) through reconcileDefenses", () => {
  it.each(GUARDIAN_NAMES)("%s bonded to a weaker host: the host's AC and saves become the guardian's, and only where higher", async (name) => {
    const g = packGuardian(name);
    const w = guardianWorld({
      guardian: { name, ac: g.ac, saves: g.saves, hp: g.hp },
      host: { ac: g.ac - 4, saves: { fortitude: g.saves.fortitude + 2, reflex: g.saves.reflex - 5, will: g.saves.will - 1 }, mods: { ac: [modifier({ slug: "cover", modifier: 2, type: "circumstance" })] } },
    });
    await reconcileDefenses(w.scene);
    expect(w.host.armorClass.value).toBe(g.ac);
    expect(w.host.saves.fortitude.mod).toBe(g.saves.fortitude + 2);
    expect(w.host.saves.reflex.mod).toBe(g.saves.reflex);
    expect(w.host.saves.will.mod).toBe(g.saves.will);
  });
});

describe("the hooks: registered by the real registerBondHooks, active GM only, deferred one tick, coalesced per scene", () => {
  const events = ["updateActor", "createItem", "updateItem", "deleteItem", "updateToken", "deleteToken", "updateCombatant", "deleteCombatant"];

  it("registerBondHooks registers the guardian-defense handlers (alongside the bond hooks)", () => {
    const hooks = fakeHooks();
    registerBondHooks(hooks);
    for (const e of events) expect(hooks.handlers.get(e)?.length, e).toBeGreaterThan(0);
    expect(hooks.handlers.get("createRegion")?.length).toBeGreaterThan(0);
  });
  it("registerGuardianDefenseHooks registers the same events itself", () => {
    const hooks = fakeHooks();
    registerGuardianDefenseHooks(hooks);
    for (const e of [...events, "createRegion"]) expect(hooks.handlers.has(e), e).toBe(true);
  });
  it("updateActor of the guardian (a new condition) reconciles on the next tick, not before", async () => {
    vi.useFakeTimers();
    const w = guardianWorld();
    installFoundry({ scenes: [w.scene] });
    const hooks = fakeHooks();
    registerBondHooks(hooks);
    await reconcileDefenses(w.scene);
    w.guardian.mods.ac = [modifier({ slug: "frightened", modifier: -2, type: "status" })];
    await hooks.fire("updateActor", w.guardian, { system: {} });
    expect(ruleSummary(effectsOn(w.host)[0])).toEqual(["ac:5:untyped"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ruleSummary(effectsOn(w.host)[0])).toEqual(["ac:3:untyped"]);
  });
  it.each([
    ["createItem", (w) => [{ type: "effect", parent: w.host }]],
    ["updateItem", (w) => [{ type: "effect", parent: w.host }, {}]],
    ["deleteItem", (w) => [{ type: "effect", parent: w.host }]],
    ["updateToken", (w) => [w.gToken, { hidden: false }]],
    ["deleteToken", (w) => [w.hToken]],
    ["updateCombatant", (w) => [w.hToken.combatant, { defeated: true }]],
    ["deleteCombatant", (w) => [w.gToken.combatant]],
  ])("%s schedules a reconcile of the scene (a stale effect is removed on the next tick, not before)", async (name, args) => {
    vi.useFakeTimers();
    const w = guardianWorld();
    installFoundry({ scenes: [w.scene] });
    const hooks = fakeHooks();
    registerGuardianDefenseHooks(hooks);
    await reconcileDefenses(w.scene);
    w.guardian.mods.ac = [modifier({ slug: "sickened", modifier: -5, type: "status" })]; // the guardian drops to the host's value
    await hooks.fire(name, ...args(w));
    expect(effectsOn(w.host)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(effectsOn(w.host)).toHaveLength(0);
  });
  it("a burst of events reconciles each scene once", async () => {
    vi.useFakeTimers();
    const w = guardianWorld();
    installFoundry({ scenes: [w.scene] });
    const hooks = fakeHooks();
    const reconcile = vi.fn(async () => ({ created: 0, updated: 0, removed: 0 }));
    registerGuardianDefenseHooks(hooks, { reconcile });
    for (let i = 0; i < 5; i++) await hooks.fire("updateActor", w.guardian, {});
    await hooks.fire("createItem", { type: "effect" });
    await vi.advanceTimersByTimeAsync(1);
    expect(reconcile).toHaveBeenCalledTimes(1);
    await hooks.fire("updateActor", w.guardian, {});
    await vi.advanceTimersByTimeAsync(1);
    expect(reconcile).toHaveBeenCalledTimes(2);
  });
  it("a non-GM client does nothing", async () => {
    vi.useFakeTimers();
    const w = guardianWorld();
    installFoundry({ scenes: [w.scene], activeGm: false });
    const hooks = fakeHooks();
    registerBondHooks(hooks);
    await hooks.fire("updateActor", w.guardian, {});
    await vi.advanceTimersByTimeAsync(5);
    expect(effectsOn(w.host)).toHaveLength(0);
  });
  it("a world with no bonded guardian does no scene work", async () => {
    vi.useFakeTimers();
    const w = guardianWorld({ state: "free" });
    delete w.guardian.flags.bond;
    installFoundry({ scenes: [w.scene] });
    const hooks = fakeHooks();
    registerGuardianDefenseHooks(hooks);
    const create = vi.spyOn(w.host, "createEmbeddedDocuments");
    await hooks.fire("updateActor", w.host, {});
    await vi.advanceTimersByTimeAsync(5);
    expect(create).not.toHaveBeenCalled();
  });
});
