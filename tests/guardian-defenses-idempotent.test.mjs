import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { reconcileDefenses, registerGuardianDefenseHooks, DEFENSE_FLAG, resetWhisperDedupe } from "../scripts/guardian-defenses.mjs";
import { guardianWorld, fakeHooks, installFoundry, MODULE, GUARDIAN_BOND, makeToken } from "./helpers/guardian-world.mjs";
import { Collection, modifier, makeStatActor } from "./helpers/pf2e-statistics.mjs";

// #2900: the guardian-defenses effect was deleted and re-created mid-combat and the "higher values" whisper posted 4+ times.
// Foundry's embedded create/update/delete are ASYNC (the item appears after the server round trip) and each one fires
// createItem / updateItem / deleteItem, which the module's own hooks listen to. These fakes behave like that: the write lands
// after a delay and then fires the registered hooks, so overlapping reconciles show up as repeated whispers.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const effectsOn = (actor) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[DEFENSE_FLAG]);
const made = (whispers) => whispers.filter((w) => /higher values/.test(w.content));
const ended = (whispers) => whispers.filter((w) => /no longer lends/.test(w.content));

/** Makes the actor's embedded writes asynchronous (delay ms) and fire `hooks` like Foundry's own. */
function liveWrites(actor, hooks, delay = 8) {
  const create = actor.createEmbeddedDocuments, update = actor.updateEmbeddedDocuments, del = actor.deleteEmbeddedDocuments;
  actor.createEmbeddedDocuments = async (t, docs) => { await sleep(delay); const out = await create(t, docs); for (const i of out) await hooks.fire("createItem", i, {}, "gm1"); return out; };
  actor.updateEmbeddedDocuments = async (t, ups) => { await sleep(delay); const out = await update(t, ups); for (const i of out) await hooks.fire("updateItem", i, {}, {}, "gm1"); return out; };
  actor.deleteEmbeddedDocuments = async (t, ids) => { await sleep(delay); const items = ids.map((id) => actor.items.get(id)); const out = await del(t, ids); for (const i of items) await hooks.fire("deleteItem", i, {}, "gm1"); return out; };
}

let whispers, hooks, w;
function setup(opts = {}) {
  w = guardianWorld(opts);
  whispers = installFoundry({ scenes: [w.scene] });
  hooks = fakeHooks();
  registerGuardianDefenseHooks(hooks);
  for (const a of [w.host, w.guardian]) liveWrites(a, hooks);
  return w;
}
beforeEach(() => { resetWhisperDedupe(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("#2900 the effect is created once however many events arrive while the write is in flight", () => {
  it("a burst of token/actor/combatant events (the first reconcile still creating) makes ONE effect and ONE whisper, no removal", async () => {
    setup();
    await hooks.fire("updateToken", w.hToken, {}, {}, "gm1");
    await sleep(3);
    await hooks.fire("updateActor", w.host, {}, {}, "gm1"); // arrives while the first create is in flight
    await sleep(3);
    await hooks.fire("updateCombatant", w.hToken.combatant, {}, {}, "gm1");
    await sleep(120);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(1);
    expect(ended(whispers)).toHaveLength(0);
  });
  it("two direct reconciles that overlap create one effect", async () => {
    setup();
    const [a, b] = await Promise.all([reconcileDefenses(w.scene), reconcileDefenses(w.scene)]);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(a.created + b.created).toBe(1);
    expect(made(whispers)).toHaveLength(1);
    expect(ended(whispers)).toHaveLength(0);
  });
  it("an event during the module's own create re-checks afterwards and settles with one effect (event storm of 6 over 60 ms)", async () => {
    setup();
    for (let i = 0; i < 6; i++) { await hooks.fire(i % 2 ? "updateActor" : "updateToken", w.host, {}, {}, "gm1"); await sleep(10); }
    await sleep(150);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(1);
    expect(ended(whispers)).toHaveLength(0);
  });
});

describe("#2900 stable states do not churn (and rule out the other suspects)", () => {
  it("an UNLINKED host token (synthetic actor distinct from the world actor): 3 consecutive reconciles make one effect and no removals", async () => {
    setup();
    const world = { ...w.host, id: "hA", items: new Collection(), itemTypes: { effect: [] } }; // the world actor, not the token's
    globalThis.game.actors = new Collection([["hA", world]]);
    w.hToken.actorLink = false;
    for (let i = 0; i < 3; i++) await reconcileDefenses(w.scene);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(1);
    expect(ended(whispers)).toHaveLength(0);
  });
  it("two guardians on one host: repeated reconciles keep both effects with one whisper each", async () => {
    setup();
    const g2 = makeStatActor({ id: "gB", name: "Second", ac: 23, flags: { bond: GUARDIAN_BOND("t-h") } }); // wins no statistic: AC 25 > 23
    const t2 = makeToken(w.scene, "t-g2", g2, { hidden: true });
    w.scene.tokens.set("t-g2", t2);
    await reconcileDefenses(w.scene);
    const before = made(whispers).length;
    expect(before).toBe(1);
    for (let i = 0; i < 3; i++) await reconcileDefenses(w.scene);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(before);
    expect(ended(whispers)).toHaveLength(0);
  });
  it("a real change: the guardian going downed removes the effect with exactly one end whisper, and nothing more on later events", async () => {
    setup();
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    await hooks.fire("updateActor", w.guardian, {}, {}, "gm1");
    await sleep(100);
    await hooks.fire("updateToken", w.gToken, {}, {}, "gm1");
    await sleep(100);
    expect(effectsOn(w.host)).toHaveLength(0);
    expect(ended(whispers)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(1);
  });
  it("a real change: the guardian's value rising updates the effect once (one more whisper), then settles", async () => {
    setup();
    await reconcileDefenses(w.scene);
    w.guardian.mods.ac = [modifier({ slug: "bless", modifier: 3, type: "status" })]; // AC 25 -> 28
    await hooks.fire("updateActor", w.guardian, {}, {}, "gm1");
    await sleep(100);
    await hooks.fire("updateItem", effectsOn(w.host)[0], {}, {}, "gm1");
    await sleep(100);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(2);
    expect(ended(whispers)).toHaveLength(0);
  });
});
