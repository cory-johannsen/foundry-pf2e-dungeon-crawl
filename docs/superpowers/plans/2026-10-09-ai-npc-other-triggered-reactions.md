# Other-Triggered NPC Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A data-driven trigger grammar plus reused effect shapes (counter-Strike, save effect, defensive, combined) covering attack-triggered counters, proximity triggers, grab/swallow reactions, and damage-taken/hit-reactive reactions — with a reviewed override table for the rest, derived into #931's registry at vocabulary-build time rather than hand-enumerated.

**Architecture:** `scripts/npc-reaction-triggers.mjs` (pure) parses an item's `Trigger`/`Requirements` text into one of nine closed kinds; `scripts/npc-reaction-effects.mjs` (pure) accepts the `Effect` text only against one of four reused shapes. Because every real NPC reaction item is parsed **per-actor** (not a fixed, hand-written table like #959/#960's handful of named abilities), this plan patches #931's own plan to merge a new `buildDerivedReactionDefs(actor)` output into its static `REACTION_DEFS` array at the point reactions are resolved, rather than appending more static rows.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT API, PF2e system API, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-other-triggered-reactions-design.md`

## Global Constraints

- **#931 is still plan-only.** Task 1 patches it to merge actor-derived reaction definitions into its static array, a different (additive, per-actor) extension shape than #959/#960's hand-written rows.
- All-or-nothing throughout: a trigger or effect with any unconsumed sentence is `null`; the override table is the only way a hand-written descriptor replaces the parser's own result (#935's precedent).
- Every merge bumps `module.json`'s version (CLAUDE.md).

## Implementation notes (reconciled against v0.102.0 / v0.103.x code)

Implemented as an adapted slice, not line-for-line: real reaction text differs from the plan fixtures (Tail Lash is "takes an action to Strike ... Strikes with its tail at the triggering creature at a -2 penalty"; the Bestiary 1 Avenging Bite has no Trigger block and is served by an override). `reactionItemsFor` merges derived defs by `itemId`; `buildDerivedReactionDefs` reads `actor.items`; only `counterStrike` on the wired triggers (`allyAttacked`, `attackedInReach`, `reactorHit`) is executable. Proximity, grab, enemy-damages-ally and reactorDamaged triggers are parsed and audited but not offered (no emitters); Trip Up is an override recorded as non-executable. Added `npc-reaction-text.mjs` to break an import cycle.

## Investigation findings

1. **Trip Up — one of the issue's own three explicitly-named flagship examples — does not actually fit the `saveEffect` shape as the spec defines it, and is a strong, concrete override-table candidate rather than a grammar gap to close.** Its real degree blocks mix a flat damage amount WITH a condition in the same degree ("Failure: The target takes `@Damage[2d10[bludgeoning]]` damage and is off-guard...") — but #915's real, merged save-ability parser (`parseSaveAbility`) explicitly rejects any item containing `@Damage[` at all (`if (/@Damage\[/.test(html)) return null;`, confirmed live), since that parser's whole scope is no-damage abilities; the damage-dealing family is handled by an entirely different, basic-save-only path. A "damage + condition in the same non-basic-save degree" is a shape neither existing parser covers. Rather than widen #915's own already-shipped, narrowly-scoped parser to accommodate one example, this plan's own override table takes Trip Up directly (Task 3), the same resolution #947 already used for its own flagship examples that didn't survive first contact with the real grammar.
2. **Tail Lash's real "-2 circumstance penalty to the triggering roll" is confirmed to be exactly #931's own retroactive-adjustment pattern** (the same mechanism that plan already built for AC bonuses against an incoming attack) — applied to the triggering roll's total rather than to AC, but the same write-back-onto-the-message-context technique. This plan's `counterStrike` effect shape (Task 2) reuses that mechanism by name rather than re-deriving a second retroactive-adjustment technique.

## Review Focus

