// scripts/soul-confirm.mjs
// #1188: the GM confirmation card for Drain Soul / Trap Soul against a dying
// player character -- stakes text, card HTML, the pending record kept in the
// combat's `pendingReactions` map (#931's store, told apart by `kind`), and
// the chat-card button binding. Pure: imports nothing, so dungeon-combat.mjs
// and module.mjs can both import it without a cycle. The hold/resolve flow
// lives in dungeon-combat.mjs (requestSoulConfirm / answerSoulConfirm).

const MODULE_ID = "pf2e-dungeon-crawl";

const ordinal = (n) => {
  const v = Number(n);
  const s = ["th", "st", "nd", "rd"];
  const m = v % 100;
  return `${v}${s[(m - 20) % 10] ?? s[m] ?? s[0]}`;
};

const defaultT = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const defaultEsc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/**
 * The deterministic "what is at stake" line, read from the ability's own
 * descriptor values (DC, Doomed per degree, restricted rank, Drained value) --
 * never hard-coded. Drain Soul (Will save; Doomed 1-3; a death from it needs
 * a rank-8 spell or ritual to undo) and Trap Soul (Fortitude save; failure
 * traps the soul and the body turns to dust, success Drained 2, critical
 * success unaffected) per the soul eater's and demilich's Pathfinder text.
 */
export function buildSoulStakesText({ family, target, dc, dying, doomed, doomedByDegree, restrictRank, drained, dyingIncrease, healFormula }) {
  // #2144: Soul Feeding (Will save; a failure raises dying, the feeder heals): the numbers are the descriptor's own, and a dying value of 4 is death.
  if (family === "dyingFeed") return `raises ${target}'s dying by ${dyingIncrease} on a failed Will DC ${dc} save (currently dying ${dying}) and heals ${healFormula}; a dying value of 4 means death`;
  if (family === "dyingDrain") {
    const levels = Object.values(doomedByDegree ?? {}).map(Number).filter((n) => n > 0);
    const lo = levels.length ? Math.min(...levels) : 1;
    const hi = levels.length ? Math.max(...levels) : 3;
    return (
      `raises ${target}'s Doomed by ${lo}-${hi} on a failed Will DC ${dc} save (currently dying ${dying}, Doomed ${doomed ?? 0}); ` +
      `a death from it can't be undone short of ${restrictRank != null ? `an ${ordinal(restrictRank)}-rank` : "a high-rank"} spell or ritual`
    );
  }
  return `on a failed Fortitude DC ${dc} save ${target}'s soul is trapped and the body turns to dust; on a success ${target} is Drained ${drained}`;
}

/** #2144: the soul-consuming families that go through the GM confirm card: the one list the offer (`dyingEntries`), the hold
 * (`requestSoulConfirm`) and the executor's held-for-a-card gate read. Another soul ability adopts the gate by being added here. */
export const SOUL_CONFIRM_FAMILIES = Object.freeze(["dyingDrain", "dyingTrap", "dyingFeed"]);

/** The GM-whispered card: prose plus the three answer buttons. */
export function soulConfirmCardHtml({ actorName, targetName, abilityName, stakes, esc = defaultEsc, t = defaultT }) {
  const head = t("PF2EDC.Dungeon.Combat.SoulConfirmCard", {
    name: esc(actorName), ability: esc(abilityName), target: esc(targetName), stakes: esc(stakes),
  });
  const btn = (value, key) => `<button type="button" data-pf2edc-soul="${value}">${esc(t(key, {}))}</button>`;
  return (
    head +
    `<div class="pf2edc-soul-confirm">` +
    btn("allow", "PF2EDC.Dungeon.Combat.SoulConfirmAllow") +
    btn("decline", "PF2EDC.Dungeon.Combat.SoulConfirmDecline") +
    btn("always", "PF2EDC.Dungeon.Combat.SoulConfirmAlways") +
    `</div>`
  );
}

/** The card with its buttons removed and `resultText` appended. */
export function soulConfirmResolvedContent(content, resultText, { esc = defaultEsc, t = defaultT } = {}) {
  return (
    String(content ?? "").replace(/<div class="pf2edc-soul-confirm">[\s\S]*?<\/div>/, "") +
    t("PF2EDC.Dungeon.Combat.SoulConfirmResolved", { result: esc(resultText) })
  );
}

/** The `pendingReactions[confirmId]` record. `kind` keeps #931's reaction code from mistaking it for a reaction. */
export function soulConfirmRecord({ abilitySlug, actorId, targetId, candidateId, round, turn, timeoutS, now, rationale = null, meta = null, family = null }) {
  return {
    kind: "soulAbility",
    abilitySlug,
    actorId,
    targetId,
    candidateId,
    round,
    turn,
    status: "pending",
    postedAt: Number(now),
    expiresAt: Number(now) + Number(timeoutS) * 1000,
    ...(rationale != null ? { rationale } : {}),
    ...(meta != null ? { meta } : {}),
    ...(family != null ? { family } : {}), // #2144: the descriptor family, for the declined log (Soul Feeding is not Drain Soul)
  };
}

/** The click action of a soul card, or null for any other message (GM only; once resolved, disabled). */
export function soulConfirmActionFor(message, { isGM = false } = {}) {
  const card = message?.flags?.[MODULE_ID]?.soulConfirm;
  if (!card?.combatId || !card?.confirmId) return null;
  return { combatId: card.combatId, confirmId: card.confirmId, enabled: !!isGM && !card.resolved };
}

/**
 * Binds the card's three buttons (`renderChatMessageHTML`). `answer(combatId,
 * confirmId, "allow" | "decline" | "always", { cardMessage })` is the GM-only
 * resolver; a failure re-enables the buttons.
 */
export function bindSoulConfirmCard(message, html, { isGM = false, answer, log = console } = {}) {
  const action = soulConfirmActionFor(message, { isGM });
  if (!action) return;
  const buttons = Array.from(html?.querySelectorAll?.("button[data-pf2edc-soul]") ?? []);
  for (const button of buttons) {
    button.disabled = !action.enabled;
    button.addEventListener("click", async (event) => {
      event?.preventDefault?.();
      if (button.disabled) return;
      for (const b of buttons) b.disabled = true;
      try {
        await answer(action.combatId, action.confirmId, button.dataset.pf2edcSoul, { cardMessage: message });
      } catch (err) {
        log.error?.(`${MODULE_ID} | #1188: answering the soul-ability card failed`, err);
        for (const b of buttons) b.disabled = false;
      }
    });
  }
}
