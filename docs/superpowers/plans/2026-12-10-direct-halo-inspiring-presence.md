# Direct Halo Inspiring Presence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While the empyreal dragon's halo is out, the +1 status bonus of Inspiring Presence follows the halo: creatures within the aura radius of the halo's square have it, the dragon does not.

**Architecture:** The `deployAuraSource` step gains an optional `effect`. `deployAura` (`scripts/aura-source.mjs`) creates a circular zone at the halo's square through `createZone` (`scripts/prose-zones.mjs`) carrying #1762's zone creature effect, and stores the zone's `regionId` in the halo's own flag record. Every existing halo teardown path already funnels through `recallAura`, so `recallAura` also removes the zone; #1762's `removeZone` strips the effect from every holder.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-direct-halo-inspiring-presence-design.md` (#1593)

## Global Constraints

- Effect: the compendium "Effect: Inspiring Presence (Empyreal Dragon)" (`pf2e.bestiary-effects`, id `tgF8r8uXyw3IFWBp`, rules: one `FlatModifier` +1 status to `saving-throw` and `skill-check`, unlimited duration). The effect keeps its own traits; it is NOT tagged `agentSelfEffect` (#1762's flag rule).
- Zone radius is read from the dragon's own Inspiring Presence item with `auraRadiusFeet(actor, step.auraName)` (`scripts/npc-area-heal.mjs:73`), the same value the halo candidates already use. The dragon is excluded (`who: "notSource"`).
- The `direct-halo` roll option still switches the native aura off and clears on recall, which returns the native aura. Do not touch that.
- The entry's `descriptionHash` pin (`0b595dbd25551e`) is unchanged.
- Out of scope: "The dragon can choose to exclude any creatures from the aura" (recorded in `limitations`).
- Foundry 14 only. Deployment impact: none beyond #1762's world reload. Architecture impact: `aura-source.mjs` gains an import of `prose-zones.mjs` (a new edge), so the last task runs `update-architecture-docs` (the spec said "none expected"; the edge changes that).
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Dependencies and ordering

- **#1762 Tasks 1 to 3 must be on `origin/main`** (`docs/superpowers/plans/2026-12-10-npc-zone-and-area-abilities.md`: Task 2 gives `createZone` its `effect` field, the enter/exit sync and `removeZone` stripping holders). If they are not, the worker does nothing and tells the dispatcher. The worker reads #1762's merged `effect` shape (`{ uuid, who }`) and the UUID form its validator accepts, and uses the same here: if the validator rejects the id form `Compendium.pf2e.bestiary-effects.Item.tgF8r8uXyw3IFWBp`, use the form it accepts (the linked-effect regex does not allow parentheses, so a name-form UUID for this effect will not validate).

## Planner findings

- **One teardown funnel.** Recall by Sustain (`recallAuraSource` step), defeat (`recallAuraOfDefeated`), token deletion (`recallAuraOfDeletedToken`) and combat end (`recallAllAuras`) all call `recallAura(actor, scene)`; a dangling record is cleared by `sweepDanglingAuras`/`deployedAuraSource` through `clearFlags`. Putting the zone's id in the `auraSource` flag record and removing it in `recallAura` covers all of them. `removeZonesOfDefeatedSource` (`prose-zones.mjs:183`) is a second net keyed by the source token.
- **`deployAura` re-toss:** it calls `recallAura` first, so a second toss moves the zone (old one removed, new one created).
- **Zone failure degrades, never blocks.** If `createZone` throws, the halo is still tossed (the marker and the module's own aura consumers work), the report carries a note that the +1 bonus is not applied, and the action is spent. Reason: failing the whole toss would leave the dragon with its native aura off and no halo, strictly worse.
- The record written by `deployAura` is `{ type: "point", x, y, markerId, deployedAtWorldTime }`; `zoneRegionId` is added. `deployedAuraSource` returns `{ x, y, markerId }`; keep that shape and add nothing the callers do not read.

## Review Focus

- Toss, then a creature walks into the radius: it gets the effect; it walks out: it loses it; the dragon never has it.
- Recall (Sustain), the dragon defeated, its token deleted, combat ended, the marker light deleted by hand: the zone is gone and no creature keeps the bonus; no creature has it twice.
- Toss to a second square while the first is out: exactly one zone exists, at the new square.
- Halo zone creation fails: the halo is out, a note says the bonus is not applied, the action is spent.
- The dragon has no Inspiring Presence item (radius null): the existing candidate code already offers no square; the executor must not create a zone with a null radius.
- The roll option clears on recall and the native aura returns while the zone is gone.

---

### Task 1: `effect` on the `deployAuraSource` step

**Files:**
- Modify: `scripts/npc-prose-table.mjs:132-135`, `data/schema/npc-prose-abilities.schema.json` (the `deployAuraSource` branch)
- Test: `tests/npc-prose-table.test.mjs`

**Interfaces:**
- Produces: step shape `{ op: "deployAuraSource", rangeFeet, auraName?, effect?: { uuid: string, who?: string } }`, validated with the same helper #1762 added for `createZone`'s `effect` (reuse it; do not copy it). `who` defaults to `notSource` for this op.

- [x] **Step 1: Write failing tests:** a `deployAuraSource` step with a valid `effect` passes both the hand validator and the JSON schema; an unknown `who` and a missing `uuid` are rejected by both; a step without `effect` still passes.
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-table.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the validator and schema branches.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1593: effect on deployAuraSource`.

### Task 2: Halo zone lifecycle

**Files:**
- Modify: `scripts/aura-source.mjs` (`deployAura`, `recallAura`), `scripts/npc-prose-execute.mjs:144-156`
- Test: `tests/aura-source-zone.test.mjs` (new; mirror the existing aura-source tests' scene stubs)

**Interfaces:**
- Consumes: `createZone`, `removeZone` (`prose-zones.mjs`, with #1762's `effect`), `auraRadiusFeet` (`npc-area-heal.mjs`).
- Produces: `deployAura(actor, scene, point, { marker, worldTime, zone? })` where `zone` is `{ radiusFeet: number, effect: { uuid, who }, sourceTokenId: string | null, name: string }`; when given it creates the zone (`shape: "burst"`, `distanceFeet: radiusFeet`, `center` the square's center pixel, `durationSeconds: null`, `followsSource: false`, `itemKey: "direct-halo"`, no terrain) and returns `{ x, y, markerId, zoneRegionId: string | null }`; `zoneRegionId` is persisted in the `auraSource` record. `recallAura` removes `zoneRegionId` with `removeZone` before clearing flags and stays idempotent. The executor passes `zone` built from the step (`effect` present, `auraRadiusFeet` non-null, the combatant's token id, the item's name) and adds `report.notes` when `zone` was requested but `zoneRegionId` is null.

- [x] **Step 1: Write failing tests:** deploy with `zone` creates one zone at the square's center with the radius and effect and stores its id in the flag; a second deploy removes the first zone and leaves one; `recallAura` removes the zone and clears flags, and calling it again is a no-op; `recallAuraOfDefeated`, `recallAuraOfDeletedToken` and `recallAllAuras` each remove it; `createZone` throwing leaves the halo deployed with `zoneRegionId: null` and a note in the executor report; no `effect` or null radius creates no zone; a deploy without `zone` behaves exactly as before (existing aura-source tests untouched).
- [x] **Step 2: Run** `npx vitest run tests/aura-source-zone.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** in `deployAura` after the marker is created and before the flag write (catch a zone error, log, continue with null; if the flag write then fails, also remove the zone in the existing rollback). `recallAura` removes the zone first.
- [x] **Step 4: Run** the new test plus `npx vitest run tests/aura-source*.test.mjs tests/npc-prose-execute*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1593: the halo carries a zone with Inspiring Presence`.

### Task 3: Entry, audit, architecture, release

**Files:**
- Modify: `data/npc-prose-abilities.json` (`direct-halo|empyreal-dragon`: add `effect: { uuid, who: "notSource" }` to the `deployAuraSource` step; replace the first `limitations` line with "The dragon's choice to exclude creatures from the aura is not modelled (the native aura does not model it either)"; update `summary` is unchanged; update `reviewer`), `docs/architecture.md`, `module.json`
- Test: `tests/npc-prose-direct-halo-effect.test.mjs` (new), `tests/npc-prose-coverage.test.mjs`, `tests/npc-prose-long-tail-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the shipped entry's step carries the effect and passes the validators; the pinned hash still matches the real item; the entry's limitations no longer say the bonus does not follow the halo.
- [ ] **Step 2: Run** `npx vitest run tests/npc-prose-direct-halo-effect.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Edit** the entry.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Run** the `update-architecture-docs` skill for the new `aura-source.mjs` to `prose-zones.mjs` edge; fetch `origin/main`; bump `module.json` (patch); commit `#1593: Direct Halo entry (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1593`, no closing keyword. The verifier checks live: with an empyreal dragon's halo out, an ally in the radius has Inspiring Presence and loses it on leaving; recalling the halo removes it from everyone and the native aura returns.
