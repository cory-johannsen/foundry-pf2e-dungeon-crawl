// #2236: every place that records a reaction (markReactionUsed) plays a sound, so a new caller must be listed here
// on purpose: `sound` is the slot argument the call passes (`none` = the generic reactionUsed slot). A caller
// missing from the table, or a row with no caller, fails with the file and function name. Source scan only.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { readCombatSource } from "./helpers/combat-source.mjs";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));

/** { file, fn, sound, count } rows; `count` defaults to 1. */
const CALLERS = [];
CALLERS.push(
  // #2728 PR 10: executeFastSwallowReaction moved to combat-self-and-casts.mjs (dungeon-combat.mjs has no direct caller any more)
  { file: "combat-self-and-casts.mjs", fn: "executeFastSwallowReaction", sound: "none" },
  // #2728 PR 3: moved to combat-base-reactions.mjs
  { file: "combat-base-reactions.mjs", fn: "executeShoveReaction", sound: "none" }, // #2312 Long-horned Bison Toss
  { file: "combat-base-reactions.mjs", fn: "executeTossMove", sound: "none" }, // #2312 Beheaded Bison Toss
  { file: "combat-base-reactions.mjs", fn: "executeEscapeMove", sound: "none" },
  { file: "combat-base-reactions.mjs", fn: "executeIronCommand", sound: "none" },
  { file: "combat-base-reactions.mjs", fn: "executeElectricReflexesReaction", sound: "none" },
  // #3609: executeStrikeReaction spends through spendReactionFor, which passes the slot it is given (executeStrikeReaction passes reactionSoundSlot(def))
  { file: "extra-reaction.mjs", fn: "spendReactionFor", sound: "sound" },
  // #2388: moved to combat-leaves-4.mjs
  { file: "combat-leaves-4.mjs", fn: "executeAcBonusReaction", sound: "none" },
  { file: "combat-leaves-4.mjs", fn: "commitSaveRerollReaction", sound: "none" },
  // #2728 PR 7: moved to combat-death-and-movement.mjs
  { file: "combat-death-and-movement.mjs", fn: "executeStrideStrikeReaction", sound: "none" }, // #1898 Opportune Dodge
  { file: "combat-death-and-movement.mjs", fn: "executeOtherDeathReaction", sound: "none" },
  { file: "combat-death-and-movement.mjs", fn: "executeCoordinatedChargeReaction", sound: "none" },
  // #2728 PR 6: moved to combat-strike-reactions.mjs
  { file: "combat-strike-reactions.mjs", fn: "executeCounterStrikeReaction", sound: "none" },
  { file: "combat-strike-reactions.mjs", fn: "executeAllyProtectionBody", sound: "none" },
  { file: "combat-strike-reactions.mjs", fn: "executeDeathReaction", sound: "none" },
  // #2728 PR 5: moved to combat-spell-executors.mjs
  { file: "combat-spell-executors.mjs", fn: "spellInterceptDeps", sound: "none" }, // passes the function itself through `deps`
  // #2728 PR 4: moved to combat-ability-reactions.mjs
  { file: "combat-ability-reactions.mjs", fn: "executeSaveConditionReaction", sound: "none" },
  { file: "combat-ability-reactions.mjs", fn: "executeSaveDamageReaction", sound: "none" },
  { file: "combat-ability-reactions.mjs", fn: "executeSaveEffectWithDamageReaction", sound: "none" }, // #1888 Trip Up
  { file: "combat-ability-reactions.mjs", fn: "executeLiberatingStep", sound: "none" },
  // #2388: moved to combat-leaves-3.mjs
  { file: "combat-leaves-3.mjs", fn: "executeCrumble", sound: "none" },
  { file: "combat-leaves-3.mjs", fn: "executeSaveReaction", sound: "none" },
  { file: "combat-leaves-3.mjs", fn: "executeConditionReaction", sound: "none" },
  // #2388: moved to combat-leaves-2.mjs
  { file: "combat-leaves-2.mjs", fn: "executeOverwhelmingLight", sound: "none" },
  { file: "combat-leaves-2.mjs", fn: "executeShieldBlock", sound: '"reactionShieldBlock"' },
  { file: "combat-leaves-2.mjs", fn: "executeEnergyWardReaction", sound: "none" }, // #3336
  { file: "combat-leaves-2.mjs", fn: "commitUnveilSecretReveal", sound: "none" },
  { file: "check-roll-install.mjs", fn: "commitAcBonusReaction", sound: "none" },
  { file: "npc-skill-reaction-rolls.mjs", fn: "commitSkillBoost", sound: "none" }, // #1893
  { file: "npc-skill-reaction-rolls.mjs", fn: "commitSkillRerollRecord", sound: "none" }, // #1893
  { file: "instant-backup.mjs", fn: "offerInstantBackup", sound: "none" }, // #2290 Instant Backup
  { file: "gunslinger-ally-reactions.mjs", fn: "executeInstantReturn", sound: "none" }, // #2288 Instant Return
  { file: "gunslinger-ally-reactions.mjs", fn: "executeFakeOut", sound: "none" }, // #2288 Fake Out
  { file: "gunslinger-ally-reactions.mjs", fn: "executeRedirectingShot", sound: "none" }, // #2288 Redirecting Shot
  { file: "spell-intercept.mjs", fn: "executeSpellCastReaction", sound: "none", count: 2 }, // via deps.markReactionUsed
  { file: "combat-death-and-movement.mjs", fn: "executeSuddenCharge", sound: "none" }, // #2728 PR 7: ALLY_REACTION_GRANT_CORE moved here, and the scan names the last function above it (was dungeon-combat.mjs:executeTwoUnarmedStrikes); #1949: the ALLY_REACTION_GRANT_CORE const passes the function on (the callee, ally-reaction-grants.mjs, passes no slot); the scan names the last function declared above it
  { file: "marshal-stance-riders.mjs", fn: "defaultDeps", sound: "none" }, // #3326 Devrin's Cunning Stance: passes the function through `deps`
  { file: "marshal-stance-riders.mjs", fn: "onDevrinsAttack", sound: "none" }, // #3326: locks the struck enemy's reaction through deps
  { file: "shield-wall.mjs", fn: "defaultDeps", sound: "none" }, // #3983 Shield Wall: executeShieldWall spends through deps.markUsed, the generic slot
  { file: "ally-reaction-grants.mjs", fn: "spend", sound: "none" }, // #1949 I Am the Law! / Bark Orders: via core.markReactionUsed, the generic slot
  { file: "defend-our-union.mjs", fn: "defendOurUnionFor", sound: "none" }, // #4089 Defend Our Union: via core.markReactionUsed, the generic slot (reaction-intercept.mjs passes ALLY_REACTION_GRANT_CORE)
);
/** Deliberate non-callers: npc-ambush.mjs bypasses markReactionUsed (its header says so) and stays silent. */
const NON_CALLERS = ["npc-ambush.mjs"];

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".mjs") ? [p] : [];
  });
}

