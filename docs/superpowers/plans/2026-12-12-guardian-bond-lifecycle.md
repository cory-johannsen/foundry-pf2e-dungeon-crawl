# Guardian Bond Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Chakanaj, Tattoo Guardian and Thorn Guardian can Bond (1 action, adjacent willing creature, no bond), move with their host while hidden on its square, Peel Away or Fly Free (1 action, bonded) onto an adjacent free square, and Retaliate (reaction) against a creature in reach that attacks their host or ward.

**Architecture:** A reviewed table `data/npc-bond-abilities.json` (ten entries) and a new module `scripts/bond-lifecycle.mjs` (loader, candidates, bond and unbond executors, follow logic) on #1673's bond record (`scripts/bond.mjs`, flag `bond` `{ hostTokenId, state }`). Retaliate is three entries in the existing reaction override table (`allyAttacked`, #961). The guardian's token is hidden and kept on the host's square by an `updateToken` hook on the active GM client.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-guardian-bond-lifecycle-design.md`; builds on #1673 (`bond.mjs`), #961 (`npc-reaction-overrides.mjs`), `scripts/placement.mjs` (`freeSpot`).

## Global Constraints

- Ten entries, pf2e 8.7.2, pinned by `descriptionHash` (a changed text drops its entry): Bond with Host (Chakanaj) `1db75478e12b90`; Bond with Ward (Tattoo Guardian) `10f39eb9bf3450`; Bond with Ward (Thorn Guardian) `0dffb219810004`; Peel Away (Chakanaj) `03535c7eb99925`; Fly Free (Tattoo Guardian) `10db3d00aff41e`; Fly Free (Thorn Guardian) `162cbcd9d3bf16`; Retaliate (Chakanaj) `1cc2f8205abf64` (leg Strike, requires bonded with a host, ends Impersonating); Retaliate (Tattoo Guardian) `183b1f81b195c0` (ink blade Strike); Retaliate (Thorn Guardian) `1393f531e5c7a7` (briar Strike, +2d6 bleed on a hit). Bond and Peel Away/Fly Free are 1 action with `concentrate` and `move`.
- Bond: needs an adjacent willing creature and no existing bond. Willing is an ally of the guardian; a player character only when the GM marked it as the guardian's ward (an actor flag `guardianWard` holding the guardian's token id; owner-review). Sets the bond record to `{ hostTokenId, state: "bonded" }`, hides the guardian's token and moves it onto the host's square. Peel Away / Fly Free are offered only while `bonded`; they set the record to `free` (host id kept as the ward), place the guardian on a free adjacent square and unhide it.
- The guardian takes no movement or Strikes of its own while bonded; its only offered actions are Peel Away / Fly Free and the reaction.
- Left out, filed by the reporter: #2359 Share Life constant effect, #2360 the higher AC or save of guardian and host and area effects on both.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #2011, stays open".

## Live shape of the fields read

