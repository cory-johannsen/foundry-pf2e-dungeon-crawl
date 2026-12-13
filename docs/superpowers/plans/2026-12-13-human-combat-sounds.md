# Combat Sounds for Human-Controlled Actors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In every module-created combat (`isModuleCombat`), a player's own sheet rolls (Strike attack, attack spell, save-spell result, heal) play the same sound slots the AI path plays, exactly once each, from one `createChatMessage` hook on the active GM, without double-playing anything the module rolled itself.

**Architecture:** A pure mapper `scripts/human-combat-sounds.mjs` (`soundSlotForMessage(facts) => slot | null`, built on `strikeSlotKey`, `spellAttackSlotKey`, `spellSaveSlotKey`) and a thin hook in `scripts/dungeon-combat.mjs` that reads the message and its item, resolves the combat, and calls `playSlot` (so `soundOverrides` apply). A module-roll marker (`flags.pf2e-dungeon-crawl.moduleRolled`, set by a `preCreateChatMessage` hook while a module roll depth counter is above zero) makes the hook skip the messages the module's own sound calls already cover.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-human-combat-sounds-design.md`; builds on #2120 (`scripts/dungeon-sound.mjs`, `scripts/sound-slots.mjs`), #2233 (`attackIsSneakAttack`), `strikeSoundContext` (`dungeon-combat.mjs` ~15481) and `handleManualStrikeDamage` (the active-GM gate and combat lookup precedent, ~7227).

## Global Constraints

