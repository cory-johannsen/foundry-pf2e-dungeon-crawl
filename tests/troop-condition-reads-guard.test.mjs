// #3480: a troop is one creature, so a condition read on an actor must cover every segment (troopHasCondition / troopConditionValue /
// troopConditions in troop-segments.mjs, or actorHasCondition / actorConditionValue in combat-primitives.mjs). This scans every scripts/*.mjs
// for a DIRECT read (`.hasCondition(`, `.getCondition(`, `<actor>.conditions`, `itemTypes.condition`) and fails on one that is not on the
// allow-list. An allow-list row is a site that reads the condition ITEM it then changes or deletes (the write already reaches every segment,
// #3445/#3479) or a deliberate per-actor read, with the reason; the count is exact, so a new direct read in an allowed file fails too.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

const SCRIPTS = new URL("../scripts/", import.meta.url);
/** Files that implement the troop-aware reads themselves. */
const IMPLEMENTATION = new Set(["combat-primitives.mjs", "troop-segments.mjs"]);
/** A direct actor condition read. `<anything>actor.conditions` covers actor, targetActor, c.actor?.conditions; spec/degree/block `.conditions` lists are data and do not match. */
export const DIRECT_READ = /\.(?:hasCondition|getCondition)\??\.?\(|[aA]ctor\??\.conditions\b|itemTypes\??\.condition\b/;
/** A dependency call (`d.hasCondition(`, `deps.hasCondition(`: the caller injects the reader, whose default is the converted helper) and pf2e's `ConditionManager.getCondition(` (a compendium lookup) read no actor. */
const NOT_AN_ACTOR_READ = /\b(d|deps|core)\??\.hasCondition\??\.?\(|ConditionManager\??\.getCondition\??\.?\(/g;
/** `actor.conditions == null` and friends only ask whether the conditions are readable; they read no condition. */
const READABILITY_CHECK = /conditions\s*[!=]=\s*null/;

/** file -> { count, reason }: the direct reads that stay per-actor on purpose. */
export const ALLOWED = {
  "npc-condition-expiry.mjs": { count: 2, reason: "records the id of the condition item it just created on the target actor and later finds that recorded item to delete it (per-actor, the id is the target)" },
  "aura-linked-save.mjs": { count: 2, reason: "reads the condition items it records/restores for the aura's own prior state on that actor (a write target), and whether that actor still has the state it stored" },
  "npc-aura-enter-hooks.mjs": { count: 1, reason: "lists the condition items on the actor it is deleting aura-granted conditions from (it deletes those items)" },
  "npc-ongoing-execute.mjs": { count: 3, reason: "records the ids of the condition items it just created on the target actor and checks its own grants there (per-actor, to delete them later)" },
  "npc-ended-by-execute.mjs": { count: 2, reason: "records the ids of the condition items it just created on the target actor (the ids later delete them)" },
  "giant-ant-army.mjs": { count: 1, reason: "finds the one condition item by id on the target actor to delete it" },
  "combat-leaves.mjs": { count: 5, reason: "the antagonize-clear handler reads the Frightened state of the actor whose condition item was just deleted (per-actor event); the timed-condition reduce and drawback edit the item they found; the persistent-damage recovery deletes the item it found; the escalation raise reads the item it then raises" },
  "combat-leaves-2.mjs": { count: 2, reason: "reads the Frightened item it then lowers on that actor, and the existing condition item it then edits" },
  "sustaining-steel.mjs": { count: 1, reason: "persistentConditions returns the items its caller rolls recovery for or removes on that actor" },
  "no-cause-for-alarm.mjs": { count: 2, reason: "frightenedValueOf reads the Frightened item it then reduces on that actor" },
  "timed-fatigued.mjs": { count: 1, reason: "checks the Fatigued item the module itself granted on that actor (its own write)" },
  "npc-move-trailing.mjs": { count: 1, reason: "reads the Grabbed/Restrained it just raised on that actor" },
  "fascinated-ends.mjs": { count: 3, reason: "reads the Fascinated item on that actor to lower or remove it (it writes the item it read)" },
  "ongoing-schedule.mjs": { count: 2, reason: "reads the grant condition item on that actor to record or raise it (it writes the item it read)" },
  "curse-hooks.mjs": { count: 1, reason: "reads the condition value on that actor to raise it by a delta (a write to that actor's own item)" },
  "pleroma-spheres.mjs": { count: 1, reason: "sets a module flag on the Blinded item it just applied to that victim" },
  "foundry-api.mjs": { count: 2, reason: "the module's own decrease-condition and clear-all-conditions API: it reads the condition items on the actor id it was handed in order to change or delete them" },
  "npc-basic-burst-execute.mjs": { count: 2, reason: "#3828: records the ids of the condition items it just created on the victim (the ids later end them through the Escape record), and reads that one item to tell it from one the creature already had" },
  "npc-ended-by.mjs": { count: 4, reason: "tests whether the condition items it recorded by id (grantedItemIds, and per troop segment grantedBySegment keyed by segment token id, #4393, #4448: the escaping segment and each other segment) are still on that actor, to end them" },
  "sound-mimicry.mjs": { count: 2, reason: "records the ids of the condition items it created on the target actor, and the ids already there, to tell which ones its own applyDegree created" },
  "suspend-soul.mjs": { count: 1, reason: "reads a dying creature's own Dying item value (a creature is never a troop while dying)" },
  "npc-suspended-effects.mjs": { count: 1, reason: "reads the Dying condition of the creature drawing its Death Gasp breath (a dying creature is not a troop)" },
  "stance-requirements.mjs": { count: 1, reason: "the readability guard (null when the conditions cannot be iterated) in front of troopHasCondition" },
  "combat-ability-reactions.mjs": { count: 1, reason: "#2728 PR 4: the Sustain refresh check moved here from dungeon-combat.mjs (marked `// per-actor:`)" },
  "combat-spell-executors.mjs": { count: 3, reason: "#2728 PR 5: the raise (two) and lower reads that edit the segment's own condition item moved here from dungeon-combat.mjs (marked `// per-actor:`)" },
  "combat-npc-abilities.mjs": { count: 1, reason: "#2728 PR 9: the raise read that edits the segment's own condition item moved here from dungeon-combat.mjs (marked `// per-actor:`); dungeon-combat.mjs now has none" },
};

/** The flagged lines of one file's source: `[{ line, text }]`. */
export function directReads(text) {
  return text
    .split("\n")
    .map((t, i) => ({ line: i + 1, text: t }))
    .filter(({ text: t }) => !/^\s*(\/\/|\*|\/\*)/.test(t) && DIRECT_READ.test(t.replace(NOT_AN_ACTOR_READ, "")) && !READABILITY_CHECK.test(t));
}

const files = readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs") && !IMPLEMENTATION.has(f));
const found = Object.fromEntries(files.map((f) => [f, directReads(readFileSync(new URL(f, SCRIPTS), "utf8"))]).filter(([, r]) => r.length));

describe("direct condition reads (#3480)", () => {
  it("every direct read outside the implementation files is on the allow-list, with an exact count", () => {
    const unlisted = Object.entries(found).filter(([f]) => !ALLOWED[f]).map(([f, r]) => `${f}: ${r.map((x) => x.line).join(",")}`);
    expect(unlisted, `convert to troopHasCondition / troopConditionValue / troopConditions or add an allow-list row with a reason:\n${unlisted.join("\n")}`).toEqual([]);
    const wrong = Object.entries(ALLOWED).filter(([f, a]) => (found[f]?.length ?? 0) !== a.count).map(([f, a]) => `${f}: expected ${a.count}, found ${found[f]?.length ?? 0}`);
    expect(wrong).toEqual([]);
  });
  it("every allow-list row has a reason", () => {
    for (const [f, a] of Object.entries(ALLOWED)) expect(a.reason.length, f).toBeGreaterThan(20);
  });
  it("the scan is not vacuous: it flags synthetic direct reads and skips data lists, comments and readability checks", () => {
    expect(directReads("const x = actor.hasCondition('prone');").length).toBe(1);
    expect(directReads("const x = c.actor?.getCondition('frightened');").length).toBe(1);
    expect(directReads("const l = Array.from(targetActor?.conditions ?? []);").length).toBe(1);
    expect(directReads("const l = actor?.itemTypes?.condition;").length).toBe(1);
    expect(directReads("const l = degree.conditions.map((c) => c.slug);").length).toBe(0);
    expect(directReads("block.conditions?.some(x);").length).toBe(0);
    expect(directReads("// actor.hasCondition('prone')").length).toBe(0);
    expect(directReads("allyDeafened: ally.actor?.conditions == null ? null : x,").length).toBe(0);
  });
});
