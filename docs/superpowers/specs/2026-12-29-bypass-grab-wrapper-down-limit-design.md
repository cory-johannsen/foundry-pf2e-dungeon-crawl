# A bypass grab with the applyDamage wrapper down: keep it a named limit (#4294)

Refs #4294, #4263, #4236, #3546, #3329, #963. Stays open as the tracker. Owner-approved design (2026-12-29).

## Problem

#4263's bypass-resistance grab (#3546, `applyDamageWithResistanceBypass`) composes with a reactor's resistance in one damage call only while the #963 `applyDamage` wrapper is installed (the bypass key rides the damage args). With the wrapper down, the bypass uses a held IWR window, and creating the reactor's effect re-prepares the actor's IWR arrays, wiping the view and corrupting the restore, so that case stays bypass-only with no damage reactions. The ticket asks whether a safe path is needed.

## When the wrapper can be down (read, `scripts/reaction-intercept.mjs`)

`installApplyDamageWrapper` runs once at `ready`, only on a GM client, and only when the PF2e system version is in `VERIFIED_INTERCEPT_PF2E_VERSIONS` (`8.5.0`, `8.7.2`; this world runs 8.7.2). The kill-switch world setting and `interceptionEnabled` gate only the interception step inside the wrapper; they do not remove it. Another module's libWrapper registration on top does not count as down (#3329: ours still runs inside the chain). So it is down only on an unverified system version or when the install throws (caught and logged). Module combat executors run on the active GM client, which is the client that installs it. The module targets one verified PF2e version on Foundry 14, so the case does not occur on a supported install.

## Decision

A safe path is not built. It would have to apply the reactor's effect before the window opens, risking wrong damage in the common case to cover a case that does not occur. The case stays a named limit.

## Design

1. **No new code path.** With the wrapper down, the bypass grab stays bypass-only: Crush Chitin's reduction applies and no damage reactions are offered.
2. **Say so once.** When that skip happens, the module logs one console warning per session, and the AI action record carries "damage reactions skipped: the applyDamage wrapper is not installed". Only the GM sees it.
3. **Document the limit** in the `scripts/iwr-bypass-damage.mjs` header and in `docs/architecture.md`'s prose, so a later change does not re-open it by accident.
4. **Revisit when** the verified PF2e range grows or the wrapper moves to libWrapper only.

## Tests

With the wrapper down the bypass path applies the bypass and offers no reaction; the warning fires once per session; with the wrapper up nothing changes. Fixtures use the real installer's state (`isDamageWrapperInstalled`, the key counter in `damage-wrapper-state.mjs`).

## Architecture impact

None (prose in `docs/architecture.md` only).

## Deployment impact

`scripts/` and docs change, so a world reload after the update; no restart.
