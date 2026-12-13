# Berry Clusters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Drainberry Bush's integer berry counter (#1935's `healCounters`) into a list of cluster expiry times in world time: each cluster lasts one day, expired clusters drop on every read, Consume Berries uses the soonest-expiring one, the first read rolls the bush's own 1d6+3 clusters, an old integer counter migrates, and `growBerries` is ready for Drain Blood (#2369) to call.

**Architecture:** All changes are in `scripts/npc-heal-records.mjs` (the records), its callers in `scripts/dungeon-combat.mjs` (`ownStateHealBlocked` and the `spendCounter` dep) and the table validator `scripts/npc-own-state.mjs` plus one new field in `data/npc-own-state-abilities.json`. No new file or import.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-berry-clusters-design.md`; builds on #1935 (`docs/superpowers/specs/2026-12-11-scene-gated-heals-design.md`) and #1817's world-time records. Drain Blood is #2369.

## Global Constraints

- Storage: `flags.pf2e-dungeon-crawl.healCounters[<key>]` becomes an **Array of finite numbers** (cluster expiry times, world seconds); `<key>` stays `blood-berries` (kebab-case, never dotted). A cluster is expired when `expiry <= now`; every read ignores expired entries and the count is the number left.
- Lifetime: `lifetimeSeconds: 86400` added to the Consume Berries entry's `effect.spendsCounter` in `data/npc-own-state-abilities.json` (the table validator in `scripts/npc-own-state.mjs` learns the key: an integer above 0, optional, default 86400 when absent). The entry's `descriptionHash`es are unchanged.
- First read: when nothing is stored for the key and the creature's own source item still hashes to the pin, roll `rollFormula` (1d6+3), store that many clusters each expiring `now + lifetimeSeconds`, and return the count. An unpinned or missing source item stores nothing and reads 0 (as today).
- Migration: a stored **integer** n reads as n clusters; at the first async read (`ensureCounter`) it is rewritten as n entries expiring `now + lifetimeSeconds` (the spec says "rewritten on the next change", but a read-only migration would renew the expiry on every read, so the first read writes it; recorded for the specifier). The synchronous `readCounter` used for the offer gate (`healBlocked`) counts an integer as n without writing.
- Consuming: `spendCounter(actor, key, now)` removes the live cluster that expires soonest, rewrites the list without it and without expired entries; with none live it changes nothing and returns false. Consume Berries is not offered when the count is 0 (the existing gate, now clusters).
- Growth: `growBerries(actor, count, { spec, roll, itemText, now }) => Promise<number>` (clusters added): first ensures the bush's initial clusters exist (the first-read roll above, so growth before the first read never skips the 1d6+3), then appends `count` entries expiring `now + lifetimeSeconds`; `count` below 1 or not an integer adds nothing; never throws (a failed write is logged and returns 0). Nothing calls it until #2369 models Drain Blood (one call per damaged creature, passing the count).
- Left out: players plucking or eating clusters.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2151, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Checked in the source (`scripts/npc-heal-records.mjs`, the Consume Berries entry: `own-state|consume-berries`, hash `0e99237bb65c5c`, cost 1, heal `2d8+10`, `spendsCounter: { key: "blood-berries", rollFormula: "1d6+3", sourceItem: { name: "Blood Berries", descriptionHash: "0e5e20e4e55b97" } }`); Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Shape |
|---|---|
| the flag | `actor.getFlag(MODULE_ID, "healCounters")` is a plain object `{ "blood-berries": <integer> }` today (legacy) or `{ "blood-berries": [<number>, ...] }` after this change; a Foundry flag round-trips an Array as an **Array** (a `setFlag` on an object merges keys but replaces an Array value wholesale, which is what a rewrite needs) |
| world time | `game.time.worldTime` Number of seconds; injected as `now` |
| the source item | an `action` named `Blood Berries` on the bush actor; text hashed with `descriptionHash` |
| the roll | `new Roll("1d6+3").evaluate().total`, an integer 4 to 9 |

Type branches: flag absent, legacy integer, Array, mixed or junk entries (a non-number in the Array is dropped, a negative or NaN counts as expired), non-object flag. Each is in the tests, with the legacy integer fixture and a live-shaped Array fixture.

## Review Focus

- Expired clusters never count and never get consumed (Task 1).
- Consume Berries removes the soonest-expiring cluster, not the first stored (Task 1).
- A legacy integer neither loses nor renews clusters across repeated reads (Task 1).
- Growth before the first read still gets the 1d6+3 initial roll (Task 1).
- With zero live clusters the ability is not offered and no heal is applied (Task 2).
- An unreadable flag reads as zero and never throws (Task 1).

## Planner findings

- **Migration needs a write at first read:** an integer read as "n clusters expiring a day after first read" has no stored first-read time, so computing the expiry on every read would renew it forever; the plan writes the list at the first async read (`ensureCounter`). The synchronous offer gate counts the integer without writing.
- **Growth must not skip the initial roll**: `growBerries` calls the same first-read path before appending, otherwise a bush that grew clusters before any Consume Berries read would never roll its 1d6+3.
- **`spendCounter` already takes `(actor, key)`** and the executor dep is `spendCounter: (spec) => spendCounter(actor, spec.key)`; the signature gains an optional `now` (default `game.time.worldTime`) so no caller changes except to pass it.
- **No architecture change** (edits to existing files only), so no `docs/architecture.md` task.

---

### Task 1: The cluster records

**Files:**
- Modify: `scripts/npc-heal-records.mjs`, `scripts/npc-own-state.mjs` (validator), `data/npc-own-state-abilities.json` (`lifetimeSeconds`)
- Test: `tests/npc-heal-records.test.mjs` (extend), `tests/npc-own-state-table.test.mjs` (the new field)

**Interfaces:**
- Produces: `BERRY_LIFETIME_SECONDS = 86400` (the default); `liveClusters(value, now) => number[]` (the finite entries above `now`, sorted ascending); `readCounter(actor, key, now)` (null when never stored, else the live count; an integer legacy value is its integer); `counterAfterRoll`/`ensureCounter(actor, spec, { roll, itemText, now })` now returning the live count and writing the list on first roll or migration; `spendCounter(actor, key, now)`; `growBerries(actor, count, { spec, roll, itemText, now })`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print `bush.getFlag("pf2e-dungeon-crawl", "healCounters")` for a Drainberry Bush that has used Consume Berries (an integer today), `game.time.worldTime`, and confirm a `setFlag` Array value round-trips as an Array on a throwaway actor (never the real bush; owner confirmation before the write). Record on the ticket.
- [ ] **Step 2: Write the failing tests:** first read rolls 1d6+3 (a fake `roll` returning 7) and stores 7 entries each `now + 86400`; a read 86400 s later counts 0; two clusters with different expiries: `spendCounter` removes the earlier one and keeps the later; expired entries are dropped on that write; a legacy integer 3 reads 3 from `readCounter` without a write, and `ensureCounter` rewrites it as 3 entries expiring `now + 86400`, with a second `ensureCounter` at `now + 100` leaving the expiry at the first value (not renewed); `growBerries(actor, 2)` on a bush never read rolls the initial clusters first and then adds 2 (count initial + 2) each expiring a day after `now`; `growBerries(actor, 0)`, `-1` and `1.5` add nothing; a rejecting `setFlag` returns 0 and logs; an unpinned source item stores nothing and reads 0; a flag holding junk (`"x"`, `[NaN, "a", -5, 100]`) reads without throwing; the validator accepts `lifetimeSeconds: 86400` and rejects `0` and `"day"`; the shipped table entry validates.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-heal-records.test.mjs tests/npc-own-state-table.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2151): berry clusters expire`.

