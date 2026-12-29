import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { reconcileDefenses, DEFENSE_FLAG, resetWhisperDedupe, resetEndWarnings } from "../scripts/guardian-defenses.mjs";
import { guardianWorld, installFoundry, MODULE } from "./helpers/guardian-world.mjs";
import { Collection } from "./helpers/pf2e-statistics.mjs";

// #2857: live, a hand-bonded pair's host effect was created and deleted about every 300 ms (29 ids in 12 s) with linked tokens and no combat; the whispers were
// 39 "end" to 1 "higher values". The reconcile of a scene also reads the effects of EVERY world actor (a deleted host token's linked actor), and treats one
// that this scene does not want as doomed. With a second scene holding another bonded pair, each scene's pass deleted the other scene's effect, and the next
// pass of that scene created it again: a flip-flop. The effect creation whisper hid behind the dedupe key the other scene's delete had not cleared (hence 39:1).

const effectsOn = (actor) => actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[DEFENSE_FLAG]);
const ends = (whispers) => whispers.filter((x) => /Guardian Defenses<\/strong> end/.test(x.content));

let whispers, a, b;
function twoScenes() {
  a = guardianWorld();
  b = guardianWorld({ guardian: { id: "gB", name: "Other Guard" }, host: { id: "hB", name: "Other Host" } });
  b.scene.id = "s2";
  for (const t of b.tokens) t.parent = b.scene;
  whispers = installFoundry({ scenes: [a.scene, b.scene] });
  globalThis.game.actors = new Collection([[a.host.id, a.host], [a.guardian.id, a.guardian], [b.host.id, b.host], [b.guardian.id, b.guardian]]);
  resetWhisperDedupe(); resetEndWarnings();
}
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); twoScenes(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("#2857 a scene's pass leaves another scene's effect alone", () => {
  it("two scenes with DIFFERENT actors, each its own bonded pair (the live setup: a scratch scene beside a real dungeon): alternating passes settle with one effect on each host and no end whisper", async () => {
    for (let i = 0; i < 4; i++) { await reconcileDefenses(a.scene); await reconcileDefenses(b.scene); }
    expect(effectsOn(a.host)).toHaveLength(1);
    expect(effectsOn(b.host)).toHaveLength(1);
    expect(ends(whispers)).toHaveLength(0);
  });
  it("a host whose own pair ended is still cleaned up by its scene's pass, even with another scene present", async () => {
    await reconcileDefenses(a.scene);
    await reconcileDefenses(b.scene);
    a.guardian.system.attributes.hp.value = 0;
    await reconcileDefenses(a.scene);
    expect(effectsOn(a.host)).toHaveLength(0);
    expect(effectsOn(b.host)).toHaveLength(1);
  });
  it("an effect left on a world actor with no token on any scene (a deleted host token) is still removed", async () => {
    await reconcileDefenses(a.scene);
    a.scene.tokens.delete("t-h");
    await reconcileDefenses(b.scene);
    expect(effectsOn(a.host)).toHaveLength(0);
    expect(ends(whispers)).toHaveLength(1);
  });
  it("the same linked host on two scenes, bonded on one only: the other scene's pass keeps the effect", async () => {
    await reconcileDefenses(a.scene);
    const copy = { ...a.hToken, id: "t-h2", parent: b.scene };
    b.scene.tokens.set("t-h2", copy);
    for (let i = 0; i < 3; i++) { await reconcileDefenses(b.scene); await reconcileDefenses(a.scene); }
    expect(effectsOn(a.host)).toHaveLength(1);
    expect(ends(whispers)).toHaveLength(0);
  });
  it("another scene that bonds a DIFFERENT guardian to the same host does not keep this guardian's ended effect", async () => {
    await reconcileDefenses(a.scene);
    const g2 = guardianWorld({ guardian: { id: "gC", name: "Third" } });
    const tok = { ...g2.gToken, id: "t-c", actor: g2.guardian, parent: b.scene };
    g2.guardian.flags = g2.guardian.flags ?? {};
    b.scene.tokens.set("t-c", tok);
    const copy = { ...a.hToken, id: "t-h3", parent: b.scene };
    b.scene.tokens.set("t-h3", copy);
    b.guardian.getFlag = (m, k) => (k === "bond" ? { hostTokenId: "t-h3", state: "bonded" } : null);
    a.guardian.system.attributes.hp.value = 0; // a's pair ends
    await reconcileDefenses(a.scene);
    expect(effectsOn(a.host).filter((e) => e.flags[MODULE][DEFENSE_FLAG].guardianActorId === "gA")).toHaveLength(0);
  });
  it("a scene that cannot be read is not a reason to keep an effect: the unwanted effect is still removed", async () => {
    await reconcileDefenses(a.scene);
    a.guardian.system.attributes.hp.value = 0;
    const broken = { id: "bad", get tokens() { throw new Error("boom"); } };
    globalThis.game.scenes = new Collection([[a.scene.id, a.scene], ["bad", broken]]);
    await reconcileDefenses(a.scene);
    expect(effectsOn(a.host)).toHaveLength(0);
  });
});
