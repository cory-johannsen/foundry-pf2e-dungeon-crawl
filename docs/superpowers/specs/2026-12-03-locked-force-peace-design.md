# Encounter Builder: Locked Peace Between Forces

**Issue:** #1444 — a per-pairing "never retaliate" so a GM-set peace between two forces is permanent.

**Builds on:** #1083 (`scripts/force-hostility.mjs`: `forceIdOf`, `areHostile`, `areHostileForces`, `recordAttack`, `readForces`), #1224 (`docs/superpowers/specs/2026-12-02-force-hostility-mid-combat-design.md`; `scripts/force-hostility-dialog.mjs`), #1225 (`docs/superpowers/specs/2026-12-02-force-retaliation-granularity-design.md`; retaliation modes and grudges), #1443 (`docs/superpowers/specs/2026-12-03-allied-force-state-design.md`).

**Status:** Approved by the owner on 2026-12-04 (design reviewed in the foreground session; per-pairing lock chosen).

## Summary

A GM can lock the peace between two forces so that no attack between them, however it happens, ever makes them hostile. Today a stray attack or area spell can trigger retaliation (force-wide `hostileTo` edges or #1225 grudges) and undo a peace the GM set deliberately.

## Goals, non-goals, anti-goals

- **Goals:** a lock per pair of forces, set from the #1224 editor; attacks across a locked pair record nothing, in either direction and in every retaliation mode; the lock is reversible.
- **Non-goals:** setting a locked peace when the combat is built (editor only for now); a notification when an attack is ignored.
- **Anti-goals:** a lock that silently deletes grudges (unlocking must bring them back); a lock that changes behavior of unlocked pairs.

## Approaches

- **A. A per-force "never retaliate" mode.** Rejected by the owner: it is one-sided and cannot say "peace with this force but not that one".
- **B. A per-pairing locked peace (chosen).** A `peace` list in the `forces` table, one entry per locked pair of force ids.

## Design

1. **Storage.** The combat's `forces` table gains a `peace` list; each entry is a pair of force ids, treated as unordered. `readForces` normalizes it (drops malformed entries and duplicates).
2. **Setting it.** In the #1224 force hostility editor, a pair currently at peace shows a **Lock peace** checkbox with a short explanation ("attacks between these forces won't make them hostile"). It is off by default. It is written through the existing pure edit helper and one `setFlag`; unchecking removes the pair.
3. **`recordAttack`.** If the attacker's force and the victim's force form a locked pair, nothing is recorded, in either direction. This covers force-wide `hostileTo` edges and #1225 per-creature grudges, in all three retaliation modes.
4. **`areHostile`.** A locked pair is treated as at peace even when a grudge between the two forces already exists. Grudges stay stored, so unlocking brings them back.
5. **Edge cases.** An "all"-mode force cannot be locked (control disabled with an explanation, since an "all" force is hostile to everyone). A lock involving an allied force (#1443) is inert while it is allied. A removed or unknown force in a pair is inert.

## Testing

- `recordAttack` records nothing across a locked pair in both directions, for each #1225 mode; unlocked pairs retaliate as before.
- `areHostile` ignores a grudge on a locked pair and sees it again once unlocked.
- The edit helper round-trips lock and unlock; `readForces` normalizes malformed `peace` entries.
- The editor disables the lock for an "all" force and shows the explanation.
- Existing #1083, #1224 and #1225 tests still pass.

## Architecture impact

None.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

Control layout and wording; localization strings; the exact pair representation in storage.
