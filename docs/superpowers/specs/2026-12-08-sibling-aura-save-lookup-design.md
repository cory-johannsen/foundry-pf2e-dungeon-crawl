# Sibling-Aura Save and DC Lookup (#1788)

**Issue:** #1788 — read the save and DC from the creature's sibling aura item when an ability has no inline check. Split out of #1773, which depends on it. Related: #1097 (the aura-linked table).

**Builds on:** `docs/superpowers/specs/2026-10-09-aura-linked-save-abilities-design.md` (#1097), `docs/superpowers/specs/2026-12-08-focus-gaze-table-extension-design.md` (#1773), `parseSaveAbility` and `findReviewedEntry` in `scripts/npc-ability-parse.mjs`, `scripts/npc-aura-linked-abilities.mjs`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: read the save type and DC only, not the sibling's outcome text.

## Summary

`parseSaveAbility` returns null for an ability with no inline `@Check[save|dc:N]`, before the reviewed tables are consulted. Many Focus Gaze texts say only "attempt a Will save against <aura name>"; the save and DC live in the creature's own passive aura item and vary per creature. This lets a reviewed aura-linked entry opt in to reading that save and DC from the sibling.

## Intent and why

Without it, #1773's 9 audit rows cannot be reached, and a text-keyed table entry cannot carry a DC that differs between creatures sharing a text (the Wild Hunt hound, horse and archer).

## Goals, non-goals, anti-goals

- **Goals:** an opt-in per reviewed entry; the sibling's save type and DC feed the descriptor; a safe failure when the sibling cannot be resolved.
- **Non-goals:** reading the sibling's outcome text (the normal outcomes stay hand-transcribed in each entry); adding any #1773 entries; changes to the existing four entries, the matcher or the save executor.
- **Anti-goals:** widening which abilities are offered; a guessed DC; an unresolved sibling producing an offered ability.

## Findings

Checked against the pf2e compendium: the text names the sibling ("against feel the blades", "against wild gaze", "against confusing gaze"), and a same-named passive item with an inline check exists on the creature for 9 of the 10 creatures checked (Augur's Feel the Blades is Will DC 17, Wild Hunt Hound's Wild Gaze is Will DC 31, Bythos's Confusing Gaze is Will DC 34). The exception is a text typo: Anguished Flame says "solar fare". A real item is an embedded document, so `item.actor` exists at runtime and the roughly ten callers of `parseSaveAbility` need no signature change; the audit tool parses raw compendium JSON and needs an explicit way to pass a creature's items.

## Approaches

1. **Save type and DC only (chosen).** Keeps the reviewed-table choice; no passive-aura outcome parsing.
2. Also parse the sibling's outcome text. Would remove hand transcription of normal outcomes but is the grammar route the owner ruled out. Rejected.

## Design

1. **Opt-in.** A reviewed entry in `AURA_LINKED_ABILITIES` may carry `siblingSave: true` and optionally `siblingName`, which overrides the name read from the text (fixing typos like "solar fare"). The existing four entries are unchanged.
2. **When it runs.** In `parseSaveAbility`, when an ability has no inline `@Check`, the parse tries only the opted-in entries: the entry must already match the item by name and `verifiedText`; the sibling name is `siblingName` or the phrase after "against" in the text; the sibling is a same-named item on the same actor; its first inline `@Check` supplies the save type and DC; the save type must equal the entry's `save`; a basic save is refused. Nothing outside a reviewed entry reaches the lookup.
3. **Siblings.** `parseSaveAbility(item, { siblings } = {})` takes an optional list; the default is `item.actor?.items` or `item.parent?.items`. The audit tool passes each creature's items explicitly.
4. **Result.** The descriptor is built as for an inline check with `dc` from the sibling; the normal and greater outcomes come from the entry. The sibling's outcome text is never read.
5. **Failure.** A missing sibling, no check, a save-type mismatch or a basic save returns null, so the ability is not offered, as today; the audit records the reason.

## Error handling and edge cases

- Several siblings with the same name: the first with an inline check is used.
- A sibling whose check has no DC is a failure, never a guess.
- A shared text with different sibling DCs resolves per creature, not per text.

## Testing

A synthetic opted-in entry resolves its DC from the sibling; a shared text with different sibling DCs gives different DCs; an explicit `siblingName` beats the parsed name; each failure case returns null; the existing four entries behave as before; the audit tool passes siblings and the counts hold.

## Architecture impact

None, unless the builder adds a file.

## Deployment impact

None.

## Left to the builder

Whether the lookup lives in `npc-ability-parse.mjs` or a small pure helper beside it; the exact audit reason strings.