Checked from `scripts/bond.mjs`, `scripts/dungeon-combat.mjs` (`collectOtherTriggeredOptions`, 5195) and the pack; Task 2 Step 1 is the worker's live confirmation.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| bond record | n/a | `actor.getFlag("pf2e-dungeon-crawl", "bond")` a plain object `{ hostTokenId: string, state: "bonded" \| "free" }`; `readBond(actor, scene)` returns the same or null (and cleans a record whose host token is gone) |
| token hidden | n/a | `TokenDocument#hidden` a boolean, written with `token.update({ hidden: true })` (GM only) |
| token position | n/a | `token.x`, `token.y` in pixels, `token.width`, `token.height` in squares; a footprint via `footprint(token, gridSize)` as `{ gx, gy, gw, gh }`; placed with `{ teleport: true }` as every scripted placement (#141) |
| scene tokens | n/a | `scene.tokens` a collection: `Array.from(scene.tokens)`; a deleted host is absent |
| updateToken hook | n/a | `(tokenDoc, changes, options, userId)`: `changes.x`/`changes.y` present when it moved; also fires for the module's own `displace` moves and teleports |
| defeat | n/a | `combatant.isDefeated`, flagged by `updateCombatant` `changes.defeated === true` (the #983 hook shape) |
| PC marker | n/a | `actor.getFlag("pf2e-dungeon-crawl", "guardianWard")` a string token id (or absent) |
| allies | n/a | `combatantAllies(combat, combatant)` an Array of combatants |
| hidden tokens as targets | n/a | AI target lists must skip `token.hidden`; verified in Task 2 |

Type branches: a record bonded or free; a host that is an NPC ally, a player character marked or unmarked, or a foe; a host that is deleted, defeated or alive; a guardian token hidden or visible. Each appears in the tests (compendium-shaped item fixtures, live-shaped token and flag fixtures).

## Review Focus

- Bond is refused with an existing bond, a non-adjacent creature, a foe, or an unmarked player character (Task 2).
- A hidden bonded guardian is never chosen as an AI target and attacks aimed at the host are unchanged (Task 2).
- The guardian follows the host through a Stride, a push and a teleport, and ends on the host's square, never off-grid (Task 3).
- A deleted or defeated host clears the bond and unhides the guardian on the host's last square, once (Task 3).
- Peel Away and Fly Free are not offered unbonded; the guardian lands on a free adjacent square or the action is refused (Task 2).
- Retaliate fires only for an attack on its own host or ward by a creature within the guardian's reach (measured from the host's square), once per round, not for an attack on anyone else (Task 4).
- The Thorn Guardian's bleed lands only on a hit; the Chakanaj's Impersonating is noted for the GM (Task 4).

## Planner findings

- **Hiding is the occupancy model.** Because the guardian token is moved onto the host's square, the existing reaction collector (`strikeReactionAt(reactor, limb, attacker.token, ...)`) measures the guardian's reach from the host's square with no new distance code; the plan relies on this and tests it.
- **Retaliate fits #961's `allyAttacked` kind.** `collectOtherTriggeredOptions` requires the attacked creature to be an ally of the reactor (`combatantAllies`), which a host or ward is, and a ready Strike of the named limb in reach. The three entries go into `NPC_REACTION_OVERRIDES` (keyed `retaliate`, an array of three entries each pinned by a substring of its own text, as `petrifying glance` does). The bonded/ward gate is a per-entry check in the override's requirement (`bondTargetToken(actor, scene)` equals the attacked token for a Chakanaj, bonded; any bond for the others, matching the spec "bonded, or free and bonded to a ward").
- **Bleed rider.** The briar entry's effect carries `rider` persistent bleed 2d6 on a hit; the worker reads the override shape's rider slot (`NO_RIDER` is the none value) and the existing persistent-damage applier.
- **Impersonating has no model** (`grep -i impersonat scripts/` is empty), so the Chakanaj's "Impersonation ends" is a GM note on the reaction card.
- **Hidden tokens must be skipped as targets.** `detectableOpponents` and the strike target lists must exclude `token.hidden` (a GM-hidden token); Task 2 verifies it and adds the filter in the one place it is missing if any.
- **Guardian's own turn.** While bonded it must not Stride or Strike (it would leave the host's square); Task 2 filters its candidate list as `dropInhabitRestricted` does for vermleks.
- **Spec drift:** none.

---

### Task 1: The table and the candidates

**Files:**
- Create: `scripts/bond-lifecycle.mjs`, `data/npc-bond-abilities.json`, `data/schema/npc-bond-abilities.schema.json`
- Test: `tests/bond-lifecycle-table.test.mjs` (new)

**Interfaces:**
- Produces: `validateBondTable(raw) => { entries, problems }` (entry `{ ability: "bond" | "release", kind: "host" | "ward", name, descriptionHash, cost: 1, reviewer }`; duplicates and bad fields dropped with a problem); `loadBondTable()`, `getBondTable()`, `setBondTable(entries)`; `bondEntryFor(item, table)`; `bondCandidates({ combat, combatant, item, entry, deps }) => candidate[]`: for `bond`, one candidate per adjacent willing creature when `readBond` is null (`deps.adjacent`, `deps.isAlly`, `deps.pcMarked`); for `release`, one candidate while the record's state is `bonded`; the shipped table holds the six Bond/Peel Away/Fly Free entries (Retaliate lives in Task 4).

