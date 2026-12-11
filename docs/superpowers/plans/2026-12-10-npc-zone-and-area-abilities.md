# NPC Zone and Area Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** NPCs use Conductive Downpour (a 60-ft zone that gives weakness to electricity and costs movement) and Scraping Clamor (an area buff for all creatures within 30 ft, caster included). Sanguine Rain, Catchy Slogan, Technology Control and Chaotic Spawning stay out and are listed in the audit.

**Architecture:** (1) A `createZone` entry (`data/npc-prose-abilities.json`, run by `scripts/npc-prose-execute.mjs:188`) may carry `effect: { uuid, who? }`; a new zone behavior forwards Foundry 14 Region token enter and exit events (the shape `scripts/trigger-region-behavior.mjs` already uses) to a handler in `scripts/prose-zones.mjs` that gives or removes the effect; creation applies it to everyone inside; expiry, source defeat and combat end remove it through the existing zone cleanup (`sweepExpiredZones`, `removeZonesOfDefeatedSource`, `removeAllZones`). (2) Terrain gains `levels` and `exemptIfSpeed` (`buildCellCost`, `scripts/terrain-modes.mjs:40-101`; the Region behavior schema `scripts/terrain-region-behavior.mjs:20`). (3) Scraping Clamor is one entry in #1758's table (`data/npc-ally-area-effects.json`, `scripts/npc-ally-area-table.mjs`) with a new audience `allCreatures`.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-zone-and-area-abilities-design.md` (#1762; Scraping Clamor depends on #1758's table)

## Global Constraints

