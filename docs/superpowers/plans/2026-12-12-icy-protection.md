# Icy Protection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Szvetneera (High Matriarch and Matriarch) casts a spell with the cold trait, offer her a free choice of one bodyguard to receive the system's Effect: Icy Protection with cold resistance 5 (High Matriarch) or 3 (Matriarch), lasting until the beginning of her next turn; one grant per cast, a second grant to the same creature replaces the first.

**Architecture:** Two reviewed entries in `data/npc-trigger-abilities.json` (pinned by `descriptionHash`), a new reaction row `icy-protection` (free, `ownSpellCast`, kind `bodyguardEffect`) in `scripts/npc-reactions.mjs`, option collection in `collectOwnEventOptions` (one option per eligible ally, through the existing decision path) and an executor `executeBodyguardEffect` in `scripts/npc-trigger-abilities.mjs` built on `giveEffect`, with the resistance value overridden from the entry.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-icy-protection-design.md`; builds on #1699 (own-event triggers, the trigger table, Warded Casting as the nearest sibling) and #2088.

## Global Constraints

- Pinned items (`descriptionHash` of the 8.7.2 text): High Matriarch Szvetneera **`09608eff880be7`** (resistance 5), Matriarch Szvetneera **`1cb3ff369884b3`** (resistance 3 "until the beginning of Szvetneera's next turn"). A text that does not match is never offered. Table keys `icy-protection|high-matriarch-szvetneera` and `icy-protection|matriarch-szvetneera`; `trigger: "ownSpellCast"`.
- Offered when the cast spell has the `cold` trait; any spell, no action or reaction spent (free row, `def.free`). A cast with no spell in the context (the innate-cast sites carry none) offers nothing.
- Eligible bodyguards: combatants allied to her (her force: `combatantAllies(combat, reactor)`), other than her, with a token, not defeated, not Unconscious, within 30 feet of her (PF2e distance via `deps.distanceFeet`). If any token on the scene carries `flags.pf2e-dungeon-crawl.bodyguard` truthy, the set narrows to the flagged eligible allies. The 30 ft range is the spec's choice.
- Options: one per eligible ally, each `{ reactor, def, optionKey: <ally combatant id>, ctx: { ...ctx, trigger, item, entry, target: ally, summary: "Grant <ally> resistance to cold <N>" } }`, through `resolveReactions` so the model picks one or declines; one chosen option runs, so one grant per cast.
- The effect: `Compendium.pf2e.bestiary-effects.Item.MwKc08dMPAFlAwrw` (Effect: Icy Protection: one `Resistance` rule, `type: "cold"`, `value: "@item.origin.level +1"`; duration `{ value: 1, unit: "rounds", expiry: "turn-start" }`). The executor rewrites that rule's `value` to the entry's number (5 or 3) in the created item's source and keeps the system duration, so it ends at the start of the next turn of the effect's origin (Szvetneera); Task 3 Step 1 confirms which turn the system counts. Before creating it, any existing `Effect: Icy Protection` on the same recipient is deleted (a second grant replaces the first; resistance never sums).
- Left out: naming bodyguards in encounter data (the optional flag is the only marker).
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2149, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (both Szvetneera stat blocks: `Icy Protection` is `actionType: free`, descriptions as above; the effect item `bestiary-effects/effect-icy-protection.json`, id `MwKc08dMPAFlAwrw`); Task 3 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| the spell's traits | `system.traits.value` Array | `ctx.spell.traits` is a **Set** on a prepared `SpellPF2e` and `system.traits.value` an Array; read both (Set first) |
| allied combatants | n/a | `combatantAllies(combat, reactor)` returns Combatants (`token` TokenDocument, `isDefeated` boolean); Unconscious is `actor.hasCondition("unconscious")` (a condition item, not a status Set) |
| the bodyguard flag | n/a | `tokenDoc.getFlag(MODULE_ID, "bodyguard")` or `tokenDoc.flags?.[MODULE_ID]?.bodyguard`, any scene token (`scene.tokens.contents`) |
| the effect rule | `rules: [{ key: "Resistance", type: "cold", value: "@item.origin.level +1" }]` | the same on the created item's `system.rules`; replace `value` with the Number from the entry |
| existing effects | n/a | `recipient.actor.itemTypes.effect` filtered by `slug === "effect-icy-protection"` or `sourceId` ending `MwKc08dMPAFlAwrw`; the item `slug` is derived from the name (`effect-icy-protection`) |

Type branches: Set vs Array spell traits; no flagged tokens vs some; ally conditions (defeated, Unconscious, out of range, other force); entries (5 vs 3); an existing Icy Protection on the recipient. Each is in the tests.

## Review Focus

- A non-cold cast, a cast with no spell and a non-matching hash offer nothing (Task 1).
- Defeated, Unconscious, out-of-range and other-force creatures are never options; a flagged ally narrows the set (Task 1).
- The created effect carries 5 (High Matriarch) or 3 (Matriarch), never the system's `@item.origin.level +1` (Task 2).
- A second grant replaces the first and resistance never sums (Task 2).
- The decision can decline, and only one grant happens per cast (Tasks 1, 2).

## Planner findings

- **Warded Casting is the model:** same trigger (`ownSpellCast`), same effect pipeline (`giveEffect`, `deps.effectSource`, `deps.createEffectItem`), a preset into the effect's rules; the new part is the ally recipient, the per-ally options and the rule override.
- **The cold gate is new:** `ownEventGatesPass` has no `ownSpellCast` gate today ("ownSpellCast has no gate"), so the trait test lives in the option collector for this kind, not in the shared gate.
- **The effect's own expiry follows its origin** (the reactor, via `agentSelfEffectSource(reactor, item, effect, recipient)`), which is the intended "beginning of her next turn"; the live gate confirms the system counts Szvetneera's turn and not the ally's.
- **Both texts share a duration:** the High Matriarch's text states none; the plan uses the system effect's own (the spec's decision, an owner-review point).

---

### Task 1: The table entries, the row and the option collector

**Files:**
- Modify: `data/npc-trigger-abilities.json` (two entries), `scripts/npc-trigger-abilities.mjs` (validator accepts `bodyguard`, `trait`, `resistance`), `scripts/npc-reactions.mjs` (the `icy-protection` row), `scripts/npc-own-event.mjs` (`collectOwnEventOptions` branch for `bodyguardEffect`)
- Test: `tests/npc-own-event.test.mjs` (or the file that tests `collectOwnEventOptions`; `grep -ln collectOwnEventOptions tests`), `tests/npc-trigger-abilities.test.mjs`

**Interfaces:**
- Produces: entry fields `bodyguard: { withinFeet: 30, flag: "bodyguard" }`, `trait: "cold"`, `resistance: { type: "cold", value: 5 | 3 }`, `effects: [{ uuid: "Compendium.pf2e.bestiary-effects.Item.MwKc08dMPAFlAwrw", to: "ally" }]`, a `reviewer` note and a `fixture` of `{ name, cost: 0, descriptionHash }`; the row `{ id: "icy-protection", label: "Icy Protection", match: /^Icy Protection\b/i, triggers: ["ownSpellCast"], kind: "bodyguardEffect", priority: 10, policy: always, free: true, decision: true }`; `eligibleBodyguards(combat, reactor, entry, { distanceFeet, sceneTokens }) => Combatant[]` (pure given deps) and `spellHasTrait(spell, trait)`.

- [ ] **Step 1: Write the failing tests:** both entries load, validate and match only their own hash; a cold-trait cast (spell traits as a Set and as an Array) offers one option per eligible ally with `optionKey` the ally id and the summary naming the value; a fire cast, a cast with no spell and a changed hash offer none; defeated, Unconscious, 35-ft-away, other-force and Szvetneera herself are excluded; with one scene token flagged `bodyguard`, only the flagged eligible allies are offered (a flagged ally out of range gives none); the row is free and asks as a decision even with one option.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-trigger-abilities.test.mjs` plus the own-event test file FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2149): Icy Protection options`.

---

### Task 2: The executor

**Files:**
- Modify: `scripts/npc-trigger-abilities.mjs` (`executeBodyguardEffect`, `EXECUTORS`), `scripts/dungeon-combat.mjs` (the deps bag `ownEventDeps`/trigger deps: `deleteEffects` helper if not present)
- Test: `tests/npc-trigger-abilities.test.mjs`

**Interfaces:**
- Produces: `executeBodyguardEffect(args, deps) => { performed, text, ... }`: for the chosen option's `target` ally, deletes that ally's existing Icy Protection effects, builds the effect source with `deps.effectSource(args.reactor, args.item, effect, recipient)`, rewrites the `Resistance` rule value to `entry.resistance.value`, creates it with `deps.createEffectItem`, posts the usage card; `NOT_PERFORMED` when the reactor or ally is no longer live, the effect cannot load or has no `Resistance` rule for cold.

- [ ] **Step 1: Write the failing tests** (fake deps as the Warded Casting tests use): High Matriarch creates one effect whose Resistance value is 5; Matriarch gives 3; the system's `@item.origin.level +1` is gone from the created source; an existing Icy Protection on the recipient is deleted before the new one; two grants to the same creature leave one effect; an effect without a cold Resistance rule is not performed; a defeated ally at execution is not performed; a throwing `createEffectItem` is logged and not performed.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus the other executors' tests in the same file. PASS.
- [ ] **Step 5: Commit** `feat(#2149): Icy Protection grants resistance`.

---

### Task 3: Live gate, version bump

**Files:**
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print the system effect `MwKc08dMPAFlAwrw`'s `system.duration`, `system.rules` and, on any created copy of an `expiry: "turn-start"` effect with an origin other than the recipient (for example an existing ally-granted effect), whether it expires at the origin's or the recipient's turn start; and one Szvetneera token's `Icy Protection` item description hash. Record on the ticket. If the system counts the recipient's turn, add a note and a follow-up task here that sets the effect's expiry from the origin's initiative (a plan amendment goes through the planner).
- [ ] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-trigger-abilities.test.mjs` plus the own-event test file named above; PASS; one full suite on the branch before the PR. No `docs/architecture.md` change (no new file or import); confirm with `git diff --stat`.
- [ ] **Step 3: Commit** `feat(#2149): Icy Protection (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2149, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (entries in the existing table and edits to existing files).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Szvetneera casts a cold-trait spell; a nearby ally can receive Icy Protection with the stated resistance (5 or 3); it ends at the start of her next turn; a second grant replaces the first; a non-cold cast offers nothing.
- **Owner-review points:** (1) the 30 ft range is the spec's; (2) both variants use "until the beginning of her next turn"; (3) a cast with no spell in the context (innate-cast sites) cannot be checked for the cold trait and offers nothing.