- [x] **Step 1: Write the failing tests.** Each of the six real texts (a fixture slice of the pack items) matches its entry; a changed text matches none; Bond is offered for an adjacent ally NPC and not for a non-adjacent one, a foe, an unmarked player character, or when a bond exists; a marked player character is offered; Peel Away/Fly Free are offered only while bonded and not when free or unbonded.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/bond-lifecycle-table.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2011): guardian bond table and candidates`.

---

### Task 2: Bond and release

**Files:**
- Modify: `scripts/bond-lifecycle.mjs`, `scripts/dungeon-combat.mjs` (candidate wiring, executor dispatch, the bonded-guardian candidate filter, the hidden-target check)
- Test: `tests/bond-lifecycle.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; `freeSpot` from `placement.mjs`; `readBond`.
- Produces: `performBond(combat, combatant, item, entry, hostTokenId, deps) => Promise<{ performed, text }>`: re-checks adjacency, willingness and no bond, writes the bond record `{ hostTokenId, state: "bonded" }`, then `token.update({ hidden: true })`, then moves the token onto the host's square (`{ teleport: true }`); a failure after the record is written rolls the record back and unhides, returning `{ performed: false }`; `performRelease(combat, combatant, item, entry, deps)`: requires `bonded`, finds a free adjacent square (`freeSpot` around the host's footprint, `accept` inside the scene), none free: `{ performed: false }`; else sets the record to `{ hostTokenId, state: "free" }`, moves the token there and unhides it; `bondedCandidateFilter(candidates, actor, scene)` keeps only the release candidate and `endTurn` while bonded.

- [ ] **Step 1 (live check, worker):** read-only: on a live scene confirm a GM-hidden token (`token.hidden === true`) is skipped by the AI target lists (`detectableOpponents`, strike target resolution); record on the ticket. If a list does not skip it, add the filter in this task (tests below cover it).
- [x] **Step 2: Write the failing tests.** Bond: record written, token hidden and on the host's square (`x`, `y` equal), an existing bond or non-adjacent host returns `{ performed: false }` with nothing written; a move that throws rolls the record back and unhides. Release: record becomes `free` with the same host id, the token is unhidden on a free adjacent square (not the host's), a fully blocked ring refuses and leaves the guardian bonded; not offered or refused when not bonded. Filter: a bonded guardian is offered only release and end turn (no Stride, no Strike); a free guardian keeps its normal candidates. The hidden bonded guardian is not in `detectableOpponents` of its foes. Fixtures: live-shaped flags and token docs.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement** and wire into the executor dispatch beside `applyNpcInhabit` (usage card posted on success as that function does).
- [x] **Step 5: Run to verify they pass,** plus `npx vitest run tests/bond.test.mjs` (`ls tests | grep bond`). PASS.
- [x] **Step 6: Commit** `feat(#2011): Bond with Host or Ward, Peel Away and Fly Free`.

---

### Task 3: Following the host

**Files:**
- Modify: `scripts/bond-lifecycle.mjs` (`followHost`, `clearBondOfGoneHost`), `scripts/module.mjs` (hooks)
- Test: `tests/bond-lifecycle-follow.test.mjs` (new)

**Interfaces:**
- Produces: `followHost(tokenDoc, changes, deps) => Promise<void>`: runs for an `updateToken` where `changes.x` or `changes.y` is set; finds the guardian tokens on the scene whose actor's bond is `bonded` with `hostTokenId === tokenDoc.id` and moves each to the host's new `x`/`y` with `{ teleport: true }`; active GM client only (`game.users.activeGM.isSelf`); never throws; `clearBondOfGoneHost(...)`: for a `deleteToken` of a host, or an `updateCombatant` `changes.defeated === true` on a host's combatant, every bonded guardian of that host has its record cleared (`unsetFlag`) and its token unhidden on the host's last square (the nearest free one if that square is occupied); registered as `Hooks.on("updateToken", ...)`, `Hooks.on("deleteToken", ...)`, `Hooks.on("updateCombatant", ...)` beside the #983/#1421 hooks; the guardian's own token moving (changes on the guardian token itself) is ignored, so there is no loop.

