# Abilities That Grant Allies Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Artificer's Command buffs one lower-level construct through #1759's single-ally table; I Am the Law! and Bark Orders each have their granted reaction taken at once by the qualifying AI-controlled allies, through one new reaction-grant module.

**Architecture:** Artificer's Command is a table entry plus two new filters evaluated in `allyMatchesBuffFilter` (`scripts/combat-leaves-2.mjs` ~1023, shared by the area and single paths). The other two live in a new `scripts/ally-reaction-grants.mjs` with a reviewed table `data/npc-ally-reaction-grants.json` (pinned by name and `descriptionHash`), modelled on `scripts/word-of-advice.mjs` (#2831): a validator and loader, an offer builder, an executor, and a `core` object of injected collaborators so the module never imports `dungeon-combat.mjs` (#2388). `dungeon-combat.mjs` gets only call-site lines (import, one entries push beside Word of Advice ~5176, one dispatch branch beside ~12863, one `CORE` const).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-ally-granted-reactions-design.md` (#1949; refs #1759, #1946, #2831, #1772)

## Global Constraints

- Table rules (#1759/#2831): entries pinned by `descriptionHash` (`scripts/npc-prose-table.mjs`, 14 hex) and name; a changed text or name drops the entry; `fixture` equals `{ name, cost, descriptionHash }`; `reviewer` states what was read; the completeness rule holds, so Grapple and Trip for I Am the Law! are listed in the audit as the missing part, not silently dropped.
- Artificer's Command (Ulistul, free action, once per round): one construct within 60 feet that can perceive her and has a level lower than hers; linked effect gives +1 status to attack rolls, damage rolls and saving throws, `turn-start` expiry. Entry fields: `cost: 0`, `rangeFeet: 60`, `targetFilter: "construct"`, `oncePerRound: true`, the two new filters `{ type: "lowerLevelThanSelf" }` and `{ type: "perceivesUser" }`. "Perceive" is detecting with ANY sense (PF2e: a precise or imprecise sense, so a hearing-only ally with no line of sight perceives, and a Deafened ally still sees her). `perceivesUser` therefore does not require line of effect and does not test Blinded alone: it uses the module's existing detection state of the user for that ally (`stateFor(matrix, userId, allyId)` from `scripts/stealth-detection.mjs`, the same matrix `detectableOpponents` reads) and passes unless that state is `unnoticed` or `undetected` (an `observed` or `hidden` creature is perceived: a hidden one is located by an imprecise sense), and also fails for an ally that is both Blinded and Deafened (it has no sense left that the module models). Unreadable data excludes the ally.
- I Am the Law! (Grand Inquisitor, 2 actions, auditory and linguistic): up to three lower-level allies within 60 feet. Each chosen ally takes a **Strike** at once with its best Strike at a foe in its reach, with a +2 status bonus on that attack roll (removed after the roll); Grapple and Trip are not offered. Bark Orders (Laslunn and three sergeants, 1 action, auditory and linguistic): allies that `hearsAndUnderstands` (#1772) each take a 5-foot Step toward the nearest foe when none is in reach; an ally with a foe already in reach, or no room to Step, declines and keeps its reaction.
- Who: AI-controlled allies only (`getFlag(MODULE_ID, "agentControlled")`), same force, not defeated, not Dying or Unconscious, reaction not spent this round (`getReactionUsed(combat, id, combat.round)`); a player-controlled ally is not offered and the card says so. Ranking for the three of I Am the Law!: best Strike modifier first, then distance to the user, then name. Each used reaction is recorded with `markReactionUsed`; a decline records nothing.
- Timing: at once, during the user's action; the ally's own actions are untouched; the Strike is at the ally's own multiple attack penalty rule as for Word of Advice (variant 0: it is not the ally's turn) and never touches the ally's turn-state counter.
- Audit: the three rows move from the ally-grant gap to modeled (Artificer's Command fully; the other two with the listed limits) in `tests/fixtures/npc-self-ability-audit.json` (regenerate with the tool); the fixture fails on a new unreviewed variant.
- Runtime change (`scripts/`, `data/`): world reload. No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| reaction spent | `combat.flags[MODULE_ID].reactionUsed`: `{ [combatantId]: round-keyed record }` read through `getReactionUsed(combat, id, round)` | n/a | `scripts/combat-leaves.mjs` ~1005; Task 1 Step 1 prints a live combat's flag |
| AI control | `combatant.getFlag(MODULE_ID, "agentControlled")` truthy | n/a | `wordAllies` |
| hears and understands | `hearsAndUnderstands(...)` from #1772 (grep `scripts/`) | n/a | #1772 |
| item name and hash | `descriptionHash(item.system.description.value)` of the live item | pack JSON | Task 1 Step 2 computes from `~/pf2e-data` and a live item |
| level, traits | `actor.system.details.level.value`, `actor.system.traits.value` (Array on npc) | same | filters in `allyMatchesBuffFilter` |
| detection state | `combat.getFlag(MODULE_ID, "detection")`: `{ [sneakerId]: { [hostileId]: "observed" \| "hidden" \| "unnoticed" \| "undetected" } }`; `stateFor(matrix, sneakerId, hostileId)` is `observed` when the pair is absent (an NPC user and NPC ally are normally absent) | same | `scripts/stealth-detection.mjs` `stateFor`, `canTargetState`; Task 1 Step 1 also prints the live flag |
| conditions | `actor.conditions` / `actorHasCondition(actor, "blinded" \| "deafened")` | same | `allyMatchesBuffFilter`'s `notDeafened` case |

Fixtures carry the live `reactionUsed` flag and `agentControlled` flags beside plain objects.

## Review Focus

- A player-controlled, defeated, Unconscious or reaction-spent ally is never granted a reaction. Task 3.
- Bark Orders: an ally with a foe already in reach declines, keeps its reaction and nothing is recorded. Task 3.
- I Am the Law! grants at most three allies, deterministic order, and the +2 is gone after the roll. Task 3.
- A higher-level or equal-level construct, a non-construct, or one that cannot perceive her (undetected, or Blinded and Deafened) is not a legal Artificer's Command target; one that merely lacks line of sight, or is only Deafened, or only Blinded, still is. Task 2.
- A changed description drops each entry. Tasks 1 and 4.

---

### Task 1: Read the real texts and pin them

**Files:**
- Modify: `tests/fixtures/npc-ally-single-slice.json` (the real Artificer's Command item), create `tests/fixtures/npc-ally-reaction-grants-slice.json` (the real I Am the Law! and Bark Orders items, all distinct texts)

- [x] **Step 1 (read-only live gate):** print one live combat's `reactionUsed` flag and one AI ally's `agentControlled` flag read-only and paste them on #1949.
- [x] **Step 2:** From `~/pf2e-data/packs/pf2e/` read Artificer's Command (Ulistul), I Am the Law! (Grand Inquisitor), and Bark Orders (Laslunn and the three sergeants); record each distinct text's name, action count, `descriptionHash`, linked effect uuid and rules; add them to the fixtures. Bark Orders carried by four creatures: one entry per distinct hash.
- [x] **Step 3: Commit** `test(#1949): the real Artificer's Command, I Am the Law! and Bark Orders texts`.

### Task 2: Artificer's Command in the single-ally table

**Files:**
- Modify: `scripts/npc-ally-single-table.mjs` (filter validation accepts `lowerLevelThanSelf` and `perceivesUser` besides `hears`), `data/schema/npc-ally-single-effects.schema.json`, `scripts/combat-leaves-2.mjs` (`allyMatchesBuffFilter`), `data/npc-ally-single-effects.json` (the entry)
- Test: `tests/dungeon-combat-ally-area-filters.test.mjs` (extend), `tests/npc-ally-single-table.test.mjs` (extend; `ls tests | grep ally-single`)

**Interfaces:**
- Produces: filters `{ type: "lowerLevelThanSelf" }` (ally level < user level, strict) and `{ type: "perceivesUser" }`; `allyMatchesBuffFilter(filter, allyActor, actor, ctx)` evaluates both and returns false on unreadable data.

- [x] **Step 1: Write the failing tests:** a lower-level construct within 60 feet with line of effect passes; an equal-level construct, a higher-level one, a non-construct (via `targetFilter`), an ally whose detection state of her is `unnoticed` or `undetected` and an ally that is both Blinded and Deafened fail; a Deafened-only ally, a Blinded-only ally, an ally with no line of sight (a wall between) and a `hidden`-state ally still pass (they perceive her by another sense); one with no readable level fails; validation accepts the two new filters (no extra keys) and still rejects any other; the entry validates and is offered once per round (the `oncePerRound` path), not a second time in the round; a changed text drops it.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-ally-area-filters.test.mjs tests/npc-ally-single-table.test.mjs`. **Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#1949): Artificer's Command in the single-ally table`.

### Task 3: The reaction-grant module

**Files:**
- Create: `scripts/ally-reaction-grants.mjs`, `data/npc-ally-reaction-grants.json`, `data/schema/npc-ally-reaction-grants.schema.json`
- Test: `tests/ally-reaction-grants-table.test.mjs`, `tests/ally-reaction-grants-offer.test.mjs`, `tests/ally-reaction-grants-execute.test.mjs` (create)

**Interfaces:**
- Produces (mirroring `word-of-advice.mjs`): `ALLY_REACTION_GRANT_FAMILY = "allyReactionGrant"`; `validateGrantTable(raw)`, `loadGrantTable()`, `getGrantTable()`, `setGrantTable(entries)`, `grantEntryFor(item, table)`; entry shape `{ key: "ally-reaction|<slug>", name, descriptionHash, cost, kind: "strike" | "step", maxAllies, rangeFeet | null, hears: boolean, statusBonus: number | null, reviewer, fixture }` (I Am the Law!: `kind: "strike"`, `maxAllies: 3`, `rangeFeet: 60`, `statusBonus: 2`, lower-level rule implied by the kind; Bark Orders: `kind: "step"`, `hears: true`, no cap field beyond the allies that qualify, `rangeFeet: null`); `grantAllies(combat, combatant, entry, core): Combatant[]` (who and ranked); `allyReactionGrantEntries(combat, combatant, item, entry, actionsRemaining, core)` (one vocabulary entry for the use, `affectedIds` the chosen allies, `family` above); `async executeAllyReactionGrant(combat, combatant, item, candidate, core)` returning `{ performed, text, tone, gmNote? }`.
- `core` (injected, none imported from the combat core): `combatantAllies`, `actorHasCondition`, `detectableOpponents`, `pf2eDistanceFeet`, `npcStrikeActions`, `inStrikeReach`, `getReactionUsed`, `markReactionUsed`, `hearsAndUnderstands`, `stepToward` (or `planStrideToward` as `combat-glide.mjs` uses), `rollStrikeWithBonus(combat, ally, foe, actionSlug, { statusBonus })` (the existing Strike-with-a-named-bonus seam: `grep -n "circumstanceBonus" scripts/*.mjs` finds `heldStrike`'s; extend it with a status bonus, or apply and delete the linked effect around `npcStrikeSeries` as `rollAndApplyStrikeAtVariant` callers do; Step 3 chooses and says which), `actionItemSlug`, `featGatingTraits`, `isAbilityRecharged`/`setAbilityRecharge` only if the texts carry a frequency (they do not).

- [x] **Step 1: Write the failing tests** (offer): I Am the Law! offers when at least one ally qualifies and lists at most three, ranked by best Strike, then distance, then name; skips a spent reaction, a player-controlled ally, a defeated, Dying or Unconscious one, an equal- or higher-level one and one beyond 60 feet; nothing offered with no foes or no AI ally; Bark Orders offers only to `hearsAndUnderstands` allies; a changed text offers nothing. (execute): each chosen ally Strikes the nearest foe in reach with the +2 status bonus applied for that roll only, its reaction is marked used and the card names each; a Bark Orders ally with a foe in reach declines and no reaction is marked; one without room declines; the others Step 5 feet toward the nearest foe and are marked; a failing ally does not stop the rest and adds a GM note; a player-controlled ally yields a card note, no action. Fixtures: live-shaped `reactionUsed` and `agentControlled`.
- [x] **Step 2: Run to verify failure. Step 3: Implement** (and choose the Strike-with-bonus seam; paste the choice in the PR). **Step 4: Run** the three files, PASS. **Commit** `feat(#1949): ally reaction grants for I Am the Law! and Bark Orders`.

### Task 4: Wire it and gate

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (import; one `entries.push(...allyReactionGrantEntries(...))` guarded by `grantEntryFor` beside Word of Advice ~5176; one dispatch branch beside ~12863 with `await loadGrantTable()`; one `ALLY_REACTION_GRANT_CORE` const next to `WORD_OF_ADVICE_CORE` ~14206); the table loader call where `loadWordTable` is awaited at startup (`grep -n "loadWordTable" scripts/*.mjs`)
- Modify: `docs/architecture.md` (new module `scripts/ally-reaction-grants.mjs` and its imports; `update-architecture-docs`; the generated graph is CI's if #2806 has merged)
- Modify (regenerated by the tool): `tests/fixtures/npc-self-ability-audit.json`
- Test: `tests/ally-reaction-grants-wiring.test.mjs` (create, model on `tests/word-of-advice-wiring.test.mjs`)

- [x] **Step 1: Write the wiring tests** through `computeNpcSelfEntries` and the dispatch with a live-shaped Grand Inquisitor: the use is offered, chosen, resolved, and the allies' Strikes and `reactionUsed` writes happen; Bark Orders the same with a sergeant; Artificer's Command is offered by Ulistul to a legal construct only. Must fail before wiring.
- [x] **Step 2:** Regenerate the audit fixture and confirm only the three rows moved (diff) and that I Am the Law! shows Grapple and Trip as its listed limit.
- [ ] **Step 3:** Run every new and touched test through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with `tests/word-of-advice-*.test.mjs`, `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs` and the ~31 whole-`scripts/` scan guards; green.
- [ ] **Step 4:** PR `Refs #1949, stays open` (no closing keyword), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `data/` and `scripts/`; a world reload. The ops-verifier checks live in the zz scratch scope (with #3076's `noRewards` and #3082's `holdAi` set so the choice is deterministic): a Grand Inquisitor with two AI allies uses I Am the Law! and each ally Strikes with the bonus and shows its reaction spent; a sergeant uses Bark Orders.

## Self-review

Spec design 1 Task 2; 2 Task 3 and 4; 3 Global Constraints and Task 4 Step 2; 4 Task 4; 5 left out. Testing paragraph: filter cases Task 2; I Am the Law! and Bark Orders cases Task 3; changed description Tasks 2 and 3; live-shaped fixtures Tasks 1, 3.

## Review notes

- "Can perceive her" follows the PF2e rule (any sense, precise or imprecise), amended after the dispatcher's review: no line-of-effect test and no Blinded-only test. The module has no model of imprecise-sense range, so the 60-foot range is the only distance bound and the stealth detection matrix the only way a creature stops perceiving her; `pf2e` exposes no public "can this creature perceive that one" call the module already uses (the module's own detection pipeline is its adaptation of the rule), so the filter reads that pipeline rather than a hand-rolled LoE test. If a live `game.pf2e` call is later wanted, only `perceivesUser` changes.
- The ally's Strike here is at variant 0 as Word of Advice's (not the ally's turn); the spec says "the ally's own multiple attack penalty", which on the user's turn is none.
- Granted reactions run at once during the user's action (the written reading; the texts have no trigger), as the spec's owner-review point says.
- Bark Orders' text says allies "can" Step; the module takes it for every hearing AI ally that has no foe in reach, since a free 5-foot Step toward the foe is never harmful.
