// #2878: a guard so a NEW module effect source with an initiative-based expiry cannot ship without a decision on whether the combat-end
// sweep (cleanupAgentSelfEffectsPass) removes it. A rounds + null (or round-end) expiry runs on the world clock and needs no decision. Every `expiry: "turn-start" | "turn-end"` site under scripts/ must be
// in a top-level declaration that sets `endsWithCombat` (or calls withEndsWithCombat / withModuleEndsWithCombat, #2905: the same flag for
// an effect that is NOT agent-tagged, which the sweep removes through endsWithCombatOnly), or be on ALLOWED below with a reason. Keyed by
// file + the enclosing top-level declaration's name, never a line number. A stale entry fails too.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

const SCRIPTS = new URL("../scripts/", import.meta.url);
const SITE = /expiry:\s*"turn-(start|end)"/; // an initiative-based expiry; rounds + null expiry runs on the world clock (pf2e calculateRemainingDuration)
const DECL = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=/;
const DECIDED = /endsWithCombat|withEndsWithCombat|withModuleEndsWithCombat/; // #2905: withModuleEndsWithCombat is the flag for an effect that is not agent-tagged

/** file#declaration -> why an undecided round/turn-based duration site is left alone. */
export const ALLOWED = {
  "arcane-shroud.mjs#DURATION": "duration constant; its only user buildArcaneShroudEffect sets endsWithCombat (pinned by combat-end-effect-scope.test.mjs)",
  "save-outcome-effects.mjs#timedEffectDuration": "duration helper; createTimedEffectFromRules adds endsWithCombat by the resulting duration for agent-tagged effects and for an npcAbilityPenalty (#2905); a minutes/hours/days result is world time",
  "combat-leaves.mjs#targetEffectDuration": "duration helper for the #947 mark effect, which carries markTargetTokenUuid and is swept by that already",
  "combat-leaves.mjs#applyNpcExtractBones": "Extract Bones: 1 hour of temporary HP is world time and persists; its Quickened is built by restrictedQuickenedSource (flagged)",
  "combat-leaves.mjs#tinkerFallbackEffectSource": "Tinker: +1 circumstance bonus for 1 minute is world time and persists",
  "battle-medicine.mjs#fallbackImmunity": "1 day immunity (unit days): world time whatever the expiry, so it persists past the combat on purpose (#2905)",
  "no-cause-for-alarm.mjs#buildImmunityEffect": "1 hour immunity (unit hours): world time whatever the expiry, so it persists past the combat on purpose (#2905)",
  "npc-spell-weapon-riders.mjs#breachEffectSource": "pure data; its only creator (combat-leaves-2 weapon rider) builds it through agentSelfEffectSource, which flags it (pinned by combat-end-untagged-effects.test.mjs)",
  "quickened-minute.mjs#quickenedMinuteSource": "#2739: Suck Blood / Chupar Quickened for 1 minute: unit minutes is world time whatever the expiry, so it persists past the combat on purpose (the extra action is seeded only in a combat turn)",
  "npc-timed-self-state.mjs#durationFromSpec": "timedSelfState effects (their flags replace the agent tag) end at their own settle step: endTimedSelfStatesAtCombatEnd settles every round-counted one (endsAtRound) when the combat is deleted; every reviewed seconds spec is a whole number of minutes (world time)",
  "npc-timed-self-state.mjs#buildCrimsonShroudSwirlEffect": "timedSelfState family: its record has endsAtRound, so endTimedSelfStatesAtCombatEnd settles and deletes it at combat end (combat-leaves-3.mjs)",
  "npc-timed-self-state.mjs#buildImbueRighteousnessEffect": "timedSelfState family: fixed 1 round sets endsAtRound, so endTimedSelfStatesAtCombatEnd settles and deletes it at combat end (combat-leaves-3.mjs)",
};

/** The undecided sites of `files` ({ name: text }): [{ key, decided }] for every round/turn-based duration site. */
export function scanSites(files) {
  const out = [];
  for (const [file, text] of Object.entries(files)) {
    const lines = text.split("\n");
    const decls = []; // { name, start, end }
    lines.forEach((l, i) => {
      const m = l.match(DECL);
      if (m) {
        if (decls.length) decls.at(-1).end = i;
        decls.push({ name: m[1] ?? m[2], start: i, end: lines.length });
      }
    });
    const seen = new Set();
    lines.forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l) || !SITE.test(l)) return;
      const d = decls.findLast((x) => x.start <= i);
      const name = d?.name ?? "(top)";
      if (seen.has(name)) return;
      seen.add(name);
      const span = d ? lines.slice(d.start, d.end).join("\n") : "";
      out.push({ key: `${file}#${name}`, decided: DECIDED.test(span) });
    });
  }
  return out;
}

const realFiles = () => Object.fromEntries(readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(new URL(f, SCRIPTS), "utf8")]));