- Zone creature effect: creatures inside get it at creation; a creature that enters gets it and one that leaves loses it; expiry, source defeat and combat end remove it from everyone. The effect carries its own flag, NOT `agentSelfEffect` (the #1249 lesson). The exact Foundry 14 event names are confirmed by the worker (`CONST.REGION_EVENTS.TOKEN_ENTER` / `TOKEN_EXIT`, as `trigger-region-behavior.mjs` does).
- Terrain fields, both optional: `levels` (a difficulty level per movement mode, passed to `difficultExtra`; greater difficult terrain costs 2 extra) and `exemptIfSpeed` (a creature with that real Speed pays nothing). Existing zones carry neither and behave exactly as before.
- Conductive Downpour: a 60-ft emanation for 1 minute, following the source; the system's weakness 10 to electricity effect; terrain `levels: { fly: 2, land: 1, climb: 1 }` with `exemptIfSpeed: "swim"`.
- Scraping Clamor: all creatures within 30 ft (foes included, and the NPC itself, owner-approved), the system's effect (+1 circumstance to saves against auditory effects) until the start of the NPC's next turn.
- Both entries pinned by `descriptionHash`; the audit fixture fails on a new unreviewed variant; Sanguine Rain (concealment between creatures and a lock on ending persistent bleed are inexpressible; fast healing alone would be a partial ability), Catchy Slogan, Technology Control, Chaotic Spawning are listed with what is missing. Tickets: #1965, #1966, #1967.
- Foundry 14 only. Deployment impact: none. Architecture impact: `scripts/prose-zones.mjs` gains an import edge to the new behavior file, and a new behavior file is added (Task 2), so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Third behavior, new file:** `scripts/zone-effect-region-behavior.mjs` (a copy of the `trigger-region-behavior.mjs` pattern: `buildZoneEffectRegionBehaviorType`, `registerZoneEffectRegionBehavior`, `setZoneEffectHandler`, no combat imports), registered in `scripts/module.mjs` beside `registerTerrainRegionBehavior`/`registerTriggerRegionBehavior` (lines 251-257), and declared under `documentTypes.RegionBehavior` in `module.json` like the other two (the worker mirrors how `module.json` declares the trigger behavior). A zone with an `effect` carries BOTH the terrain behavior (when it has terrain) and the zone-effect behavior; `buildZoneRegionData` (`prose-zones.mjs:34`) adds a second behavior entry, and the zone flag stores `effect: { uuid, who }`.
- **Handler lives in `prose-zones.mjs`** (`onZoneEffectEvent({ event, region, tokenDocument })`) with injected deps (`fromUuid`, `createEffectOn(actor, source)`, `removeEffectFrom(actor, flagKey)`), so it imports no combat code; `module.mjs` wires it with `setZoneEffectHandler`.
- **Effect identity for removal:** each created effect carries `flags.pf2e-dungeon-crawl.zoneEffect = { regionId }`; removal deletes effects with that regionId from an actor that leaves, and from every actor on zone removal (`removeZone`, which already runs on expiry, source defeat, token deletion and `removeAllZones`; the new removal step finds actors by scanning the scene's tokens for the flag).
- **`who` predicate** is a small closed set (`any`, `notSource`, `foes`, `allies` relative to the source token); unknown values reject the entry.
- **Initial occupants:** at creation, `region.tokens` (or the scene tokens whose center lies inside the shape via `region.testPoint`) get the effect; the worker uses whichever Foundry 14 API is available and tests with a stub.
- **`levels` in `buildCellCost`:** when a zone has `levels`, its cost for the mover's `mode` is `difficultExtra(actor, levels[mode])` (mode missing in `levels` means no cost), skipped when `exemptIfSpeed` names a Speed the actor really has (`actor.system.attributes.speed.otherSpeeds` contains the type, or `speed.value` for land). It is the same pure-cost-zone treatment `appliesToModes` already gets in the loop at `terrain-modes.mjs:70-76`.
- **Scraping Clamor audience:** `allCreatures` with `includeSelf: true` (the existing `allyEffectArea` descriptor already has `includeSelf`); `resolveAllyBuffTargets` only looks at allies, so the entry's audience adds opponents inside the radius for this one family member via an optional `params.audience: "all"` (default unchanged). If #1758 has not merged, stop and tell the dispatcher; Tasks 1-4 (Conductive Downpour) do not depend on it.

## Review Focus

- A creature walking into then out of the zone: effect given once, removed on exit; a second entry does not stack a duplicate.
- The zone expires, its source is defeated or deleted, or combat ends: every holder loses the effect.
- A token teleported or force-moved into the zone: the Foundry event still fires and the effect is given.
- A flying creature pays 2 extra per square, a land or climbing creature 1 extra, a swimmer 0 (a creature with a real swim Speed); a creature that ignores difficult terrain pays per `difficultExtra`.
- Existing zones (rubble, uneven, Conjure Storm's mode-scoped zone) cost exactly what they did before.
- Scraping Clamor reaches foes and the caster, not creatures beyond 30 ft or without line of sight if the shared application requires it, and expires at the start of the NPC's next turn.
- A changed description for either ability disables only that entry.

---

### Task 1: Terrain `levels` and `exemptIfSpeed`

**Files:**
- Modify: `scripts/terrain-modes.mjs` (`buildCellCost`), `scripts/terrain-region-behavior.mjs` (schema fields `levels`, `exemptIfSpeed`), `scripts/prose-zones.mjs` (`buildZoneRegionData` passes both through `terrain`)
- Test: `tests/terrain-modes-levels.test.mjs` (new), extend `tests/prose-zones.test.mjs`

**Interfaces:**
- Produces: zone terrain `{ kind, levels?: { fly?: number, land?: number, climb?: number, swim?: number, burrow?: number }, exemptIfSpeed?: "swim" | "fly" | "climb" | "burrow" }`.

- [x] **Step 1: Write failing tests:** a zone with `levels: { fly: 2, land: 1, climb: 1 }` costs a flyer 3, a land mover 2, a climber 2, a burrower 1 (no entry); `exemptIfSpeed: "swim"` makes an actor with a swim Speed pay 1; an actor ignoring difficult terrain pays per `difficultExtra`; existing zone shapes produce identical costs (snapshot a few).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/terrain-modes-levels.test.mjs tests/prose-zones.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement** inside the existing `terrain.zones` loop in `buildCellCost`, next to the `appliesToModes` branch.
- [x] **Step 4: Run to verify pass:** same command plus `tests/terrain-modes*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: zone terrain levels and exemptIfSpeed (Refs #1762)"
```

### Task 2: Zone-effect behavior and handler

**Files:**
- Create: `scripts/zone-effect-region-behavior.mjs`
- Modify: `scripts/prose-zones.mjs` (`buildZoneRegionData` second behavior and flag `effect`; `onZoneEffectEvent`; creation-time application; removal of holders on zone removal), `scripts/module.mjs` (register behavior and wire the handler), `module.json` (declare the behavior type as the other two are declared)
- Test: `tests/zone-effect-region-behavior.test.mjs`, `tests/prose-zones-effect.test.mjs` (new)

**Interfaces:**
- Produces: `buildZoneEffectRegionBehaviorType()`, `registerZoneEffectRegionBehavior(config?)`, `setZoneEffectHandler(fn)`, `ZONE_EFFECT_BEHAVIOR_TYPE`; `onZoneEffectEvent({ event: "enter" | "exit", region, tokenDocument }, deps)`; `whoMatches(who, sourceTokenId, tokenDocument, dispositionOf): boolean`.

- [x] **Step 1: Write failing tests:** the behavior forwards `enter` and `exit` to the handler and never throws; entering gives the effect once with the `zoneEffect.regionId` flag, leaving removes it; `who` set members; creation applies to tokens already inside; removing the zone removes the effect from every holder; the effect is not tagged `agentSelfEffect`.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/zone-effect-region-behavior.test.mjs tests/prose-zones-effect.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Confirm the Foundry 14 event constants and the initial-occupants API; record both in the PR.
- [x] **Step 4: Run to verify pass:** same command plus `tests/trigger-region-behavior*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts module.json tests
git commit -m "feat: zone creature effects synced on enter and exit (Refs #1762)"
```

### Task 3: Conductive Downpour entry and execution

**Files:**
- Modify: `data/npc-prose-abilities.json` (the Conductive Downpour entry: `createZone` step with `distanceFeet: 60`, `duration: 60`, `followsSource: true`, `effect`, terrain `levels` and `exemptIfSpeed`; pinned `descriptionHash`), `scripts/npc-prose-table.mjs` (validator accepts the new step fields), `scripts/npc-prose-execute.mjs` (`createZone` case passes `effect`)
- Test: `tests/npc-prose-conductive-downpour.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** the real item matches the entry and a one-word change does not; the table validator accepts `effect`, `levels`, `exemptIfSpeed` and rejects an unknown `who`; executing the entry creates a 60-ft following zone with the weakness effect on occupants and the terrain fields; the audit lists Sanguine Rain, Catchy Slogan, Technology Control and Chaotic Spawning with what is missing.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-prose-conductive-downpour.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Take the effect uuid and text from the pf2e packs (pinned 8.7.2; see #1909).
- [ ] **Step 4: Run to verify pass:** same command plus the existing prose tests (`tests/npc-prose*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts data tests
git commit -m "feat: NPCs use Conductive Downpour (Refs #1762)"
```

### Task 4: Scraping Clamor (needs #1758's table)

**Files:**
- Modify: `data/npc-ally-area-effects.json` (Scraping Clamor entry: 30 ft, `includeSelf: true`, `audience: "all"`, the system effect, pinned hash), `scripts/npc-ally-area-table.mjs` (validator and descriptor accept `audience`), `scripts/dungeon-combat.mjs` (`resolveAllyBuffTargets` adds opponents in range and line of sight when `params.audience === "all"`)
- Test: `tests/dungeon-combat-scraping-clamor.test.mjs` (new)

- [ ] **Step 1: If `scripts/npc-ally-area-table.mjs` is not on `origin/main`, stop and tell the dispatcher; do not rebuild #1758.**
- [ ] **Step 2: Write failing tests:** the effect reaches foes, allies and the caster within 30 ft and none beyond; it expires at the start of the NPC's next turn; a changed description disables the entry; `audience` unset behaves as before for every other entry.
- [ ] **Step 3: Run to verify failure:** `npx vitest run tests/dungeon-combat-scraping-clamor.test.mjs` Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify pass:** same command plus #1758's tests. Expected: PASS. Commit:
```bash
git add scripts data tests
git commit -m "feat: NPCs use Scraping Clamor (Refs #1762)"
```

### Task 5: Vocabulary, audit, architecture, version, PR

- [ ] **Step 1:** Add `tests/npc-zone-area-vocabulary.test.mjs` asserting both entries are described to the model (the zone's radius, effect and terrain cost; the clamor's audience).
- [ ] **Step 2:** Regenerate the self-ability audit fixture rows (`unmodeledTarget` to modeled for the two; the four left out keep their class with the recorded reason) and review the diff.
- [ ] **Step 3:** Run `update-architecture-docs` (new `scripts/zone-effect-region-behavior.mjs`, imported by `module.mjs`; `prose-zones.mjs` edges) and commit its output.
- [ ] **Step 4:** `npx vitest run` Expected: PASS.
- [ ] **Step 5:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 6: PR.** Body says "Refs #1762" (no closing keyword) and records the Foundry 14 event names. It needs a live check (a Conductive Downpour with a creature walking in and out, a flyer's movement cost; a Scraping Clamor), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open. A new Region behavior needs a world reload after deploy.
```bash
git add docs scripts data tests module.json
git commit -m "feat: zone and area ability vocabulary, audit rows, architecture; bump version for #1762"
```
