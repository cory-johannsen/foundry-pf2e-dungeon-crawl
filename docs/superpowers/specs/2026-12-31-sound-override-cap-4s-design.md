# Raise the sound override duration cap from 3 s to 4 s (#4506)

Refs #4506, #4403, #4282, #4195. Stays open as the tracker.

## Intent

With all 212 psfx proposals accepted, the exporter refused 171 file-slot pairs as "over 3 s" (sampled files are 3.50 s). That blocks the psfx data PR (#4403 Task 7) and the other packs. Owner decision, 2026-12-31 (relayed by the ops-verifier, confirmed by the owner to the specifier the same day): raise the cap to 4 s, as one cap.

## Finding

The cap is one constant, `MAX_POOL_SOUND_SECONDS = 3`, in the leaf `scripts/sound-duration.mjs` (runtime code, not on the ticket's file list). It is read by the exporter gate (`tools/lib/sound-override-export.mjs`), `auditPools` (`tools/lib/sound-duration-audit.mjs`, default `limit`), the CI check of the bundled default pools (`tests/sound-pool-durations.test.mjs`, which pins the value to 3) and the Sound Preview window's "long" marker (`fillDurations`, line ~113).

## Design

1. `MAX_POOL_SOUND_SECONDS = 4`. "Over" stays strictly greater: exactly 4 s passes, over 4 s refuses with `over 4 s: <slot>: <file> (N s)`. The text derives from the constant, so no logic changes in the exporter, audit or preview.
2. Every hard-coded "3 s" is updated: `docs/sound-override-runbook.md` (~41, ~51), the `tools/export-sound-overrides.mjs` header comment, the `tests/sound-override-files.test.mjs` comment, the plan `docs/superpowers/plans/2026-12-30-sound-override-pack-runs.md` (lines 19, 27, 79) and the `docs/architecture.md` sentence giving the leaf's constant as 3.
3. Tests first: `sound-pool-durations` (the pin is 4; 4.000 s is not over, 4.001 s is), `sound-override-export`, `export-sound-overrides-cli`, `sound-duration-audit` (a 4.5 s file is long, exactly 4 s is not; the default limit is 4) and the preview marker test. The bundled default pools must still pass (all are at most 3 s today).
4. Older specs and plans for #4195, #4172 and the like are history and stay unchanged.

## Approaches

- **One constant to 4 (chosen, the owner's pick).** One source; the exporter, audit tool, CI pool check and preview marker agree.
- A separate 4 s override constant, 3 s kept for the bundled pools and the preview: rejected, since it adds a constant and the preview would flag sounds the exporter accepts.

## Non-goals

No change to the hit/miss rule, pool size limit or the unreadable-length refusal. Gate loosening beyond the number is out of scope.

## Architecture impact

The `docs/architecture.md` prose naming the constant's value changes (docs only). No import changes.

## Deployment impact

`scripts/sound-duration.mjs` is installed module code, so the release job assigns a version on merge. Nothing needs a container restart; the owner's Foundry picks it up on update.
