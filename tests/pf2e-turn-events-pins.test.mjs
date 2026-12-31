// #4370: the pf2e 8.7.2 behaviours scripts/pf2e-turn-events.mjs relies on, pinned over pf2e's own source so an upgrade that moves them fails loudly. The pf2e checkout (the helper's root) is a
// sparse one (packs only) locally and in CI, so these SKIP unless the source is present: set PF2E_SRC_DIR (or check out `src/module/encounter` into the checkout's src) to run them.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import path from "node:path";

const SRC = process.env.PF2E_SRC_DIR || path.join(resolvePf2eDataDir().root, "src");
const doc = path.join(SRC, "module/encounter/document.ts");
const cmb = path.join(SRC, "module/encounter/combatant.ts");
const present = existsSync(doc) && existsSync(cmb);
const d = present ? describe : describe.skip;

d("pf2e 8.7.2 turn events the #4370 wait mirrors", () => {
  const D = present ? readFileSync(doc, "utf8") : "";
  const C = present ? readFileSync(cmb, "utf8") : "";
  it("_onStartTurn skips onStartTurn when combatant.roundOfLastTurn === context.round", () => {
    expect(D).toMatch(/const alreadyWent = typeof context\.round === "number" && combatant\.roundOfLastTurn === context\.round;\s*if \(!alreadyWent\) await combatant\.onStartTurn\(\);/);
  });
  it("_onEndTurn skips when not started, skipped, or roundOfLastTurnEnd === context.round", () => {
    expect(D).toMatch(/if \(!this\.started \|\| context\.skipped\) return;/);
    expect(D).toMatch(/roundOfLastTurnEnd === context\.round;\s*if \(!alreadyWent\) return combatant\.onEndTurn\(\{ round: context\.round \}\);/);
  });
  it("_onStartTurn recharges the OTHER combatants un-awaited (the residual the wait cannot cover)", () => {
    expect(D).toMatch(/if \(combatant !== otherCombatant\) otherCombatant\.actor\?\.recharge\(\{ duration: "turn" \}\);/);
  });
  it("onStartTurn fires pf2e.startTurn LAST, after the actor update and the effect events", () => {
    const body = C.slice(C.indexOf("async onStartTurn()"), C.indexOf("async onEndTurn("));
    expect(body.indexOf("#performActorUpdates(eventType)")).toBeGreaterThan(-1);
    expect(body.indexOf('Hooks.callAll("pf2e.startTurn", this, encounter, game.user.id)')).toBeGreaterThan(body.indexOf("#performActorUpdates(eventType)"));
  });
  it("onEndTurn awaits the roundOfLastTurnEnd update, then fires pf2e.endTurn with the combatant first", () => {
    const body = C.slice(C.indexOf("async onEndTurn("), C.indexOf("override prepareBaseData"));
    expect(body).toMatch(/await this\.update\(\{ \[`flags\.\$\{SYSTEM_ID\}\.roundOfLastTurnEnd`\]: round \}\);\s*Hooks\.callAll\("pf2e\.endTurn", this, encounter, game\.user\.id\);/);
  });
  it("the unconditional actor.update in the turn-start actor updates", () => {
    expect(C).toMatch(/await actor\.update\(actorUpdates\);/);
  });
});
