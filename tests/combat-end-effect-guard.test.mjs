// #2878: a guard so a NEW module effect source with an initiative-based expiry cannot ship without a decision on whether the combat-end
// sweep (cleanupAgentSelfEffectsPass) removes it. A rounds + null (or round-end) expiry runs on the world clock and needs no decision. Every `expiry: "turn-start" | "turn-end"` site under scripts/ must be
// in a top-level declaration that sets `endsWithCombat` (or calls withEndsWithCombat), or be on ALLOWED below with a reason. Keyed by
// file + the enclosing top-level declaration's name, never a line number. A stale entry fails too.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

const SCRIPTS = new URL("../scripts/", import.meta.url);
const SITE = /expiry:\s*"turn-(start|end)"/; // an initiative-based expiry; rounds + null expiry runs on the world clock (pf2e calculateRemainingDuration)
const DECL = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=/;
const DECIDED = /endsWithCombat|withEndsWithCombat/;

const NOT_SWEPT = "not tagged agentSelfEffect: the combat-end sweep never reads it (own end rules); whether it should is a separate decision (#2878 question)";
/** file#declaration -> why an undecided round/turn-based duration site is left alone. */
export const ALLOWED = {
  "arcane-shroud.mjs#DURATION": "duration constant; its only user buildArcaneShroudEffect sets endsWithCombat (pinned by combat-end-effect-scope.test.mjs)",
  "save-outcome-effects.mjs#timedEffectDuration": "duration helper; createTimedEffectFromRules adds endsWithCombat by the resulting duration for agent-tagged effects",
  "combat-leaves.mjs#targetEffectDuration": "duration helper for the #947 mark effect, which carries markTargetTokenUuid and is swept by that already",
  "combat-leaves.mjs#applyNpcExtractBones": "Extract Bones: 1 hour of temporary HP is world time and persists; its Quickened is built by restrictedQuickenedSource (flagged)",
  "combat-leaves.mjs#tinkerFallbackEffectSource": "Tinker: +1 circumstance bonus for 1 minute is world time and persists",
  "battle-medicine.mjs#fallbackImmunity": "1 day immunity: world time, persists; " + NOT_SWEPT,
  "called-shot.mjs#calledShotEffectSources": NOT_SWEPT,
  "combat-leaves.mjs#applyRevealingLight": NOT_SWEPT,
  "combat-leaves.mjs#applyIronCommandExtraDamage": NOT_SWEPT,
  "consume-soul.mjs#buildConsumeSoulEffect": NOT_SWEPT,
  "cover-fire.mjs#duckAcEffectSource": NOT_SWEPT,
  "cover-fire.mjs#rangedPenaltyEffectSource": NOT_SWEPT,
  "feint-off-guard-effect.mjs#buildFeintOffGuardEffect": NOT_SWEPT,
  "maelstrom-flow.mjs#buildMaelstromFlowEffect": "deliberately not agentSelfEffect: destroys at its natural world-time expiry",
  "no-cause-for-alarm.mjs#buildImmunityEffect": "1 hour immunity: world time, persists; " + NOT_SWEPT,
  "npc-cast-with-ability.mjs#balladEffectSource": "agentSelfEffect is stripped on purpose: a 1 minute boon ends by its own duration (#1249)",
  "npc-spell-weapon-riders.mjs#breachEffectSource": NOT_SWEPT,
  "npc-timed-self-state.mjs#durationFromSpec": "timedSelfState effects are deliberately not agentSelfEffect: they end at their own settle step",
  "npc-timed-self-state.mjs#buildCrimsonShroudSwirlEffect": "timedSelfState family, deliberately not agentSelfEffect",
  "npc-timed-self-state.mjs#buildImbueRighteousnessEffect": "timedSelfState family, deliberately not agentSelfEffect",
  "unleash-psyche.mjs#buildPsycheEffect": NOT_SWEPT,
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
