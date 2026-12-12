# The seven remaining pf2e-data readers (#1922)

Refs #1922, stays open as the tracker. Follow-up to #1909 (`docs/superpowers/specs/2026-12-10-pf2e-data-dir-version-check-design.md`, merged), whose six audit tools and eight tests already use the shared helper `tools/lib/pf2e-data-dir.mjs`.

## Finding

Seven more files read the pf2e packs and are not covered: `tools/audit-archetype-feats.mjs`, `tools/audit-character-reactions.mjs`, `tools/audit-creature-environments.mjs`, `tools/audit-toggle-marked-effects.mjs`, `tools/build-creature-art-pack.mjs`, `tests/feat-audit-report.test.mjs` and `tests/character-reaction-coverage.test.mjs`. They read `PF2E_SYSTEM_PACKS_DIR`, and four of them default to the live install (`/srv/foundry/data/Data/systems/pf2e/packs`), so the pf2e version they read is never checked. The helper resolves `PF2E_DATA_PACKS_DIR`, defaulting to `~/pf2e-data/packs/pf2e`, prints the version read, and fails on a mismatch with 8.7.2.

## Approaches

1. **Move all seven onto the helper, and let the helper also accept `PF2E_SYSTEM_PACKS_DIR` as a fallback (chosen).** Existing local setups keep working and the version check applies to whichever directory is used.
2. Keep the art-pack build on the live install and move only the audits and tests. Rejected: the build would keep reading an unchecked version.

## Design

1. **Helper.** `resolvePf2eDataDir` reads `PF2E_DATA_PACKS_DIR` first, then `PF2E_SYSTEM_PACKS_DIR`, then `~/pf2e-data/packs/pf2e`. The fallback is additive: the six tools and eight tests behave as before when only `PF2E_DATA_PACKS_DIR` is set. `PF2E_SYSTEM_PACKS_DIR` is documented as an accepted alias.
2. **The four audit tools and the art-pack build** call `pf2eDataDirOrExit` in place of their own directory check: they print the version read to stderr and exit 1 on a mismatch, and their "does not exist" messages are replaced by the helper's. The art-pack build's old default of the live install goes away, so it no longer reads an unchecked version; `PF2E_DATA_ALLOW_VERSION=<x>` lets a deliberate build against another version through.
3. **The two tests** use the helper's check: they skip only when the directory is missing and fail on a version mismatch.
4. **Messages and docs.** The "Regenerate:" lines in the audit reports and the test messages name `PF2E_DATA_PACKS_DIR`. The README's `packs:build` and local-install wording is updated to match. The committed audit reports are regenerated only if their text changes.

## Testing

The helper's precedence order (`PF2E_DATA_PACKS_DIR`, then `PF2E_SYSTEM_PACKS_DIR`, then the default) and that the six existing tools still resolve as before. Each of the seven prints the version read and a mismatched version exits 1 (tools) or fails (tests); the two tests skip on a missing directory. `tests/pf2e-data-dir-tools.test.mjs` is extended so every tool that reads the data is listed, which keeps a future tool from being missed. The ticket closes at merge, since the tests cover the work.

## Architecture impact

None.

## Deployment impact

None: tooling and tests, no change to the running module. It is not docs-only, so it bumps `module.json` at merge.
