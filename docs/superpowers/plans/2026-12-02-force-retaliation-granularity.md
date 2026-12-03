# Per-Creature Retaliation Grudges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each encounter force a **retaliation** setting for when another non-party force attacks it: `force` (today: both whole forces become hostile), `attackerOnly` (the victim's whole force becomes hostile to that one attacker), or `victimOnly` (only the creature that was hit and the attacker become hostile). Default stays `force`; pairs live in a separate combat flag `grudges` so #1224's table edits never touch them.

**Architecture:** `force.retaliation` on the force model (`defaultForce`/`normalizeForce`, `forceSectionHtml`, `readForcesFromForm`) copied into the combat `forces` table by `buildForceTable`; `scripts/force-hostility.mjs` gains the pure `grudgeMatches`, `readGrudges`, `grudgesWith` and `retaliationFor`, extends `areHostile` with the grudge check, and extends `recordAttack` to write grudge pairs per the **victim force's** setting (the three existing `recordAttack` call sites in `dungeon-combat.mjs` are unchanged).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 combat flags, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-force-retaliation-granularity-design.md`

## Global Constraints

- **Existing facts (verified):** `scripts/force-hostility.mjs`: `forceIdOf(combatant)` (party for any token whose disposition is not -1, else the `forceId` token flag or `"default"`), `readForces(combat)` (the `forces` combat flag or null), `areHostileForces(forces, fa, fb)` (party vs non-party always true; `all` hostility on either side; `hostileTo` lists; no table -> false for two non-party sides), `areHostile(combat, a, b)` (`a.id === b.id` -> false), `withRetaliation(forces, attackerForce, victimForce)` (returns the same object for party/same-force/unknown victim; adds the attacker force to the victim force's `hostileTo` and, when the attacker's force is `players` mode, the reverse), `recordAttack(combat, attacker, victim)` (reads forces, applies `withRetaliation`, writes the flag only when changed, swallows and logs errors); `recordAttack` is called at `dungeon-combat.mjs` lines ~5120, ~9687 and ~13538 (the latter two guarded by `if (readForces(combat))`); `buildForceTable(forces)` (`encounter-generator.mjs` line 62) returns `{ [id]: { hostility, hostileTo: [] } }`; `areHostile` is called on hot paths (candidate building), so the grudge read must be cheap (one `combat.getFlag` and an array scan; no per-call allocation beyond that); tests: `tests/force-hostility.test.mjs`.
- **Model:** `force.retaliation: "force" | "attackerOnly" | "victimOnly"`, default `"force"`; `defaultForce` returns it, `normalizeForce` coerces any other value to `"force"` (`RETALIATIONS` constant); `buildForceTable` copies it into the table entry (`{ hostility, hostileTo, retaliation }`); a table entry without it (older combats) reads as `"force"` via `retaliationFor(forces, forceId)`.
- **Storage:** combat flag `pf2e-dungeon-crawl.grudges`: array of pairs `[sideA, sideB]` where each side is the string `token:<tokenId>` or `force:<forceId>`; a missing/malformed flag reads as `[]` (`readGrudges(combat)` filters out non-array / non-2-string entries); created on the first per-creature response and removed with the combat (it is a combat flag, no extra cleanup); pairs de-duplicated order-insensitively.
- **Matching (`grudgeMatches(grudges, a, b)`, pure):** a combatant `c` is described by `{ tokenId: c.token?.id ?? c.tokenId, forceId: forceIdOf(c) }`; two combatants match a pair when one side matches `a` and the other matches `b` in **either** order, where `token:<id>` matches the combatant's token id and `force:<id>` matches its force id; a grudge never makes two members of the same force hostile and never involves the party (the matcher returns false when either combatant is party or both share a force id -- tested); `areHostile` keeps every existing rule first, then returns true when `grudgeMatches(readGrudges(combat), a, b)`.
- **Recording (`recordAttack`):** unchanged entry point and swallow-and-log behavior. Compute `attackerForce`/`victimForce`; party or same-force or unknown victim force -> nothing (as today). Read the **victim force's** `retaliation`: `force` -> today's `withRetaliation` path exactly; `attackerOnly` -> add `["token:<attackerTokenId>", "force:<victimForce>"]`; `victimOnly` -> add `["token:<attackerTokenId>", "token:<victimTokenId>"]`. De-duplicate; write only when the list changed; an attacker or victim without a token id writes nothing. Per spec an `all`-mode attacker needs no grudge but must not error (`areHostileForces` already makes it hostile) -- write nothing for it. **Per-creature responses never add force-wide `hostileTo` edges** (mutual pairs only).
- **Dialog:** `forceSectionHtml` gains a select `name="force-<id>-retaliation"` labelled "When attacked by another force" with three localized options ("Whole forces turn hostile" / "Whole victim force vs that attacker" / "Only the creature hit"), rendered like the other selects (`options(...)` helper); `readForcesFromForm` reads it through `normalizeForce`; **keep `forceSectionHtml`'s positional signature** (label via `labels`, with English defaults); #1223's presets pass `retaliation` through `normalizeForce` (note in #1223's plan). Strings in `lang/en.json` (`PF2EDC.Encounter.Retaliation`, `RetaliationForce`, `RetaliationAttackerOnly`, `RetaliationVictimOnly`).
- **Interactions (document in code comments, no new behavior):** #1224's hostility editor edits only the `forces` table and does not show or undo grudges (known gap; out of scope -- file a follow-up ticket only if the owner asks); grudge pairs naming dead or removed tokens are inert and left in the flag; grudges involving `all`-mode forces add nothing.
- **Errors:** missing/malformed `grudges` -> `[]`; unknown `retaliation` -> `force`; `recordAttack` failures logged and swallowed (never block damage/turn); a malformed pair is skipped by the matcher; grudges are never written for party or same-force attacks.
- **Out of scope:** a GM control to view/undo grudges, #1443/#1444, retaliation involving the party, #1226 budgets.
- **Architecture impact:** none expected (changes inside `force-hostility.mjs`, `encounter-forces-dialog.mjs`, `encounter-generator.mjs`) -- confirm with the `update-architecture-docs` import-graph check in Task 3.
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** land after #1222 and #1226 and before #1223 (shared force-model files; see #1222's plan). Independent of #1224's code except both touch `force-hostility.mjs` -- whichever lands second rebases.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.46 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- The owner's scenario: two Party-only forces (ogre, goblins x3), goblin force on `victimOnly`; the ogre hits goblin 1 -> only goblin 1 is hostile to the ogre; goblins 2 and 3 are not; hitting goblin 2 later adds a second pair (Task 1 + 2 tests).
- `attackerOnly`: every goblin becomes hostile to **that ogre** but not to the ogre's force-mates (Task 1 test).
- A repeated attack, or the same pair arriving in reverse order, writes nothing new; `force` mode output is identical to today (deep-equal regression on the `forces` flag) (Task 2 test).
- Party attackers/victims, same-force attacks, a missing `retaliation` and a missing token id write nothing and never throw (Task 2 test).
- A malformed `grudges` flag (object, strings, 3-element arrays) reads as empty and `areHostile` still works (Task 1 test).

---

### Task 1: Matching and the hostility relation

**Files:**
- Modify: `scripts/force-hostility.mjs` (`RETALIATIONS`, `normalizeRetaliation`, `retaliationFor`, `readGrudges`, `grudgeMatches`, `addGrudge`, `areHostile`)
- Test: `tests/force-hostility.test.mjs` (extend)

**Interfaces:**
- `RETALIATIONS`, `normalizeRetaliation(v) -> "force"|"attackerOnly"|"victimOnly"`, `retaliationFor(forces, forceId) -> string`, `readGrudges(combat) -> string[][]`, `grudgeMatches(grudges, a, b) -> boolean` (a, b are combatants), `addGrudge(grudges, sideA, sideB) -> string[][]` (de-duplicated, order-insensitive).

- [x] **Step 1: Write failing tests**: both pair kinds and both argument orders; the ogre/goblin case (goblin 1 hostile to ogre; goblins 2 and 3 not); `attackerOnly` (every goblin hostile to that ogre, not to ogre-mates); party and same-force never match; malformed pairs/flags skipped; `addGrudge` de-duplicates `[a,b]`/`[b,a]`; `areHostile` unchanged without grudges (existing tests) and a grudge makes the pair hostile; `retaliationFor` missing/unknown -> `force`.
- [x] **Step 2: Run** `npx vitest run tests/force-hostility.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1225: grudge pairs in the hostility relation"
```

---

### Task 2: Recording per the victim force's setting

**Files:**
- Modify: `scripts/force-hostility.mjs` (`recordAttack`), `scripts/encounter-generator.mjs` (`buildForceTable` copies `retaliation`)
- Test: `tests/force-hostility.test.mjs` (extend), `tests/encounter-generator*.test.mjs` (extend for `buildForceTable`)

**Interfaces:**
- `recordAttack(combat, attacker, victim)` unchanged signature; `buildForceTable(forces)` entries gain `retaliation`.

- [x] **Step 1: Write failing tests (stub combat with `getFlag`/`setFlag`)**: per mode the right pair is written (`attackerOnly` -> token/force pair, `victimOnly` -> token/token pair) and the `forces` flag is **not** modified by per-creature modes; `force` mode identical to today (deep-equal flag writes); de-duplication on repeat; a second victim adds a second pair; party/same-force/unknown-force/missing-token-id write nothing; an `all`-mode attacker writes nothing and does not throw; a `setFlag` rejection is logged and swallowed; a table entry without `retaliation` reads as `force`; `buildForceTable` includes `retaliation` (default `force`).
- [x] **Step 2: Run** `npx vitest run tests/force-hostility.test.mjs tests/encounter-generator*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/force-hostility.test.mjs tests/encounter*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1225: record per-creature retaliation grudges"
```

---

### Task 3: Model, dialog, docs and version

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`defaultForce`, `normalizeForce`, `forceSectionHtml`, `readForcesFromForm`), `lang/en.json`, `docs/architecture.md` (only if an edge changed), `module.json`
- Test: `tests/encounter-forces-dialog.test.mjs` (extend)