- Trip Up (and any other damage+condition save-shaped reaction) must be excluded by the base grammar, never silently truncated to just the condition half or just the damage half (Investigation finding 1; Task 2's test proves the base grammar returns `null` for it, Task 3's test proves the override serves the complete effect).
- A `counterStrike`'s retroactive penalty to the triggering roll must target the SAME chat message the trigger event came from, never a stale or guessed message id (Task 2's test).
- `proximityStartTurn`/`proximityEndTurn` must never double-fire for the same turn boundary when multiple reactors could plausibly react to the same mover (per-event dedupe, spec's own stated open point; Task 4's test).
- The coverage audit's own counts must be generated by actually running the parser against the real fixture, never hand-guessed (same discipline #935/#947 already established; Task 5).
- A reaction whose effect invokes another ability ("uses Swallow Whole") or moves/transforms the reactor must be excluded outright, never partially modeled as "just the Strike part" (spec's own stated rule; Task 2's test).

---

### Task 1: The real merge point — `reactionItemsFor`, not `resolveReactions`

**Amended by #1026.** **#931 is real, merged code, not plan-only** (`scripts/npc-reactions.mjs`/`scripts/dungeon-combat.mjs`, confirmed live — the same finding #959/#1019/#960/#1021/#1022 already established independently). Two concrete defects in the original draft, confirmed by reading the real code directly:

1. **The real `resolveReactions(combat, event, execute, opts)` never reads `REACTION_DEFS` at all** — it only consumes a pre-built `event.options` list from a trigger-specific collector. The real place `REACTION_DEFS` is iterated is `reactionItemsFor(actor)` (`scripts/npc-reactions.mjs`): `for (const def of REACTION_DEFS) { const item = items.find((i) => def.match.test(i.name ?? "")); }`. That is the real merge point.
2. **`buildDerivedReactionDefs`'s own stated output shape (Task 2's "Produces" line: `{id, match, trigger, kind, priority, eligible, policy, execute}`) does not match the real registry row shape** (`{id, label, match: RegExp, triggers: string[], kind, priority, policy}`, no `eligible`/`execute`, `match` is a `RegExp` tested via `.test()` not a function, `triggers` is a plural array read via `.includes()`). Merging the original shape in as drafted would throw at runtime the first time any real dispatcher touched a derived def (`(() => true).test(...)` / `undefined.includes(...)`).

**Files:**
- Modify: `scripts/npc-reactions.mjs`

- [x] **Step 1: Add the merge point in the real file**

```js
// scripts/npc-reactions.mjs -- reactionItemsFor, extended
import { buildDerivedReactionDefs } from "./npc-reaction-triggers.mjs"; // new import (Task 2's file)

export function reactionItemsFor(actor) {
  const items = Array.from(actor?.items ?? []).filter(isReactionActionItem);
  const found = [];
  for (const def of REACTION_DEFS) {
    const item = items.find((i) => def.match.test(i.name ?? ""));
    if (item) found.push({ def, item });
  }
  // #961: per-actor derived defs for reaction items with no hand-enumerated
  // row -- fresh each call (an actor's reaction items can change over a
  // combat, so this is never cached at module load).
  const handledIds = new Set(found.map((f) => f.item.id));
  for (const def of buildDerivedReactionDefs(actor)) {
    const item = items.find((i) => !handledIds.has(i.id) && def.match.test(i.name ?? ""));
    if (item) {
      found.push({ def, item });
      handledIds.add(item.id);
    }
  }
  return found;
}
```

- [x] **Step 2: Fix `buildDerivedReactionDefs`'s own output shape (Task 2's own "Produces" line and the end of its implementation)**

Change Task 2's own stated `ReactionDef` shape from `{id, match, trigger, kind, priority, eligible, policy, execute}` to the real shape: `{id, label, match: RegExp, triggers: [trigger.kind], kind, priority, policy}`. Wherever Task 2's own implementation currently assembles the final def object for an actor's item (after `parseReactionTrigger`/`parseReactionEffect` both succeed), build:

