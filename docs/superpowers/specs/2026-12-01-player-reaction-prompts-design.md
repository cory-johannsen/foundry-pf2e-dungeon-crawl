# Prompting Players for Reactions Triggered by AI Actions

**Issue:** #1386 — during combat, when an AI-controlled actor's action fires a reaction trigger for an actor controlled by a logged-in player (Reactive Strike, Shield Block, ...), prompt that player to use or decline the reaction.

**Builds on:** `scripts/dungeon-combat.mjs` (`resolveReactions` ~L2800, `collectDefensiveReactionOptions` ~L2945, `getReactionUsed`, the reaction confirm card ~L3830, `isAgentEligible`, `partyActorIds`), `scripts/npc-reactions.mjs` (`REACTION_DEFS`, `REACTION_TRIGGERS`, `decideReaction`, `reactionItemsFor`, `defensiveReactionMode`, `isGmLessRunState`, `REACTION_DECISION_TIMEOUT_MS`), `scripts/reaction-intercept.mjs` (the #963 interception layer), `scripts/dungeon-remote.mjs` (the player-to-GM relay), and the specs `2026-10-08-ai-npc-reactions-design.md` (#931), `2026-10-09-ai-reaction-interception-design.md` (#963), `2026-10-09-ai-character-feat-reactions-design.md` (#962).

**Status:** Draft for owner approval. The design was agreed in a foreground session with the owner on 2026-12-01. Items marked *(my call)* are the specifier's choices and were not discussed.

## Summary

The module can react on behalf of AI-controlled actors, and it asks the GM to confirm when a *player's* attack triggers an AI actor's reaction. The reverse does not exist: when an AI actor moves, attacks, or damages in a way that fires a reaction trigger for a **player-controlled** actor, nothing prompts that player. This spec adds a player prompt: the owning player gets a chat card with **Use** and **Decline**, the AI's action waits for the answer (or a timeout), and the existing dispatcher then runs the reaction exactly as it does for AI reactors.

## Goals

- When an AI-controlled actor's action fires a trigger for a player-controlled party actor, the owning player is prompted to use or decline the reaction.
- Every reaction the player's actor actually has an item for is eligible, not a fixed subset.
- The AI's action waits for the answer, bounded by a GM-configurable timeout; a timeout is a Decline.
- AI-controlled actors' own reactions are unaffected.

## Non-goals

- Triggers fired by a player's own action against another player's actor (player-on-player).
- Changing the AI-side reaction decision (5-second `REACTION_DECISION_TIMEOUT_MS`) or the GM confirm card for player-driven attackers.
- New reactions: the set is whatever the registry and the actor's items already provide.
- Prompting actors that have no connected owning player.

## Anti-goals

- A reaction used without the player's say-so (no auto-use for a player-controlled actor, even when the owner is away).
- The AI's turn stalling forever on an unanswered card.
- One reaction answered twice, or answered by someone who does not own the actor.
- The reaction-used-per-round economy being bypassed.

## Resolved decisions (owner)

1. **Scope:** every reaction the player's actor has an item for, reusing the existing trigger detection and executors.
2. **Wait behavior:** the AI action pauses at the trigger until the owning player answers or the timeout expires; timeout is **30 seconds**, set by a GM world setting; a timeout counts as **Decline**.
3. **Offline owner / AI-controlled actor:** no prompt; the reaction is not used automatically for a player-controlled actor with no player present.
4. **Answering:** only the owning player, with the GM as a fallback.

## Approaches

1. **Add a `player` decision source to the existing dispatcher (chosen).** `resolveReactions` already groups options per reactor, orders them, re-checks the reaction-used economy, and awaits `decideReaction`. A new source that awaits a player's card slots in without touching ordering, economy, or disruption.
2. **A separate player-reaction pipeline beside `resolveReactions`.** Rejected: duplicates ordering, the reaction-used economy, and move-disruption logic; two code paths would drift.
3. **Reuse the GM confirm card and let the GM relay.** Rejected: the owner wants the player to decide, and the GM may be absent in a GM-less run.

## Design

### Who is a prompted reactor

- New pure, exported helper `playerReactionOwners(actor, { users, aiControlledIds, isGmLess, partyIds })` returns the active (connected), non-GM users with OWNER permission on `actor`, or `[]` when the actor is not eligible.
- An actor is eligible only if it is a party actor (`partyIds`), is not AI-controlled (not in `aiControlledActorIds`, and not `isAgentEligible`), and the trigger's source is an AI-controlled actor's action *(player-on-player is out of scope)*. `isGmLess` does not disable prompting: a connected owner can still answer *(my call)*.
- A reactor with `[]` owners is not prompted and never auto-reacts.

### Widening the collectors

- The trigger collectors that feed `resolveReactions` (`collectDefensiveReactionOptions` for attack/damage, and the move, ally-attacked, enemy-damages-ally, and reduced-to-zero collectors) currently build options for AI-controlled reactors. They are widened to also include prompted player reactors, built from `reactionItemsFor(actor)` so only reactions the actor has an item for appear. The builder lists exactly which collectors change and keeps each collector's existing trigger predicates unchanged.
- Option objects for these reactors carry `prompted: { owners }` so the dispatcher can pick the decision source.

### The `player` decision source

- `decideReaction` (`npc-reactions.mjs`) gains an optional `requestPlayerDecision` argument. When present (prompted reactor), it is used instead of the single-option policy shortcut and the agent-service request: the player chooses among the eligible options plus Decline.
- It posts one chat card whispered to the owning players and the GM (fallback), built from the existing reaction confirm card: the reaction label, the triggering creature, a one-line effect description, **Use** and **Decline** buttons, and a note of the timeout. The card carries `flags[MODULE_ID].reactionPrompt = { combatId, promptId, reactorId }`.
- It awaits the player's answer or the timeout, whichever first. Result: `{ choice, source: "player" | "declined" | "timeout" }`. A timeout or Decline returns `choice: null`, and the card is edited to show the outcome. The reaction-used flag is untouched on a decline, as for the AI.
- The AI action awaits `resolveReactions`, so awaiting the card pauses it exactly as the existing move, attack, and damage paths already pause.

### Answering

- A click handler on the card (registered with the existing chat-card click handling) checks that the clicking user owns the reactor actor or is the GM, then answers the pending prompt. Answers are idempotent: the first valid answer resolves the pending decision; later clicks and a late answer after timeout do nothing and the card shows its final state.
- The dispatcher runs on the active GM client, so a player's click reaches it through the existing relay (`dungeon-remote.mjs`) or the message flag, following the pattern the #931 confirm card and #963 commit use *(my call; the builder confirms the exact channel)*.

### Synchronous hooks *(my call)*

- `preCreateChatMessage` and `preCreateItem` cannot await a human. Reactions that depend on them (AC-bonus reactions on an incoming attack roll, condition negation) are **not** offered through the player prompt at those hooks; for them the existing retroactive path or card applies. The `applyDamage` wrapper is async, so damage-step reactions (Shield Block) can wait. The builder confirms the split per reaction and records it in the plan.

### Setting

- New GM world setting `playerReactionTimeoutSeconds`, number, default 30, minimum 5, registered with the module's other settings and localized. The AI timeout constant is unchanged.

### Unchanged

- Reaction-used economy, initiative ordering, move-disruption rules, public announcements and effects, AI-controlled reactors' reactions, and the GM confirm card for player-driven attackers.

## Edge cases

- The owner disconnects while a card is pending: the timeout declines it.
- Two players own the same actor: either may answer; the first answer wins.
- The reactor is defeated or the combat ends while a card is pending: the pending decision resolves as a decline and the card is closed.
- A reactor with several eligible reactions for one trigger: one card lists them as separate Use buttons plus Decline (one reaction per round still holds).
- A GM-less run: prompting works for a connected owner; with no connected owner, no prompt.

## Testing

Unit tests (pure-function style, alongside existing reaction tests):

- `playerReactionOwners`: connected owner; offline owner; GM-only owner; AI-controlled actor; non-party actor; GM-less run with a connected owner.
- `decideReaction` with a `requestPlayerDecision`: Use returns the chosen option with source `player`; Decline returns `choice: null`; a timeout returns `choice: null`; a second answer is ignored.
- Collectors include a prompted player reactor only for an AI-origin trigger and only for reactions the actor has an item for.
- The click handler accepts the owner and the GM and rejects anyone else.
- Defeat or combat end resolves a pending prompt as a decline.

Live check (verification ticket after merge), with a connected player: an AI actor moves out of the player's reach and the player is offered Reactive Strike; an AI actor attacks and the player is offered Shield Block before damage is applied; a timeout declines and the AI proceeds; an offline owner is not prompted; an AI-controlled party actor still reacts on its own.

## Architecture impact

None expected: the change extends existing modules (`dungeon-combat.mjs`, `npc-reactions.mjs`, `module.mjs` settings and click handling). If the builder adds a new `scripts/` module or rewires imports, it updates `docs/architecture.md` in the same PR via `update-architecture-docs`.

## Deployment impact

None. Client-side module code, a world setting, and lang strings only; no container or host needs a rebuild or restart. A world reload picks up the new module version. `module.json` needs a version bump on merge (per CLAUDE.md).