---

### Task 2: Wire the executor and the offer

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`ownStateHealBlocked`, the `spendCounter` dep: pass `now`)
- Test: `tests/dungeon-combat-own-state-heal-records.test.mjs`, `tests/npc-own-state-scene-heals.test.mjs`, `tests/npc-own-state-execute.test.mjs` (name the files that fail first)

**Interfaces:**
- Consumes: Task 1.
- Produces: `ownStateHealBlocked` computes with `now = game.time.worldTime` and blocks when no live cluster remains; `spendCounter: (spec) => spendCounter(actor, spec.key, now)`; Consume Berries spends the soonest-expiring cluster.

- [ ] **Step 1: Write the failing tests:** with three clusters (one expired) Consume Berries is offered, heals once and leaves one live cluster, the soonest-expiring gone; with only expired clusters it is not offered and nothing is healed; with the legacy integer 0 it is not offered; the first offer on a never-read bush rolls the clusters and stores the list; the lockout path of Absorb the Bloom is unchanged (its tests still pass).
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus `tests/npc-heal-records.test.mjs` and the three files above. PASS.
- [ ] **Step 5: Commit** `feat(#2151): Consume Berries uses clusters`.

---

### Task 3: The version bump

**Files:**
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-heal-records.test.mjs tests/npc-own-state-table.test.mjs tests/dungeon-combat-own-state-heal-records.test.mjs tests/npc-own-state-scene-heals.test.mjs`; PASS; one full suite on the branch before the PR. No `docs/architecture.md` change (no new file or import); confirm with `git diff --stat`.
- [ ] **Step 2: Commit** `feat(#2151): berry clusters (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2151, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Drainberry Bush rolls its clusters on first use; the count falls as world time passes a day; Consume Berries heals and uses the soonest cluster; it is not offered when none are left; a bush holding the old integer keeps its count and the clusters then expire a day later. Growth is verified when #2369 lands.
- **Owner-review points:** (1) world time (a day) rather than combat rounds, as the spec says; (2) the migration writes at first read rather than "on the next change", which keeps the expiry fixed.