- [x] **Step 1: Write the failing tests.** A host Stride (x/y change) moves the hidden guardian to the same x/y; a push and a teleport (same hook, `options.teleport`) too; a change that is not a move (a name or elevation-only change) moves nothing; a free guardian does not follow; two guardians on one host both follow; the guardian's own update does not re-trigger; a deleted host clears the record and unhides the guardian on the host's last square; a defeated host does the same, once (a second call finds no record); a non-GM client does nothing; a throwing update on one guardian does not stop the other.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2011): the bonded guardian follows its host`.

---

### Task 4: Retaliate

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs` (`retaliate`: three entries), `scripts/dungeon-combat.mjs` (a bond gate for the derived `allyAttacked` collector), `scripts/bond-lifecycle.mjs` (`retaliateGate`)
- Test: `tests/bond-retaliate.test.mjs` (new)

**Interfaces:**
- Consumes: Task 2 (a bonded guardian sits on the host's square).
- Produces: override entries pinned by a substring of each text (`verifiedAgainstSubstring`: "makes a leg Strike against the triggering creature", "makes an ink blade Strike against the triggering creature", "makes a briar Strike against the triggering creature"); trigger `{ kind: "allyAttacked", params: { limb: "leg" | "ink blade" | "briar", rangeFeet: null } }`; effect `counterStrike` with `limb` the same and, for the briar, a rider of persistent bleed `2d6` applied on a hit; `retaliateGate(actor, scene, attackedTokenId, { chakanaj }) => boolean`: true when the attacked token is the bond's target (`bondTargetToken`) and, for the Chakanaj, the state is `bonded` (the others: either state); the collector skips a Retaliate option whose gate is false; the reaction card for the Chakanaj adds a GM note "Impersonating ends if it was in effect (not modelled)".

- [x] **Step 1: Write the failing tests.** A creature within reach attacks the host: the bonded guardian's reaction is offered with the Strike of its limb; an attack on someone else (not the host) is not; an attacker beyond the guardian's reach (measured from the host's square) is not; a free Tattoo or Thorn guardian bonded to a ward reacts for the ward and a free Chakanaj does not; the reaction is once per round; the Thorn Guardian's hit adds the 2d6 bleed and a miss does not; the Chakanaj's card carries the Impersonating note; the three texts match their entries and a changed text does not.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/bond-retaliate.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus the reaction override tests (`ls tests | grep npc-reaction-overrides`, name them). PASS.
- [x] **Step 5: Commit** `feat(#2011): Retaliate`.

---

### Task 5: The audit, architecture docs and the version bump

**Files:**
- Modify: the audit fixtures that list the guardian rows (`grep -ln "Bond with Ward" tests/fixtures/*.json`) and their count constants; `docs/architecture.md`; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the nine rows (six Bond/Peel Away/Fly Free, three Retaliate) to offered and changes nothing else; update the count constants.
- [x] **Step 2: Run `update-architecture-docs`** (new file `scripts/bond-lifecycle.mjs`, new hooks in `module.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 4: Run the neighbours.** `npx vitest run tests/bond-lifecycle-table.test.mjs tests/bond-lifecycle.test.mjs tests/bond-lifecycle-follow.test.mjs tests/bond-retaliate.test.mjs tests/module-manifests.test.mjs` plus the audit tests and the #1673 bond tests; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2011): guardian bond audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2011, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file and new hooks in `module.mjs`: Task 5 refreshes `docs/architecture.md` (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live Chakanaj bonds to a host, moves with it through a Stride and a teleport, retaliates against an attacker, then peels away onto an adjacent square.
- **Owner review points:** (1) a player character is a legal host only when the GM sets `guardianWard` on it (an actor flag), since the module otherwise cannot tell a willing PC; (2) the Share Life effect, the higher AC or save and area effects on both are not modelled (#2359, #2360), so attacks on the host use the host's own defences; (3) the Chakanaj's Impersonating is a GM note; (4) hiding the guardian removes it from the token layer players see, which is the intent.