/** The top-level arguments of the `markReactionUsed(...)` call on `line`, or null when there is no call (a pass-through). */
function callArgs(line) {
  const m = line.match(/markReactionUsed\s*\(/);
  if (!m) return null;
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of line.slice(m.index + m[0].length)) {
    if (ch === "(") depth++;
    if (ch === ")" && depth-- === 0) break;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Every real use of markReactionUsed: call sites (`markReactionUsed(`) and pass-throughs (`markReactionUsed,`), not the definition, imports or comments. */
function scan() {
  const found = [];
  for (const path of walk(SCRIPTS)) {
    const file = relative(SCRIPTS, path);
    let fn = null;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const decl = line.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/);
      if (decl) fn = decl[1];
      const t = line.trim();
      if (!/markReactionUsed\s*[(,]/.test(line)) continue;
      if (/^(\*|\/\/|\/\*|import\b)/.test(t) || /function\s+markReactionUsed\b/.test(line)) continue;
      if (fn === null && /^markReactionUsed,?$/.test(t)) continue; // a name in a top-level import or re-export list (#2388), not a use
      const args = callArgs(line);
      found.push({ file, fn, sound: args ? (args[3] ?? "none") : "none", passThrough: !args });
    }
  }
  return found;
}

describe("markReactionUsed callers (#2236)", () => {
  const found = scan();
  const key = (r) => `${r.file}:${r.fn}`;

  it("every caller in scripts/ is listed, with the count of call sites", () => {
    const want = new Map(CALLERS.map((r) => [key(r), r.count ?? 1]));
    const got = new Map();
    for (const r of found) got.set(key(r), (got.get(key(r)) ?? 0) + 1);
    const unlisted = [...got].filter(([k]) => !want.has(k)).map(([k, n]) => `${k} (${n})`);
    const missing = [...want].filter(([k]) => !got.has(k)).map(([k]) => k);
    const wrongCount = [...want].filter(([k, n]) => got.has(k) && got.get(k) !== n).map(([k, n]) => `${k}: expected ${n}, found ${got.get(k)}`);
    expect(unlisted, `callers missing from the table (add them with their sound slot): ${unlisted.join(", ")}`).toEqual([]);
    expect(missing, `table rows with no caller: ${missing.join(", ")}`).toEqual([]);
    expect(wrongCount).toEqual([]);
  });

  it("each caller passes the sound slot the table says", () => {
    for (const row of CALLERS) {
      for (const r of found.filter((f) => key(f) === key(row))) {
        if (r.passThrough) continue; // the function is passed on; its callee passes no slot (generic)
        expect(r.sound, `${key(row)} should pass ${row.sound}`).toBe(row.sound);
      }
    }
  });

  it("only the two named reactions pass a slot", () => {
    expect(CALLERS.filter((r) => r.sound !== "none").map((r) => r.fn).sort()).toEqual(["executeShieldBlock", "spendReactionFor"]);
    const src = readCombatSource();
    expect(src).toContain("await spendReactionFor(combat, reactor, mover, reactionSoundSlot(def), { reactiveStrike: def.id === \"reactive-strike\" })"); // #3609
  });

  it("the deliberate non-callers stay non-callers", () => {
    for (const f of NON_CALLERS) expect(found.filter((r) => r.file === f)).toEqual([]);
  });
});
