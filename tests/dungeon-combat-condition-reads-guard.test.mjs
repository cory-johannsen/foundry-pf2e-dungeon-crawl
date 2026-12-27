// #3602: every direct per-actor condition read left in the frozen dungeon-combat.mjs says why with a `// per-actor: <reason>` marker on its line or the line above.
// The decide-only reads go through combat-condition-reads.mjs (troop-wide); a read that feeds an edit, delete or per-segment create of that same item stays per-actor.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const READ = /\.(?:getCondition|hasCondition)\??\.?\(|\bactor\??\.conditions\b|\.itemTypes\.condition\b/;

/** `{ line, text }` for every line with a direct per-actor condition read and no `// per-actor: <reason>` marker on it or the line above. */
export function unmarkedReads(source) {
  const lines = source.split("\n");
  const out = [];
  lines.forEach((text, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(text) || !READ.test(text)) return;
    const marked = (l) => /\/\/ per-actor: \S/.test(l ?? "");
    if (marked(text) || marked(lines[i - 1])) return;
    out.push({ line: i + 1, text: text.trim() });
  });
  return out;
}

const src = readCombatSource();

describe("dungeon-combat.mjs condition reads (#3602)", () => {
  it("every direct per-actor read carries a per-actor marker with a reason", () => {
    expect(unmarkedReads(src)).toEqual([]);
  });
  it("the five marked reads are the raise (three), the lower loop and the Sustain refresh", () => {
    expect(src.match(/\/\/ per-actor: /g)).toHaveLength(5);
  });
  it("the matcher reports an unmarked read, accepts a marked one (same line or the line above), and ignores comments", () => {
    expect(unmarkedReads("const x = actor.getCondition?.(slug);").map((r) => r.line)).toEqual([1]);
    expect(unmarkedReads("const a = actor.hasCondition?.(\"prone\");\nconst b = Array.from(combatant.actor?.conditions ?? []);").map((r) => r.line)).toEqual([1, 2]);
    expect(unmarkedReads("const x = actor.getCondition?.(slug); // per-actor: edits this item")).toEqual([]);
    expect(unmarkedReads("// per-actor: edits this item\nconst x = actor.getCondition?.(slug);")).toEqual([]);
    expect(unmarkedReads("const x = actor.getCondition?.(slug); // per-actor:")).toHaveLength(1); // no reason
    expect(unmarkedReads("// actor.getCondition?.(slug) is read here\n * actor.getCondition?.(x)")).toEqual([]);
  });
  it("the decide-only reads go through the troop readers, with rethrow where the enclosing try/catch leaves state alone", () => {
    expect(src).toContain('troopPresent(attacker.actor, "prone", { rethrow: true })');
    expect(src).toContain("selfConditionSlugs(combatant.actor)");
    expect(src).toContain("carriedCondition(foe.actor, entry.escalation.whenCarrying, { rethrow: true })");
    // #3972: the ally buff's "already quickened" condition read is gone (RAW one extra action from any mix of sources, restricted-quickened-merge.mjs).
    expect(src).not.toContain('troopPresent(combatant.actor, "quickened"');
    expect(src.match(/troopConditionValueOf\(actor, (?:condition|slug), \{ rethrow: true \}\)/g)).toHaveLength(4);
    expect(src).toContain("conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }), kill: killCombatan"); // the 13th read: TWO_STRIKE_CORE (the spec found 12)
  });
});