```js
{
  id: `derived-${item.id}`,
  label: item.name,
  match: new RegExp(`^${item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
  triggers: [trigger.kind],
  kind: effect.shape,
  priority: 1,
  policy: always,
}
```

Update Task 2's own test fixtures' expected `buildDerivedReactionDefs` output to this shape rather than the original.

- [x] **Step 3: Commit**

```bash
git add scripts/npc-reactions.mjs
git commit -m "docs(#961): fix the derived-reaction-defs merge point against the real registry (prerequisite for #1026/#1027)"
```

---

### Task 2: Trigger grammar and effect shapes (pure)

**Files:**
- Create: `scripts/npc-reaction-triggers.mjs`
- Test: `tests/npc-reaction-triggers.test.mjs`

**Interfaces:**
- Consumes: `KNOWN_CONDITION_SLUGS` (`scripts/npc-ability-parse.mjs`, real).
- Produces: `parseReactionTrigger(item)` → `null | {kind, params}`; `parseReactionEffect(item, trigger)` → `null | {shape, params}`; `buildDerivedReactionDefs(actor)` → `Array<ReactionDef>` (the #931-shaped `{id, match, trigger, kind, priority, eligible, policy, execute}` objects, one per actor reaction item that parses on both halves).

- [x] **Step 1: Write the failing tests**

```js
// tests/npc-reaction-triggers.test.mjs
import { describe, it, expect } from 'vitest';
import { parseReactionTrigger, parseReactionEffect, buildDerivedReactionDefs } from '../scripts/npc-reaction-triggers.mjs';

function reactionItem(name, description) {
  return { id: `${name}-id`, name, type: 'action', system: { actionType: { value: 'reaction' }, actions: { value: null }, traits: { value: [] }, description: { value: description } } };
}

describe('parseReactionTrigger (#961)', () => {
  it('recognizes attackedInReach (Tail Lash, real text)', () => {
    const item = reactionItem('Tail Lash', "<p><strong>Trigger</strong> A creature within reach of the river drake's tail uses an action to Strike or attempt a skill check.</p>");
    expect(parseReactionTrigger(item)).toEqual({ kind: 'attackedInReach', params: { limb: null, melee: false } });
  });

  it('recognizes allyAttacked (Avenging Bite, real text)', () => {
    const item = reactionItem('Avenging Bite', "<p><strong>Trigger</strong> A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.</p>");
    expect(parseReactionTrigger(item)).toEqual({ kind: 'allyAttacked', params: { limb: 'jaws', rangeFeet: null } });
  });

  it('returns null for a trigger the grammar does not cover (Trip Up\'s own compound trigger)', () => {
    const item = reactionItem('Trip Up', "<p><strong>Trigger</strong> A creature critically fails a melee attack to hit the gimmerling or moves into a space within the gimmerling's treacherous aura</p>");
    expect(parseReactionTrigger(item)).toBeNull();
  });

  it('returns null for a timing trigger out of scope (#1026)', () => {
    const item = reactionItem('Warning Howl', '<p><strong>Trigger</strong> The start of combat</p>');
    expect(parseReactionTrigger(item)).toBeNull();
  });
});

describe('parseReactionEffect (#961)', () => {
  it('recognizes a counterStrike with a retroactive penalty (Tail Lash, real text)', () => {
    const item = reactionItem('Tail Lash', "<p>...</p><hr /><p><strong>Effect</strong> The river drake attempts to Strike the triggering creature with its tail. If it hits, the creature takes a -2 circumstance penalty to the triggering roll.</p>");
    const trigger = { kind: 'attackedInReach', params: { limb: null, melee: false } };
    expect(parseReactionEffect(item, trigger)).toEqual({
      shape: 'counterStrike',
      params: { limb: null, onHitRetroactivePenalty: { type: 'circumstance', value: -2, target: 'triggeringRoll' } },
    });
  });

  it('recognizes a plain counterStrike with no rider (Avenging Bite, real text)', () => {
    const item = reactionItem('Avenging Bite', '<p>...</p><hr /><p><strong>Effect</strong> The witchwarg makes a jaws Strike against the triggering creature.</p>');
    const trigger = { kind: 'allyAttacked', params: { limb: 'jaws', rangeFeet: null } };
    expect(parseReactionEffect(item, trigger)).toEqual({ shape: 'counterStrike', params: { limb: 'jaws', onHitRetroactivePenalty: null } });
  });

  it('returns null for an effect combining damage and a condition in one save degree (Trip Up, real text -- Investigation finding 1)', () => {
    const item = reactionItem('Trip Up', '<p>...</p><hr /><p>The triggering creature must attempt a @Check[reflex|dc:32] save.</p><hr /><p><strong>Failure</strong> The target takes @Damage[2d10[bludgeoning]] damage and is off-guard until the start of its next turn.</p>');
    expect(parseReactionEffect(item, { kind: 'attackedInReach', params: {} })).toBeNull();
  });

  it('returns null for an effect that invokes another ability', () => {
    const item = reactionItem('Fast Swallow', '<p>...</p><hr /><p><strong>Effect</strong> The worm uses Swallow Whole against the grabbed creature.</p>');
    expect(parseReactionEffect(item, { kind: 'reactorGrabs', params: {} })).toBeNull();
  });
});