- [ ] **Step 1: Write failing tests**: `defaultForce.retaliation === "force"`; `normalizeForce` coerces unknown values and keeps valid ones; the select renders with the three options and the current value selected and reads back through `readForcesFromForm`; **regression**: the other fields' markup unchanged and an old force object without `retaliation` normalizes to `force`.
- [ ] **Step 2: Run** `npx vitest run tests/encounter-forces-dialog.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4:** Run the `update-architecture-docs` import-graph check (refresh `docs/architecture.md` only if an edge changed); bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts lang docs module.json tests
git commit -m "#1225: per-force retaliation setting in the builder"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Two Party-only forces (an ogre and three goblins) with the goblin force on `victimOnly`: the ogre hits goblin 1; only goblin 1 fights back, goblins 2 and 3 ignore the ogre, and hitting goblin 2 adds a second pair. Repeat with `attackerOnly` (all goblins turn on that ogre) and `force` (today's behavior).

## Self-review

- Spec coverage: model and default (Task 3); `grudges` storage and malformed handling (Task 1); matching rules and the unchanged party/same-force behavior (Task 1); recording per mode with de-duplication (Task 2); dialog select and presets pass-through (Task 3); interactions documented (Global Constraints); error handling (Tasks 1-2).
- Deviations (planning-time): `attackerOnly` and `victimOnly` write grudges only and never force-wide edges (spec "mutual pairs; no force-wide hostility"); an attacker or victim lacking a token id writes nothing; the `all`-mode case writes nothing (already hostile).
- Names consistent: `RETALIATIONS`, `normalizeRetaliation`, `retaliationFor`, `readGrudges`, `grudgeMatches`, `addGrudge`, `force.retaliation`, combat flag `grudges`, pair strings `token:<id>` / `force:<id>`, keys `PF2EDC.Encounter.Retaliation*`.