describe("#2878 every round/turn-based effect duration decides about combat end", () => {
  const sites = scanSites(realFiles());
  it("finds the sites at all", () => expect(sites.length).toBeGreaterThan(20));
  it("each site sets endsWithCombat or is allow-listed with a reason", () => {
    const undecided = sites.filter((s) => !s.decided && !ALLOWED[s.key]).map((s) => s.key);
    expect(undecided).toEqual([]);
  });
  it("no allow-list entry is stale, reasonless or already decided", () => {
    const byKey = new Map(sites.map((s) => [s.key, s]));
    const stale = Object.keys(ALLOWED).filter((k) => !byKey.has(k) || byKey.get(k).decided);
    expect(stale).toEqual([]);
    for (const [k, why] of Object.entries(ALLOWED)) expect(why.length, k).toBeGreaterThan(15);
  });
});

describe("#2905 an untagged initiative-based source is held to the same decision", () => {
  const untagged = (body = "") => `export function buildOtherEffect() {\n  return ${body}{ type: "effect", system: { duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } }, flags: { m: { calledShot: true } } }${body ? ")" : ""};\n}\n`;
  it("goes red for an unflagged source that carries no agentSelfEffect at all", () => {
    const sites = scanSites({ "other.mjs": untagged() });
    expect(sites).toEqual([{ key: "other.mjs#buildOtherEffect", decided: false }]);
    expect(sites.filter((x) => !x.decided && !ALLOWED[x.key])).toHaveLength(1);
  });
  it("is green once the untagged source goes through withModuleEndsWithCombat", () => {
    expect(scanSites({ "other.mjs": untagged("withModuleEndsWithCombat(") })[0].decided).toBe(true);
  });
  it("a withModuleEndsWithCombat removed from a real untagged source turns the real scan red", () => {
    for (const [file, key] of [["called-shot.mjs", "calledShotEffectSources"], ["cover-fire.mjs", "rangedPenaltyEffectSource"], ["consume-soul.mjs", "buildConsumeSoulEffect"], ["feint-off-guard-effect.mjs", "buildFeintOffGuardEffect"], ["unleash-psyche.mjs", "buildPsycheEffect"], ["maelstrom-flow.mjs", "buildMaelstromFlowEffect"], ["npc-cast-with-ability.mjs", "balladEffectSource"], ["combat-leaves.mjs", "applyRevealingLight"], ["combat-leaves.mjs", "applyIronCommandExtraDamage"]]) {
      const files = realFiles();
      files[file] = files[file].replaceAll("withModuleEndsWithCombat", "x").replaceAll("endsWithCombat", "y");
      const red = scanSites(files).filter((s) => !s.decided && !ALLOWED[s.key]).map((s) => s.key);
      expect(red, file).toContain(`${file}#${key}`);
    }
  });
  it("the allow-list holds only the sources that stay, each with a reason", () => {
    expect(Object.keys(ALLOWED).sort()).toEqual([
      "arcane-shroud.mjs#DURATION", "battle-medicine.mjs#fallbackImmunity", "combat-leaves.mjs#applyNpcExtractBones", "combat-leaves.mjs#targetEffectDuration",
      "combat-leaves.mjs#tinkerFallbackEffectSource", "no-cause-for-alarm.mjs#buildImmunityEffect", "npc-spell-weapon-riders.mjs#breachEffectSource",
      "npc-timed-self-state.mjs#buildCrimsonShroudSwirlEffect", "npc-timed-self-state.mjs#buildImbueRighteousnessEffect", "npc-timed-self-state.mjs#durationFromSpec",
      "quickened-minute.mjs#quickenedMinuteSource", "save-outcome-effects.mjs#timedEffectDuration",
    ]);
  });
});

describe("#2878 the guard itself", () => {
  const source = (flags) => `export function newEffectSource() {\n  return { type: "effect", system: { duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false } }, flags: { m: { agentSelfEffect: true${flags} } } };\n}\n`;
  it("goes red for a new unflagged round-duration effect source", () => {
    const [s] = scanSites({ "new-effect.mjs": source("") });
    expect(s).toEqual({ key: "new-effect.mjs#newEffectSource", decided: false });
    expect(scanSites({ "new-effect.mjs": source("") }).filter((x) => !x.decided && !ALLOWED[x.key])).toHaveLength(1);
  });
  it("is green once the source sets endsWithCombat", () => {
    expect(scanSites({ "new-effect.mjs": source(", endsWithCombat: true") })[0].decided).toBe(true);
  });
  it("a rounds + null expiry source needs no decision (it expires by world time)", () => {
    expect(scanSites({ "a.mjs": `export const x = () => ({ type: "effect", system: { duration: { value: 1, unit: "rounds", expiry: null } } });\n` })).toHaveLength(0);
  });
  it("catches a turn-end expiry with a non-rounds unit and ignores comments", () => {
    expect(scanSites({ "a.mjs": `export const x = () => ({ duration: { unit: "minutes", expiry: "turn-end" } });\n` })).toHaveLength(1);
    expect(scanSites({ "a.mjs": `// duration: { unit: "rounds" }\nexport const x = 1;\n` })).toHaveLength(0);
  });
  it("a flag removed from a real source turns the real scan red", () => {
    const files = realFiles();
    files["siegebreaker.mjs"] = files["siegebreaker.mjs"].replaceAll("endsWithCombat", "x");
    const red = scanSites(files).filter((s) => !s.decided && !ALLOWED[s.key]).map((s) => s.key);
    expect(red).toContain("siegebreaker.mjs#siegebreakerEffectSource");
  });
});
