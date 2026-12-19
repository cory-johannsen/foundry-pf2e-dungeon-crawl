import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { reconcileDefenses, registerGuardianDefenseHooks, DEFENSE_FLAG, resetWhisperDedupe } from "../scripts/guardian-defenses.mjs";
import { guardianWorld, fakeHooks, installFoundry, MODULE } from "./helpers/guardian-world.mjs";

// #2900 (burst): live, one bond posted "uses <guardian>'s higher values" 12 times in ~5 s (bursts of 3-6 within 250 ms) while the
// effect item stayed single and stable. The whisper must follow a CHANGE of the effect, not every pass. The live item's rules are
// the system's, not ours: `selector` an array, extra keys (priority, predicate), `value` possibly a string (compendium/source
// shape: selector "ac", value a number). Live shape UNVERIFIED against a real item (none in the world on 2026-12-19; read from the
// pf2e FlatModifier schema: `selector` is an ArrayField), so a fixture carries both shapes.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const effectsOn = (actor) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[DEFENSE_FLAG]);
const made = (whispers) => whispers.filter((w) => /higher values/.test(w.content));

const liveRule = (r) => ({ ...r, selector: [].concat(r.selector), value: String(r.value), priority: 100, predicate: [], fromEquipment: false });
/** Embedded writes land in the system's shape (what the live item then holds) and fire the module's own hooks. */
function liveShaped(actor, hooks) {
  const create = actor.createEmbeddedDocuments, update = actor.updateEmbeddedDocuments;
  actor.createEmbeddedDocuments = async (t, docs) => {
    const out = await create(t, docs.map((d) => ({ ...d, system: { ...d.system, rules: d.system.rules.map(liveRule) } })));
    for (const i of out) await hooks.fire("createItem", i, {}, "gm1");
    return out;
  };
  actor.updateEmbeddedDocuments = async (t, ups) => {
    const out = await update(t, ups.map((u) => ({ ...u, "system.rules": u["system.rules"]?.map(liveRule) })));
    for (const i of out) await hooks.fire("updateItem", i, {}, {}, "gm1");
    return out;
  };
}

let whispers, hooks, w;
function setup() {
  w = guardianWorld();
  whispers = installFoundry({ scenes: [w.scene] });
  hooks = fakeHooks();
  registerGuardianDefenseHooks(hooks);
  liveShaped(w.host, hooks);
  resetWhisperDedupe();
}
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); setup(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("#2900 the whisper follows a change, not a pass", () => {
  it("an item whose live rules are system-shaped is a no-op: a burst of events inside 250 ms posts ONE whisper in all", async () => {
    await reconcileDefenses(w.scene);
    expect(made(whispers)).toHaveLength(1);
    for (let i = 0; i < 6; i++) { await hooks.fire(i % 2 ? "updateActor" : "updateItem", w.host, {}, {}, "gm1"); await sleep(30); }
    await sleep(120);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(1);
  });
  it("direct repeated passes on the live-shaped item write nothing and whisper nothing", async () => {
    await reconcileDefenses(w.scene);
    const upd = vi.spyOn(w.host, "updateEmbeddedDocuments");
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await reconcileDefenses(w.scene));
    expect(upd).not.toHaveBeenCalled();
    expect(r.every((x) => x.updated === 0 && x.created === 0)).toBe(true);
    expect(made(whispers)).toHaveLength(1);
  });
  it("a write that never converges (the system rewrites the rules) still posts one whisper for the same content in a burst", async () => {
    await reconcileDefenses(w.scene);
    const item = effectsOn(w.host)[0];
    w.host.updateEmbeddedDocuments = async () => { item.system.rules = [{ key: "FlatModifier", selector: ["ac"], type: "untyped", slug: "guardian-higher-defenses", value: 1 }]; return [item]; };
    item.system.rules = [{ key: "FlatModifier", selector: ["ac"], type: "untyped", slug: "guardian-higher-defenses", value: 1 }];
    for (let i = 0; i < 5; i++) await reconcileDefenses(w.scene);
    expect(made(whispers)).toHaveLength(1);
  });
  it("a genuine change (guardian value rises) posts one more whisper, once", async () => {
    await reconcileDefenses(w.scene);
    const { modifier } = await import("./helpers/pf2e-statistics.mjs");
    w.guardian.mods.ac = [modifier({ slug: "bless", modifier: 3, type: "status" })];
    for (let i = 0; i < 3; i++) await reconcileDefenses(w.scene);
    await sleep(50);
    expect(made(whispers)).toHaveLength(2);
  });
  it("only the guardian token id changing updates the item silently (no whisper)", async () => {
    await reconcileDefenses(w.scene);
    const item = effectsOn(w.host)[0];
    item.flags[MODULE][DEFENSE_FLAG].guardianTokenId = "old-token";
    resetWhisperDedupe(); // the gate itself, not the window, keeps it silent
    await reconcileDefenses(w.scene);
    expect(made(whispers)).toHaveLength(1);
    expect(item.flags[MODULE][DEFENSE_FLAG].guardianTokenId).toBe("t-g");
  });
  it("a guardian that ends and is bonded again with the same values (inside the window) whispers again", async () => {
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 30;
    await reconcileDefenses(w.scene);
    expect(effectsOn(w.host)).toHaveLength(1);
    expect(made(whispers)).toHaveLength(2);
  });
});