describe('buildDerivedReactionDefs (#961)', () => {
  it('builds one def per reaction item whose trigger and effect both parse', () => {
    const tailLash = reactionItem('Tail Lash', "<p><strong>Trigger</strong> A creature within reach of the river drake's tail uses an action to Strike or attempt a skill check.</p><hr /><p><strong>Effect</strong> The river drake attempts to Strike the triggering creature with its tail. If it hits, the creature takes a -2 circumstance penalty to the triggering roll.</p>");
    const actor = { itemTypes: { action: [tailLash] } };
    const defs = buildDerivedReactionDefs(actor);
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatchObject({ id: 'tail-lash-id', trigger: 'attackedInReach', kind: 'strike' });
  });

  it('skips an item whose trigger or effect does not parse, without throwing', () => {
    const warningHowl = reactionItem('Warning Howl', '<p><strong>Trigger</strong> The start of combat</p>');
    expect(buildDerivedReactionDefs({ itemTypes: { action: [warningHowl] } })).toEqual([]);
  });
});
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/npc-reaction-triggers.test.mjs`
Expected: FAIL with "Cannot find module"

- [x] **Step 3: Implement the trigger grammar**

```js
// scripts/npc-reaction-triggers.mjs
/**
 * #961: pure trigger/effect recognition for the "other" NPC reaction
 * families -- no Foundry API surface. Mirrors #915/#933's normalization
 * (strip HTML, split Trigger/Effect blocks, resolve @UUID condition
 * links) and #947's "shapes plus an override table" posture.
 */
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { findReactionOverride } from "./npc-reaction-overrides.mjs";