- Scope: only a combat where `isModuleCombat(combat)` is true for the message's scene (the same lookup `handleManualStrikeDamage` does: `game.combats.contents.find((c) => c.scene?.id === sceneId && isModuleCombat(c))`). No module combat on the scene: silent, as today. Foundry 14 only; no v13 fallbacks.
- Who plays: the hook runs on every GM client but acts only on the active GM (`game.users?.activeGM?.isSelf ?? game.user?.isGM`, as `handleManualStrikeDamage`); `playSlot` broadcasts, so each sound plays once.
- The marker: `moduleRollDepth` (a module-level counter in `dungeon-combat.mjs`, like `moduleSaveRollDepth` / `moduleConditionDepth`) and `export async function withModuleRoll(fn)` (increment, `try { return await fn() } finally { decrement }`); a `Hooks.on("preCreateChatMessage", (message) => { if (moduleRollDepth > 0) message.updateSource({ [`flags.${MODULE_ID}.moduleRolled`]: true }); })`. The hook skips any message with that flag. Every function that already calls `playStrikeSound`, `playSpellSaveSound`, `playAttackSpellSound` or `playHealSound` (call sites at `dungeon-combat.mjs` ~15638, ~22795, ~23044-23910, ~30686, ~14050, ~23567, ~23667, ~23752, ~23838, ~25971, ~26131) wraps the part that rolls in `withModuleRoll`; the worker finds them by grepping those four function names and lists each in the PR. A test per site proves the message the site rolls carries the marker, so a missed site fails a test rather than double-playing live.
- Mapping (the worker fixes the exact discriminators in Task 1 Step 1 from live messages; these are the expected ones, from the existing readers):
  - **Strike attack roll:** `flags.pf2e.context.type === "attack-roll"` with `context.options` including `item:type:weapon` or `item:type:melee` (the `handleManualStrikeDamage` idiom; spell attacks are `spell-attack-roll`, a different type), `context.outcome` the degree; `isRanged` from `context.options` including `"ranged"` (the `handleRangedAttackForReactiveStrike` idiom); `weaponGroup` from `message.item?.system?.group`; `damageType` from `message.item?.system?.damage?.damageType ?? Object.values(message.item?.system?.damageRolls ?? {})[0]?.damageType` (as `strikeSoundContext`); `blocked` is **not** read (no Shield Block on a Strike attack message: left out); `sneakAttack` from `attackIsSneakAttack(message, message.item)` (#2233), kept only if the shape carries it, as the spec says. Slot: `strikeSlotKey(outcome, ctx)`.
  - **Attack spell:** `context.type === "spell-attack-roll"`, outcome as above, `damageType` from `spellDamageType(message.item)`; slot `spellAttackSlotKey(outcome, { damageType })`.
  - **Save spell result:** a `context.type === "saving-throw"` message whose origin is a spell (`context.options` includes an `origin:item:type:spell` option, or `flags.pf2e.origin.type === "spell"`; confirm live), outcome from `context.outcome`; slot `spellSaveSlotKey(outcome, { damageType })` where `damageType` is read from the origin spell (`fromUuidSync(flags.pf2e.origin.uuid)` or the cached actor item; unreadable -> the generic slot). The saver's side does not matter: the sound is the spell's, as the AI path plays it. One sound per save message.
  - **Heal:** the damage-roll message of a healing roll (live discriminator confirmed in Step 1; candidates `message.rolls[0].options?.damage?.healing`, or `context.options` including `healing`), with a total above 0; slot `heal` via `playHealSound` equivalent (`playSlot("heal")`), once per message.
- No double play inside the hook: a message id already handled is remembered in a small Set (cap 200) so a re-fire plays nothing; a reroll is a new message and plays.
- `soundOverrides` and the missing-file handling stay in `playSlot` (the hook only resolves slot keys). An unknown or null slot plays nothing.
- Left out: a Shield Block sound and a sneak-attack sound for human Strikes beyond what #2233's reader finds on the message; free-form combats the GM starts by hand.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2543, stays open"; the ticket goes to `verification` after merge (a player attacks, casts and heals in a generated encounter; each sound plays once).

## Live shape of the fields read

Compendium has no chat messages; the shapes below come from the module's existing readers (`handleManualStrikeDamage`, `handleRangedAttackForReactiveStrike`, `handleSaveRollForReactions`) and pf2e 8.7.2. Task 1 Step 1 is the worker's read-only live confirmation (the specifier asked for the real message shapes first).

| Field | Expected live shape | Read how |
|---|---|---|
| attack type | `message.flags.pf2e.context.type` `"attack-roll"` (Strike) or `"spell-attack-roll"` | string compare |
| options | `context.options` an **Array** of strings (`"item:type:weapon"`, `"ranged"`, `"item:group:sword"`, ...) | `.includes` |
| outcome | `context.outcome` `"criticalSuccess" | "success" | "failure" | "criticalFailure"` (absent on an unrolled card) | string |
| speaker | `message.speaker { scene, token }` ids (token, not uuid) | `combat.combatants.find((c) => c.tokenId === token)` |
| item | `message.item` a getter resolving the live item from `flags.pf2e.origin.uuid` (null when unresolvable) | `?.` everywhere |
| weapon fields | `item.system.group` String; `item.system.damage.damageType` String (real weapon) or `system.damageRolls` Object map (monster melee) | as `strikeSoundContext` |
| save | `context.type === "saving-throw"`, `context.domains` includes the save slug, `context.dc.value` Number, `context.options` includes origin options when the check came from a spell | confirm live |
| heal | a `damage-roll` message whose roll is healing | confirm live |
| marker | `message.flags["pf2e-dungeon-crawl"].moduleRolled` Boolean, set in `preCreate` | `?.` |

Type branches: Strike vs spell attack vs save vs heal vs a skill/other message (ignored); module-rolled vs sheet-rolled; module combat vs not; each outcome degree; ranged vs melee; real weapon vs monster strike item; spell damage type present vs unreadable; active GM vs other client. Each is in the tests, with the live (Array options, nested flags) message shape beside plain-value contexts.

## Review Focus

- A sheet-rolled player attack, attack spell, save spell and heal each play their sound once, on the active GM only (Task 2).
- An AI strike, spell or heal plays once, not twice (the marker), at every existing call site (Task 1).
- Outside a module combat nothing plays (Task 2).
- A non-roll message, a skill check, an unrolled card (no outcome) and a damage roll that is not a heal play nothing (Task 1).
- `soundOverrides` still redirect a slot for a human roll (Task 2).

## Planner findings

- **The marker needs a depth guard at every existing sound site;** the module already has this idiom (`moduleSaveRollDepth`, `moduleConditionDepth`). A test per site is the safety net, since a missed site would double-play live.
- **The pf2e message for a Strike's attack and its damage are separate;** the sound belongs to the attack roll (its outcome picks the slot), not the damage message, so the hook ignores damage rolls except heals.
- **Shield Block is not on the Strike attack message** (the AI path reads the target's raised shield); human Strikes keep the spec's "left out".
- **The hooks are registered at the top of `dungeon-combat.mjs`** (~1480-1521), not in `module.mjs`: the new hooks go beside them.
- **Defeat, condition, trap, door and reaction sounds are unchanged** (they already fire for both sides from module code).

---

### Task 1: The mapper and the module-roll marker

**Files:**
- Create: `scripts/human-combat-sounds.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`moduleRollDepth`, `withModuleRoll`, the `preCreateChatMessage` hook, each existing sound site wrapped)
- Test: `tests/human-combat-sounds.test.mjs` (new), `tests/dungeon-combat-module-roll-marker.test.mjs` (new)

**Interfaces:**
- Produces: `soundSlotForMessage({ context, options, item, isSpellOrigin, spellDamageType, healing, total }) => string | null` (pure: the slot key, or null); `strikeFactsFromMessage(message) => { outcome, isRanged, weaponGroup, damageType, sneakAttack }`; `withModuleRoll(fn)`; the marker flag name constant `MODULE_ROLLED_FLAG = "moduleRolled"`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world, after one player Strike, one attack spell, one save spell and one heal from a sheet, print for each chat message `flags.pf2e.context` (`type`, `options`, `outcome`, `domains`), `flags.pf2e.origin`, `message.item?.type`, and the heal roll's discriminator; record the four discriminators on the ticket (they fix the mapping above).
- [ ] **Step 2: Write the failing tests:** `soundSlotForMessage` returns `strikeCriticalHit`, `strikeMiss`, the weapon hit slot, `spellHit.<type>` / `spellMiss.<type>` (whatever `spellSlotKey` yields), `heal`, and null for a skill check, a message without an outcome, and a non-heal damage roll; ranged and group and damage type reach `strikeSlotKey`; `withModuleRoll` increments and always decrements (also on a throw); a message created inside `withModuleRoll` carries `moduleRolled` and one outside does not; for **each** existing sound call site a test runs the site with the roll stubbed and asserts the message it creates is marked. Fixtures carry live-shaped messages (nested `flags.pf2e.context`, Array options) and plain contexts.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/human-combat-sounds.test.mjs tests/dungeon-combat-module-roll-marker.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2543): human combat sound mapper and module-roll marker`.

---

### Task 2: The hook, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`handleHumanCombatSound`, its `Hooks.on("createChatMessage", ...)` beside the others), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-human-sounds.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `handleHumanCombatSound(message) => Promise<void>` (never throws; active GM only; module combats only; skips marked messages and already-handled ids).

- [ ] **Step 1: Write the failing tests:** a sheet-rolled Strike attack (hit, miss, critical, ranged bow, melee sword with slashing) plays the slot `strikeSlotKey` gives, once; a sheet-rolled spell attack and a spell save play the spell slots with the spell's damage type; a heal plays `heal` once; the same message handled twice plays once; a marked message plays nothing; a message on a scene with no module combat plays nothing; a non-active-GM client plays nothing; `soundOverrides` for the slot are honoured (the resolved path is the override); a defeated or missing combatant does not matter (the sound is the roll's); a non-roll message plays nothing. Fixtures use live-shaped messages.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.** Run `update-architecture-docs` (the new `scripts/human-combat-sounds.mjs` and its imports go into `docs/architecture.md` in the same PR).
- [ ] **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/human-combat-sounds.test.mjs tests/dungeon-combat-module-roll-marker.test.mjs tests/dungeon-combat-human-sounds.test.mjs` plus the existing sound tests (`tests/dungeon-sound*.test.mjs`, name the real files); PASS; one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#2543): combat sounds for human-controlled actors (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2543, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** yes: a new `scripts/human-combat-sounds.mjs` imported by `dungeon-combat.mjs`; Task 2 refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** in a generated encounter a player attacks (hit and miss), casts an attack spell and a save spell, and heals: each sound plays once; an AI creature's strike, spell and heal still play once each.
- **Owner-review points:** (1) the module-roll marker is new on module-created messages; (2) quick bursts of messages can overlap sounds, as the AI path already can; (3) Shield Block and the sneak-attack sound for human Strikes are left out unless the live message carries them.
