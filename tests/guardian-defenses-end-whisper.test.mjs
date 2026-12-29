import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { reconcileDefenses, registerGuardianDefenseHooks, DEFENSE_FLAG, resetWhisperDedupe, resetEndWarnings } from "../scripts/guardian-defenses.mjs";
import { guardianWorld, fakeHooks, installFoundry, MODULE } from "./helpers/guardian-world.mjs";

// #2857 (c): live, a healed hand-bonded pair posted 87 identical "Guardian Defenses end for ..." whispers. Every other Guardian Defenses whisper is deduped
// (#2900); the "end" whisper was not, so any pass that finds a doomed effect it cannot remove posts it again. Hooks fire once per document write, but a
// reconcile is coalesced per scene, so a burst of heal events must not post a burst of "end" whispers either.

const ends = (whispers) => whispers.filter((x) => /Guardian Defenses<\/strong> end/.test(x.content));
const effectsOn = (actor) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[DEFENSE_FLAG]);
let whispers, hooks, w;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  w = guardianWorld();
  whispers = installFoundry({ scenes: [w.scene] });
  hooks = fakeHooks();
  registerGuardianDefenseHooks(hooks);
  resetWhisperDedupe(); resetEndWarnings();
});
afterEach(() => { vi.restoreAllMocks(); });

describe("#2857 the end whisper follows a change, not a pass", () => {
  it("an effect the pass cannot remove (the delete does not take) posts ONE end whisper across repeated passes", async () => {
    await reconcileDefenses(w.scene);
    expect(effectsOn(w.host)).toHaveLength(1);
    w.guardian.system.attributes.hp.value = 0; // the pair ends
    const real = w.host.deleteEmbeddedDocuments;
    w.host.deleteEmbeddedDocuments = async () => []; // the stale item survives
    for (let i = 0; i < 6; i++) await reconcileDefenses(w.scene);
    expect(ends(whispers)).toHaveLength(1);
    w.host.deleteEmbeddedDocuments = real;
  });
  it("a normal end posts one whisper", async () => {
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    await reconcileDefenses(w.scene);
    await reconcileDefenses(w.scene);
    expect(effectsOn(w.host)).toHaveLength(0);
    expect(ends(whispers)).toHaveLength(1);
  });
  it("a pair that ends, is bonded again and ends again inside the window posts both ends", async () => {
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 30;
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    await reconcileDefenses(w.scene);
    expect(ends(whispers)).toHaveLength(2);
  });
  it("a repeat is reported once on the console, naming the host, not hidden", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    w.host.deleteEmbeddedDocuments = async () => [];
    for (let i = 0; i < 6; i++) await reconcileDefenses(w.scene);
    const mine = warn.mock.calls.filter((c) => /found again/.test(String(c[0])));
    expect(mine).toHaveLength(1);
    expect(String(mine[0][0])).toContain(w.host.name);
  });
  it("a normal end logs no warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await reconcileDefenses(w.scene);
    w.guardian.system.attributes.hp.value = 0;
    await reconcileDefenses(w.scene);
    expect(warn).not.toHaveBeenCalled();
  });
});