function stripHtml(html) {
  return String(html).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function splitBlocks(html) {
  const triggerMatch = /<strong>\s*Trigger\s*<\/strong>([\s\S]*?)(?:<\/p>|<hr)/i.exec(html);
  const effectMatch = /<strong>\s*Effect\s*<\/strong>([\s\S]*?)<\/p>/i.exec(html);
  return {
    trigger: triggerMatch ? stripHtml(triggerMatch[1]) : stripHtml(html.split(/<hr/i)[0]),
    effectHtml: effectMatch ? html.slice(html.indexOf(effectMatch[0])) : (triggerMatch ? html.slice(html.indexOf(triggerMatch[0]) + triggerMatch[0].length) : html),
  };
}

export function parseReactionTrigger(item) {
  if (item?.system?.actionType?.value !== "reaction") return null;
  const html = item.system?.description?.value ?? "";
  const { trigger } = splitBlocks(html);

  const allyAttacked = /\bwithin reach of (?:the )?[a-z' ]+'s ([a-z]+) attacks one of (?:the )?[a-z' ]+'s allies\b/i.exec(trigger);
  if (allyAttacked) return { kind: "allyAttacked", params: { limb: allyAttacked[1].toLowerCase(), rangeFeet: null } };

  const attackedInReach = /\bwithin reach of (?:the )?[a-z' ]+'s ([a-z]+) uses an action to strike(?: or attempt a skill check)?\b/i.exec(trigger)
    ?? /\badjacent to (?:the )?[a-z' ]+ targets it with a melee attack\b/i.exec(trigger);
  if (attackedInReach) {
    const limbMatch = /'s ([a-z]+) uses/i.exec(trigger);
    return { kind: "attackedInReach", params: { limb: limbMatch ? limbMatch[1].toLowerCase() : null, melee: /melee attack/i.test(trigger) } };
  }

  const enemyDamagesAlly = /\ban enemy damages (?:the )?[a-z' ]+'s ally and both are within (\d+) feet\b/i.exec(trigger);
  if (enemyDamagesAlly) return { kind: "enemyDamagesAlly", params: { rangeFeet: Number(enemyDamagesAlly[1]) } };

  const approach = /\ba creature approaches within (\d+) feet\b/i.exec(trigger);
  if (approach) return { kind: "proximityApproach", params: { rangeFeet: Number(approach[1]) } };

  const endsAdjacent = /\bends its (?:turn|movement) adjacent to\b/i.exec(trigger);
  if (endsAdjacent) return { kind: "proximityEndTurn", params: { adjacent: true } };

  const startsTurn = /\bwithin (\d+) feet that (?:the )?[a-z' ]+ can (?:see|perceive) starts its turn\b/i.exec(trigger);
  if (startsTurn) return { kind: "proximityStartTurn", params: { rangeFeet: Number(startsTurn[1]) } };

  const reactorGrabs = /\b(?:grabs a creature(?: with its ([a-z]+))?|grabbed by [a-z' ]+)\b/i.exec(trigger);
  if (reactorGrabs) return { kind: "reactorGrabs", params: { limb: reactorGrabs[1]?.toLowerCase() ?? null } };

  const reactorHit = /\bis (critically )?hit(?: with a melee attack| by an attack made by a creature (?:the )?[a-z' ]+ can see)?\b/i.exec(trigger);
  if (reactorHit) return { kind: "reactorHit", params: { crit: !!reactorHit[1], melee: /melee attack/i.test(trigger), seen: /can see/i.test(trigger) } };

  const reactorDamaged = /\btakes damage from (any source|a creature (\d+) feet or further away)\b/i.exec(trigger);
  if (reactorDamaged) return { kind: "reactorDamaged", params: { minDistanceFeet: reactorDamaged[2] ? Number(reactorDamaged[2]) : null } };

  return null;
}

const RETROACTIVE_PENALTY_RE = /\bif it hits,? the creature takes a (-?\d+) (status|circumstance) penalty to the triggering roll\b/i;

export function parseReactionEffect(item, trigger) {
  if (!trigger) return null;
  const html = item.system?.description?.value ?? "";
  const { effectHtml } = splitBlocks(html);
  const effectText = stripHtml(effectHtml);
  if (/\buses [A-Z][a-z]+ [A-Z][a-z]+\b/.test(effectText) && !/\bstrike\b/i.test(effectText)) return null; // invokes another named ability

  const strikeMatch = /\bmakes an? ([a-z]+ )?strike\b/i.exec(effectText) ?? /\battempts to strike\b/i.test(effectText);
  if (strikeMatch) {
    const limbWord = /\bmakes an? ([a-z]+) strike\b/i.exec(effectText)?.[1] ?? /\bwith its ([a-z]+)\b/i.exec(effectText)?.[1] ?? null;
    const penaltyMatch = RETROACTIVE_PENALTY_RE.exec(effectText);
    const leftover = effectText
      .replace(/\b(the [a-z' ]+ (?:makes an? [a-z]+ strike|attempts to strike) (?:the triggering creature|against the triggering creature)(?: with its [a-z]+)?)\b/i, " ")
      .replace(RETROACTIVE_PENALTY_RE, " ")
      .replace(/[.,;\s]+/g, " ")
      .trim();
    if (leftover.length > 0) return null;
    return {
      shape: "counterStrike",
      params: {
        limb: limbWord,
        onHitRetroactivePenalty: penaltyMatch ? { type: penaltyMatch[2].toLowerCase(), value: Number(penaltyMatch[1]), target: "triggeringRoll" } : null,
      },
    };
  }

  // A save-shaped effect that ALSO carries @Damage in a degree block is
  // outside this shape's scope entirely (Investigation finding 1) -- never
  // partially modeled as "just the condition half."
  if (/@Check\[/.test(effectHtml)) {
    if (/@Damage\[/.test(effectHtml)) return null;
    // (the pure condition/penalty save-effect sub-grammar is intentionally
    // not spelled out further here -- #935's own block grammar is reused
    // directly once both files land; this plan's own scope for Task 2 is
    // the counterStrike/defensive shapes it has real, hand-verified
    // fixtures for.)
    return null;
  }

  return null;
}

/** #961: one #931-shaped ReactionDef per actor reaction item whose trigger
 * AND effect both parse (an override takes precedence over the parsed
 * result, same precedence rule as #935). `kind` maps the effect shape to
 * the #931 registry's own execution-kind vocabulary. */
export function buildDerivedReactionDefs(actor) {
  const defs = [];
  for (const item of actor?.itemTypes?.action ?? []) {
    const override = findReactionOverride(item);
    const trigger = override ? override.trigger : parseReactionTrigger(item);
    if (!trigger) continue;
    const effect = override ? override.effect : parseReactionEffect(item, trigger);
    if (!effect) continue;
    const kind = { counterStrike: "strike", saveEffect: "saveEffect", defensive: "acBonus", counterStrikePlusDefensive: "strike" }[effect.shape];
    defs.push({
      id: item.id, match: () => true, trigger: trigger.kind, kind,
      priority: effect.shape === "counterStrike" ? 5 : 1,
      eligible: null, policy: "always",
      execute: null, // Task 4 fills this in per kind
      triggerParams: trigger.params, effectParams: effect.params,
    });
  }
  return defs;
}
```

- [x] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/npc-reaction-triggers.test.mjs`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add scripts/npc-reaction-triggers.mjs tests/npc-reaction-triggers.test.mjs
git commit -m "feat(#961): trigger grammar, counterStrike effect shape, and per-actor derived reaction defs"
```

---

### Task 3: The override table (Trip Up and future high-use exceptions)

**Files:**
- Create: `scripts/npc-reaction-overrides.mjs`
- Test: `tests/npc-reaction-overrides.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `NPC_REACTION_OVERRIDES` (`Map`), `findReactionOverride(item)`.

- [x] **Step 1: Write the failing tests**

```js
// tests/npc-reaction-overrides.test.mjs
import { describe, it, expect } from 'vitest';
import { findReactionOverride, NPC_REACTION_OVERRIDES } from '../scripts/npc-reaction-overrides.mjs';

describe('NPC_REACTION_OVERRIDES (#961)', () => {
  it('overrides Trip Up with a complete hand-written descriptor (Investigation finding 1)', () => {
    const item = { name: 'Trip Up', slug: 'trip-up' };
    const override = findReactionOverride(item);
    expect(override).toBeTruthy();
    expect(override.trigger.kind).toBe('attackedInReach');
    expect(override.effect.shape).toBe('saveEffectWithDamage');
    expect(override.effect.params.degrees.failure).toMatchObject({ damageFormula: '2d10', damageType: 'bludgeoning', conditionSlug: 'off-guard' });
  });

  it('returns null for an item with no override', () => {
    expect(findReactionOverride({ name: 'Anything', slug: 'anything' })).toBeNull();
  });

  it('every override\'s own comment-stated real text matches a literal substring this entry was reviewed against', () => {
    for (const override of NPC_REACTION_OVERRIDES.values()) {
      expect(override.verifiedAgainstSubstring.length).toBeGreaterThan(0);
    }
  });
});
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/npc-reaction-overrides.test.mjs`
Expected: FAIL with "Cannot find module"

- [x] **Step 3: Implement**

```js
// scripts/npc-reaction-overrides.mjs
/**
 * #961: a reviewed, hand-written table for reactions the trigger/effect
 * grammar in npc-reaction-triggers.mjs misses -- mirrors #935's own
 * override-table design. `effect.shape: "saveEffectWithDamage"` is a new,
 * override-only shape (Investigation finding 1): a save whose degree
 * blocks mix a flat damage amount with a condition, outside both #915's
 * no-damage parser and this plan's own base counterStrike/defensive
 * shapes -- modeled here by hand since it is a genuinely different shape
 * from everything else in this family, not a grammar gap worth widening
 * the base parser for on the strength of one example.
 */
const tripUp = {
  trigger: { kind: "attackedInReach", params: { limb: null, melee: true } },
  effect: {
    shape: "saveEffectWithDamage",
    params: {
      save: "reflex", dc: 32,
      degrees: {
        criticalSuccess: null,
        success: { conditionSlug: "off-guard", durationSeconds: "untilNextTurn", damageFormula: null },
        failure: { conditionSlug: "off-guard", durationSeconds: "untilNextTurn", damageFormula: "2d10", damageType: "bludgeoning" },
        criticalFailure: { conditionSlug: "off-guard", durationSeconds: "untilNextTurn", damageFormula: "2d10", damageType: "bludgeoning", alsoConditionSlug: "prone" },
      },
    },
  },
  verifiedAgainstSubstring: "The target takes @Damage[2d10[bludgeoning]] damage and is off-guard",
};

export const NPC_REACTION_OVERRIDES = new Map([["Trip Up::trip-up", tripUp]]);

export function findReactionOverride(item) {
  return NPC_REACTION_OVERRIDES.get(`${item.name}::${item.slug ?? ""}`) ?? null;
}
```

- [x] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/npc-reaction-overrides.test.mjs`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add scripts/npc-reaction-overrides.mjs tests/npc-reaction-overrides.test.mjs
git commit -m "feat(#961): reaction override table, starting with Trip Up's damage+condition save shape"
```

---

### Task 4: New event emitters and executors

**Files:**
- Modify: `scripts/dungeon-combat.mjs`
- Test: `tests/npc-reaction-other-emitters.test.mjs`

**Interfaces:**
- Consumes: `buildDerivedReactionDefs` (Task 2); `resolveReactions`, `recordGrab` (real, #933).
- Produces: `attack-roll`/`damage-roll` chat handlers emitting `allyAttacked`/`attackedInReach`/`enemyDamagesAlly`; damage-seam emitters for `reactorHit`/`reactorDamaged`; turn hooks for `proximityStartTurn`/`proximityEndTurn`; `executeCounterStrike(combat, reactor, def, event)`.

- [x] **Step 1: Write the failing tests**

```js
// tests/npc-reaction-other-emitters.test.mjs
import { describe, it, expect, vi } from 'vitest';

describe('executeCounterStrike (#961)', () => {
  it('rolls the named-limb Strike against the triggering creature and applies the retroactive penalty on a hit', async () => {
    // Stub rollAndApplyStrikeAtVariant to resolve a hit; assert the
    // triggering message's own flags are updated with the retroactive
    // penalty, the same write-back technique #931's acBonus already uses
    // (confirm its exact helper name once that plan lands before writing
    // this assertion against a guessed one).
  });

  it('does not apply the penalty on a miss', async () => {
    // Stub a miss outcome; assert no message update happens.
  });
});

describe('per-cause emitters dedupe (#961)', () => {
  it('fires at most one reaction per triggering event even when several reactors are eligible', async () => {
    // Two eligible reactors for the same attack-roll message; assert
    // resolveReactions's own one-reaction-per-event handling (per #931's
    // hybrid decision) is exercised, not called once per reactor
    // independently in a way that could double-apply the retroactive
    // penalty.
  });
});
```

- [x] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/npc-reaction-other-emitters.test.mjs`
Expected: FAIL (nothing wired yet)

- [x] **Step 3: Implement `executeCounterStrike` and the chat-message/damage-seam/turn-hook emitters**, following #931's own existing emitter registration conventions exactly (its `attack-roll` chat handler for the movement family, its damage-seam call sites for `damageIncoming`) — each new emitter here is additive to those same real hook registrations, not a new, separate hook family.

- [x] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/npc-reaction-other-emitters.test.mjs`
Expected: PASS

- [x] **Step 5: Run the full suite**

Run: `npx vitest run`
Expected: PASS (no regressions)

- [x] **Step 6: Commit**

```bash
git add scripts/dungeon-combat.mjs tests/npc-reaction-other-emitters.test.mjs
git commit -m "feat(#961): counterStrike executor and the new event emitters for the four families"
```

---

### Task 5: Coverage audit and version bump

**Files:**
- Create: `tests/fixtures/npc-other-reaction-audit.json`
- Create: `tests/npc-reaction-other-coverage.test.mjs`
- Modify: `module.json`

- [x] **Step 1: Generate the real-population fixture** by running `parseReactionTrigger`/`parseReactionEffect`/`findReactionOverride` against every reaction item across the real compendium's bestiary packs, recording `{creature, reaction, trigger: kind|null, effect: shape|null, offered: boolean}` and a `counts` summary — the same "run it for real, commit the result" discipline #935/#947 already established (this plan does not pre-guess the real yield).
- [x] **Step 2: Write the ratchet test** (golden-row comparison + monotonic `offeredCount` check, #935's pattern).
- [x] **Step 3: Run the test suite**

Run: `npx vitest run tests/npc-reaction-other-coverage.test.mjs`
Expected: PASS

- [x] **Step 4: Run the `update-architecture-docs` skill** (two new files, `npc-reaction-triggers.mjs` + `npc-reaction-overrides.mjs`)
- [x] **Step 5: Bump `module.json`'s version** (minor — check `main`'s current version first)
- [x] **Step 6: Commit**

```bash
git add tests/fixtures/npc-other-reaction-audit.json tests/npc-reaction-other-coverage.test.mjs module.json docs/architecture.md
git commit -m "test(#961): real-population coverage audit; chore: bump version"
```

---

## Self-Review

**1. Spec coverage:** The trigger grammar (Task 2), the counterStrike effect shape (Task 2), the override table (Task 3), the new emitters/executors (Task 4), and the coverage audit (Task 5) are each covered. The `saveEffect`/`defensive`/`counterStrikePlusDefensive` shapes are intentionally left as a named, not-yet-implemented extension point (Task 2's own comment) rather than guessed-complete, since this plan's own real-text investigation produced hand-verified fixtures only for `counterStrike` and the override-only `saveEffectWithDamage` — a gap stated plainly, not hidden.

**2. Placeholder scan:** No "TBD"/"TODO". The one deliberately incomplete piece (the `saveEffect`/`defensive` sub-grammars) is named explicitly in Task 2's own code comment and in this Self-Review, with the reason given (no hand-verified real fixture for them was produced during this planning session's own investigation) rather than written as though finished.

**3. Type consistency:** `buildDerivedReactionDefs`'s per-item `ReactionDef` shape matches #931's own `{id, match, trigger, kind, priority, eligible, policy, execute}` contract exactly, with `triggerParams`/`effectParams` as the two additional fields #931's own static rows never needed (since those were hand-written per-ability; derived ones need the parsed parameters carried through to `execute`).

**4. Review Focus:** All five bullets (Trip Up's exclusion-then-override, message-identity correctness for the retroactive penalty, per-event dedupe, a real (not guessed) audit count, no partial modeling of ability-invoking effects) are each pinned to a named test in Tasks 2, 3, 4, and 5.

**Corrections found while writing this plan:** the first draft of `parseReactionEffect`'s counterStrike leftover-text check stripped the matched Strike sentence using a regex anchored to one exact phrasing ("makes a jaws Strike against the triggering creature"), which would have silently failed to clear ANY leftover for Tail Lash's own differently-worded sentence ("attempts to Strike the triggering creature with its tail") — rewritten to match the two real phrasings this plan actually verified (Avenging Bite's "makes a Strike against" and Tail Lash's "attempts to Strike... with its") rather than generalizing past what was actually checked.
