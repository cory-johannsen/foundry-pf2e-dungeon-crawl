/**
 * #1096: curses on creatures -- the record every curse effect carries
 * (`flags.pf2e-dungeon-crawl.curse`), suppression for a round, removal by a
 * PF2e counteract result or the GM, and the unmodeled traits of Curse of
 * Darkness (a granted Light Blindness item and a grayscale token). The pure
 * helpers here take plain objects; the Foundry I/O is small and every
 * failure is returned or logged, never thrown into combat.
 *
 * Imports only the pure counteract.mjs and npc-reactions.mjs, so save-outcome-effects.mjs, save-outcome-
 * hooks.mjs and dungeon-combat.mjs can all depend on it.
 */

import { counteractRank, counteractOutcome, rollCounteract } from "./counteract.mjs";
import { degreeOfSuccess } from "./npc-reactions.mjs";
import { deleteOnEachSegmentOf } from "./troop-segments.mjs"; // #3479

export const MODULE_ID = "pf2e-dungeon-crawl";

/** The curse record stored on a curse effect. `counteractLevel` is the
 * originating actor's level unless the ability text states a rank. */
export function buildCurseRecord({ sourceAbility, actor, dc, rankHint = null, suppressible = false, removableOnlyBy = null }) {
  return {
    sourceAbility,
    counteractLevel: rankHint ?? actor?.level ?? 0,
    counteractDC: dc ?? null,
    suppressible: suppressible === true,
    suppressedUntil: null,
    removableOnlyBy,
    grantedItemIds: [],
  };
}

/** The curse record of an effect, or `null`. */
export const curseOf = (effect) => effect?.flags?.[MODULE_ID]?.curse ?? null;

/** Every curse effect on `actor`. */
export function findCurses(actor) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => curseOf(e));
}

/** A curse with an unlimited duration: it outlives the encounter, so the
 * combat-end agent-effect cleanup leaves it alone. */
export const isUnlimitedCurse = (effect) => Boolean(curseOf(effect)) && effect?.system?.duration?.unit === "unlimited";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const clone = (v) => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

// ---------------------------------------------------------------------------
// Suppression (#1096)
//
// Discovery (PF2e 8.5, pf2e.mjs): an effect item has no per-item "disabled"
// switch -- a rule element's `ignored` is a runtime flag recomputed from its
// predicate on every prepare, so it cannot be written. The least invasive
// disable that needs no system feature is therefore the rules swap: the
// effect's `system.rules` are stashed in `flags...curse.stashedRules` and
// emptied in ONE update (so a failed update leaves the curse untouched), and
// put back by restoreCurse. The effect item itself stays (its duration keeps
// running), exactly as a suppressed curse should.
// ---------------------------------------------------------------------------

/** The damage type a damage-type curse forces, read from its rule element. */
export function cursedDamageType(effect) {
  const rules = curseOf(effect)?.stashedRules ?? effect?.system?.rules ?? [];
  const rule = rules.find((r) => r?.key === "DamageAlteration" && r.property === "damage-type");
  return rule?.value ?? null;
}

const averageOf = (formula) => {
  const text = String(formula ?? "");
  let total = 0;
  for (const m of text.matchAll(/(\d+)d(\d+)/g)) total += (Number(m[1]) * (Number(m[2]) + 1)) / 2;
  for (const m of text.replace(/\d+d\d+/g, "").matchAll(/([+-]\s*\d+)/g)) total += Number(m[1].replace(/\s+/g, ""));
  return total;
};

/** The damage type of `actor`'s strongest Strike (average damage), or `null`
 * when it cannot be read. A planning-time heuristic for shouldSuppressCurse. */
export function bestDamageTypeOf(actor) {
  let best = null;
  let bestAvg = -1;
  for (const item of [...(actor?.itemTypes?.melee ?? []), ...(actor?.itemTypes?.weapon ?? [])]) {
    for (const roll of Object.values(item?.system?.damageRolls ?? {})) {
      const a = averageOf(roll?.damage);
      if (roll?.damageType && a > bestAvg) {
        best = roll.damageType;
        bestAvg = a;
      }
    }
  }
  return best;
}

function weaknessTo(actor, type) {
  const list = actor?.system?.attributes?.weaknesses ?? actor?.attributes?.weaknesses ?? [];
  return Array.from(list).some((w) => w?.type === type && (w?.value ?? 1) > 0);
}

/**
 * Whether suppressing the curse is worth an action (pure): the creature is
 * weak to the cursed damage type, or the curse would override the damage type
 * of its best Strike. A neutral curse is left on.
 */
export function shouldSuppressCurse({ actor, curse, effect = null, bestDamageType = undefined }) {
  if (!curse?.suppressible || curse.suppressedUntil) return false;
  const cursedType = effect ? cursedDamageType(effect) : null;
  if (!cursedType) return false;
  if (weaknessTo(actor, cursedType)) return true;
  const best = bestDamageType === undefined ? bestDamageTypeOf(actor) : bestDamageType;
  return Boolean(best) && best !== cursedType;
}

/**
 * Suppresses `effect`'s curse until the start of the cursed creature's next
 * turn. One update: stash and empty the rules, mark the curse suppressed.
 * Never throws; `{ ok: false, reason }` leaves the curse active.
 */
export async function suppressCurse(effect, { combat = null, combatant = null } = {}) {
  const curse = curseOf(effect);
  if (!curse) return { ok: false, reason: "not a curse" };
  if (!curse.suppressible) return { ok: false, reason: "this curse cannot be suppressed" };
  if (curse.suppressedUntil) return { ok: false, reason: "already suppressed" };
  try {
    await effect.update({
      "system.rules": [],
      [`flags.${MODULE_ID}.curse.stashedRules`]: clone(effect.system?.rules ?? []),
      [`flags.${MODULE_ID}.curse.suppressedUntil`]: {
        kind: "nextTurnStart",
        combatId: combat?.id ?? null,
        combatantId: combatant?.id ?? null,
        round: combat?.round ?? null,
      },
    });
    return { ok: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: suppressing ${effect?.name} failed:`, err?.message);
    return { ok: false, reason: err?.message ?? "the effect could not be updated" };
  }
}

/** Puts a suppressed curse's rules back. `false` (a no-op) when it is not
 * suppressed or the update fails. */
export async function restoreCurse(effect) {
  const curse = curseOf(effect);
  if (!curse?.suppressedUntil) return false;
  try {
    await effect.update({
      "system.rules": curse.stashedRules ?? [],
      [`flags.${MODULE_ID}.curse.stashedRules`]: null,
      [`flags.${MODULE_ID}.curse.suppressedUntil`]: null,
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: restoring ${effect?.name} failed:`, err?.message);
    return false;
  }
}

/** Restores every suppressed curse on `actor` (the turn-start / combat-end
 * hook); returns the effects restored. */
export async function restoreCursesOf(actor) {
  const restored = [];
  for (const effect of findCurses(actor)) if (await restoreCurse(effect)) restored.push(effect);
  return restored;
}

/**
 * The human "Suppress curse (1 action)" action: the owner or GM clicked the
 * curse card's button. deps: { announce(html), appendWastedActions?(combatant,
 * {n, label}) -> {written}, trackerActive?() }. Logs a 1-cost "Suppress curse"
 * entry in the action tracker when the #1094 adapter is wired and the tracker
 * is active; otherwise the action is only announced.
 */
export async function humanSuppressCurse(effect, { combat = null, combatant = null } = {}, deps = {}) {
  const result = await suppressCurse(effect, { combat, combatant });
  const name = esc(combatant?.name ?? effect?.parent?.name ?? "The creature");
  if (!result.ok) return { ...result, text: `${name} could not suppress the curse: ${esc(result.reason)} (no action spent).` };
  let logged = false;
  try {
    if (combatant && deps.trackerActive?.() && deps.appendWastedActions) {
      logged = (await deps.appendWastedActions(combatant, { n: 1, label: "Suppress curse" }))?.written === true;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: logging the suppress action failed:`, err?.message);
  }
  const text = `${name} suppresses the curse from ${esc(curseOf(effect)?.sourceAbility ?? effect.name)} until the start of its next turn${logged ? "" : " (spend 1 action)"}.`;
  await deps.announce?.(`<p>${text}</p>`);
  return { ok: true, logged, text };
}

// ---------------------------------------------------------------------------
// Token appearance (#1096, Curse of Darkness's grayscale)
//
// Discovery: the least invasive mechanism is a flag on the TOKEN DOCUMENT
// (`flags.pf2e-dungeon-crawl.tokenFilter`) that a `refreshToken` hook turns
// into a desaturating ColorMatrixFilter on the token's mesh; the flag makes it
// survive reloads and every token refresh, and clearing the flag removes the
// filter. PixiJS 8 exposes `PIXI.ColorMatrixFilter`, older builds
// `PIXI.filters.ColorMatrixFilter`; if neither exists the mesh is tinted gray.
// Not verifiable without a live canvas (see the PR notes).
// ---------------------------------------------------------------------------

const FILTER_FLAG = "tokenFilter";
const FILTER_MARK = "__pf2edcCurseFilter";

/** Sets the filter flag on one token document. Never throws. */
export async function applyTokenFilter(tokenDoc, filter = "grayscale") {
  try {
    await tokenDoc.setFlag(MODULE_ID, FILTER_FLAG, filter);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: applying the ${filter} token filter failed:`, err?.message);
    return false;
  }
}

/** Clears the filter flag on one token document. Never throws. */
export async function clearTokenFilter(tokenDoc) {
  try {
    if (tokenDoc?.getFlag?.(MODULE_ID, FILTER_FLAG) == null) return true;
    await tokenDoc.unsetFlag(MODULE_ID, FILTER_FLAG);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: clearing the token filter failed:`, err?.message);
    return false;
  }
}

/** `refreshToken` hook body: makes the token's mesh match its filter flag.
 * Idempotent and never throws (a render failure must not break the canvas). */
export function refreshTokenFilter(token, pixi = globalThis.PIXI) {
  try {
    const mesh = token?.mesh;
    if (!mesh) return;
    const want = token.document?.getFlag?.(MODULE_ID, FILTER_FLAG) === "grayscale";
    const filters = Array.isArray(mesh.filters) ? mesh.filters : mesh.filters ? [mesh.filters] : [];
    const ours = filters.find((f) => f?.[FILTER_MARK]);
    if (want && !ours) {
      const Matrix = pixi?.ColorMatrixFilter ?? pixi?.filters?.ColorMatrixFilter;
      if (Matrix) {
        const filter = new Matrix();
        filter.desaturate();
        filter[FILTER_MARK] = true;
        mesh.filters = [...filters, filter];
      } else {
        mesh.tint = 0x9a9a9a;
      }
    } else if (!want && ours) {
      const rest = filters.filter((f) => f !== ours);
      mesh.filters = rest.length ? rest : null;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: refreshing the token filter failed:`, err?.message);
  }
}

/** Sets the filter on every token of `actor`; returns whether all succeeded. */
export async function applyCurseTokenFilter(actor, filter = "grayscale", tokenDoc = null) {
  const docs = tokenDoc?.setFlag ? [tokenDoc] : (actor?.getActiveTokens?.(false, true) ?? []);
  let ok = true;
  for (const doc of docs) ok = (await applyTokenFilter(doc, filter)) && ok;
  return ok;
}

// ---------------------------------------------------------------------------
// Removal (#1096)
// ---------------------------------------------------------------------------

/** True for a PF2e check message that is a counteract check (the system's
 * Statistic `counteract` puts `counteract-check` in the roll's domains). */
export function isCounteractMessage(message) {
  const ctx = message?.flags?.pf2e?.context;
  if (!ctx) return false;
  return (ctx.domains ?? []).includes("counteract-check") || (ctx.options ?? []).includes("check:statistic:counteract");
}

const plainText = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The counteract rank the system's own result notes state. pf2e posts one
 * note per outcome ("Counteract the target if its counteract rank is N or
 * less" for success = rank + 1 and critical success = rank + 3, "...is less
 * than N" for failure = rank), so the counteractor's rank is read back from
 * any of them. `null` when none is readable (another language, a changed
 * wording). */
function rankFromNotes(notes) {
  for (const note of notes ?? []) {
    const outcomes = [note?.outcome].flat().filter(Boolean);
    const text = plainText(note?.text);
    const orLess = /rank is (\d+) or less/i.exec(text)?.[1];
    const lessThan = /rank is less than (\d+)/i.exec(text)?.[1];
    if (orLess != null && outcomes.includes("success")) return Number(orLess) - 1;
    if (orLess != null && outcomes.includes("criticalSuccess")) return Number(orLess) - 3;
    if (lessThan != null && outcomes.includes("failure")) return Number(lessThan);
  }
  return null;
}

/**
 * Reads a counteract check message into `{ targetActorUuid, total, natural,
 * counteractorRank, originSlug }`, or `null` when it is not one or cannot be
 * read (no total, or no rank). Pure and never throws. `targetActorUuid` is
 * `null` when the roll recorded no target (a spell's own Counteract button
 * passes none); the caller then falls back to the roller's targeted tokens.
 */
export function classifyCounteractMessage(message) {
  try {
    if (!isCounteractMessage(message)) return null;
    const ctx = message.flags.pf2e.context;
    const roll = message.rolls?.[0] ?? message.roll ?? null;
    const total = Number(roll?.total);
    if (!Number.isFinite(total)) return null;
    const counteractorRank = rankFromNotes(ctx.notes);
    if (counteractorRank == null) return null;
    const natural = roll?.dice?.[0]?.total ?? roll?.terms?.[0]?.total ?? null;
    const options = [...(ctx.options ?? []), ...(message.flags.pf2e.origin?.rollOptions ?? [])];
    const slugMatch = options.map((o) => /^(?:origin:)?item:slug:(.+)$/.exec(String(o))).find(Boolean);
    return {
      targetActorUuid: ctx.target?.actor ?? null,
      total,
      natural: Number.isInteger(natural) ? natural : null,
      counteractorRank,
      originSlug: slugMatch?.[1] ?? null,
    };
  } catch {
    return null;
  }
}

/** The PF2e counteract rule against one curse: the check (`result.total`,
 * natural die) against the curse's counteract DC gives a degree, and the
 * counteractor's rank against the curse's (`counteractLevel`, halved and
 * rounded up) decides it (counteractOutcome). `false` without a DC. */
export function counteractBeatsCurse({ result, curse }) {
  if (!curse || curse.counteractDC == null || result?.counteractorRank == null) return false;
  const degree = degreeOfSuccess(result.total, curse.counteractDC, result.natural ?? null);
  const targetRank = counteractRank({ level: curse.counteractLevel ?? 0 });
  return counteractOutcome({ degree, counteractorRank: result.counteractorRank, targetRank }) === "counteracted";
}

/**
 * Ends a curse: deletes the effect and every item it granted, clears the
 * token filter it set and announces. deps: { announce(html), whisper(html) }.
 * Returns whether the effect itself was removed. Never throws.
 */
export async function removeCurse(effect, { reason = "counteracted" } = {}, deps = {}) {
  const curse = curseOf(effect);
  const actor = effect?.parent ?? effect?.actor ?? null;
  if (!curse || !actor) return false;
  const name = esc(actor.name ?? "The creature");
  const label = esc(curse.sourceAbility ?? effect.name);
  try {
    const grantedIds = (curse.grantedItemIds ?? []).filter((id) => !actor.items?.get || actor.items.get(id));
    await deleteOnEachSegmentOf(actor, [effect.id, ...grantedIds]); // #3479: the copies on a troop's other segments go too
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: removing ${effect?.name} failed:`, err?.message);
    await deps.whisper?.(`<p>Could not remove the curse from ${label} on <strong>${name}</strong>: remove it by hand.</p>`);
    return false;
  }
  if (curse.tokenFilter) {
    const docs = actor.getActiveTokens?.(false, true) ?? [];
    for (const doc of docs) await clearTokenFilter(doc);
  }
  await deps.announce?.(`<p>The curse from ${label} on <strong>${name}</strong> is lifted (${esc(reason)}).</p>`);
  return true;
}

/**
 * The `createChatMessage` listener (GM client only): a counteract check aimed
 * at a creature with a curse removes the curse when it beats it.
 * deps: { isActiveGm(), targetActors(message, result) -> actor[], announce,
 * whisper }. One counteract attempt removes at most one curse -- the
 * highest-level one it beats. A `removableOnlyBy: "wish"` curse ignores an
 * ordinary counteract (the GM is told) and yields only to a message whose
 * origin item is the Wish ritual. Never throws.
 */
export async function handleCounteractMessage(message, deps) {
  try {
    if (!deps.isActiveGm?.()) return { handled: false };
    if (!isCounteractMessage(message)) return { handled: false };
    const result = classifyCounteractMessage(message);
    if (!result) {
      console.error(`${MODULE_ID} | #1096: an unreadable counteract message was ignored (use the GM "Counteract curse" action).`);
      return { handled: false, unreadable: true };
    }
    const actors = (await deps.targetActors(message, result)) ?? [];
    for (const actor of actors) {
      const curses = findCurses(actor);
      if (!curses.length) continue;
      const beaten = [];
      for (const effect of curses) {
        const curse = curseOf(effect);
        if (!counteractBeatsCurse({ result, curse })) continue;
        if (curse.removableOnlyBy === "wish" && result.originSlug !== "wish") {
          await deps.whisper?.(
            `<p>The counteract check against <strong>${esc(actor.name)}</strong>'s curse from ${esc(curse.sourceAbility)} was ignored: it can't be removed short of a Wish ritual or similar powerful magic.</p>`,
          );
          continue;
        }
        beaten.push(effect);
      }
      if (!beaten.length) continue;
      beaten.sort((a, b) => (curseOf(b).counteractLevel ?? 0) - (curseOf(a).counteractLevel ?? 0));
      if (await removeCurse(beaten[0], { reason: "counteracted" }, deps)) return { handled: true, removed: true };
    }
    return { handled: true, removed: false };
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: handling a counteract message failed:`, err?.message);
    return { handled: false };
  }
}

/** The GM's "Counteract curse" action: rolls the counteract check with the
 * chosen modifier and rank against the curse's DC and level (#1021's
 * rollCounteract) and removes the curse on a counteract. A Wish-only curse is
 * left alone (use gmRemoveWish). deps: { announce, whisper, rng? }. */
export async function gmCounteractCurse(effect, { modifier, rank }, deps = {}) {
  const curse = curseOf(effect);
  if (!curse || curse.counteractDC == null) return { rolled: false };
  const roll = rollCounteract({
    modifier,
    dc: curse.counteractDC,
    counteractorRank: rank,
    targetRank: counteractRank({ level: curse.counteractLevel ?? 0 }),
    rng: deps.rng,
  });
  const actor = effect.parent ?? effect.actor;
  const summary = `Counteract check ${roll.total} vs DC ${curse.counteractDC} (${roll.degree}) against the curse from ${esc(curse.sourceAbility)} on ${esc(actor?.name ?? "the creature")}`;
  if (!roll.counteracted) {
    await deps.announce?.(`<p>${summary}: the curse holds.</p>`);
    return { rolled: true, removed: false, ...roll };
  }
  if (curse.removableOnlyBy === "wish") {
    await deps.whisper?.(`<p>${summary}: counteracted, but this curse can't be removed short of a Wish ritual or similar powerful magic (use Remove (Wish)).</p>`);
    return { rolled: true, removed: false, ...roll };
  }
  const removed = await removeCurse(effect, { reason: "counteracted" }, deps);
  return { rolled: true, removed, ...roll };
}

/** The GM's "Remove (Wish)": removes any curse unconditionally. */
export async function gmRemoveWish(effect, deps = {}) {
  return removeCurse(effect, { reason: "Wish or similar magic" }, deps);
}

// ---------------------------------------------------------------------------
// Curse card (#1096)
//
// Discovery (v14): an effect item has no native action button, so the module's
// actions live on a chat card posted when a curse lands (`flags...curseCard`),
// whispered to the GM and the cursed creature's player owners and bound by
// bindCurseCard on every client: "Suppress curse (1 action)" (the owner or
// GM, suppressible curses), "Counteract curse" and "Remove (Wish)" (GM only).
// ---------------------------------------------------------------------------

export function curseCardHtml(effect, targetName, { suppressButton = false } = {}) {
  const curse = curseOf(effect);
  const uuid = esc(effect.uuid);
  return (
    `<p><strong>${esc(targetName)}</strong> is cursed (${esc(curse?.sourceAbility ?? effect.name)}).` +
    `${curse?.removableOnlyBy === "wish" ? " The curse can't be removed short of a Wish ritual or similar powerful magic." : ""}</p>` +
    (suppressButton ? `<button type="button" data-curse-suppress="${uuid}">Suppress curse (1 action)</button>` : "") +
    `<button type="button" data-curse-counteract="${uuid}" data-gm-only>Counteract curse</button>` +
    `<button type="button" data-curse-wish="${uuid}" data-gm-only>Remove (Wish)</button>`
  );
}

/** Posts the curse card. Never throws. deps: { createMessage(data),
 * playerOwnersOf(actor) -> userIds, gmIds() -> userIds }. The suppress button
 * appears only for a suppressible curse on a creature with player owners. */
export async function postCurseCard(effect, target, deps) {
  try {
    if (!curseOf(effect)) return false;
    const actor = target?.actor;
    const owners = deps.playerOwnersOf?.(actor) ?? [];
    await deps.createMessage({
      content: curseCardHtml(effect, target?.name ?? actor?.name ?? "The creature", {
        suppressButton: curseOf(effect).suppressible === true && owners.length > 0,
      }),
      whisper: [...new Set([...owners, ...(deps.gmIds?.() ?? [])])],
      flags: { [MODULE_ID]: { curseCard: { effectUuid: effect.uuid, actorUuid: actor?.uuid ?? null } } },
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: posting the curse card failed:`, err?.message);
    return false;
  }
}

/** renderChatMessageHTML: binds the card's buttons. deps: { fromUuid, isGM(),
 * canAct(actor), combatantFor(actor) -> { combat, combatant }, humanDeps(),
 * promptCounteract() -> { modifier, rank }|null, gmDeps(), notify(text) }. */
export function bindCurseCard(message, html, deps) {
  const card = message?.flags?.[MODULE_ID]?.curseCard;
  if (!card) return;
  const root = html?.querySelector ? html : html?.[0];
  if (!root?.querySelector) return;
  const gm = deps.isGM?.() === true;
  if (!gm) for (const el of root.querySelectorAll?.("[data-gm-only]") ?? []) el.remove?.();
  const bind = (selector, run) => {
    const button = root.querySelector(selector);
    if (!button) return;
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      try {
        const effect = await deps.fromUuid(card.effectUuid);
        if (!effect) return deps.notify?.("The curse is already gone.");
        await run(effect, button);
      } catch (err) {
        console.error(`${MODULE_ID} | #1096: a curse card button failed:`, err?.message);
      }
    });
  };
  bind("[data-curse-suppress]", async (effect, button) => {
    const actor = effect.parent ?? effect.actor;
    if (!deps.canAct(actor)) return deps.notify?.("Only the cursed creature's owner or the GM can do that.");
    const { combat, combatant } = deps.combatantFor(actor) ?? {};
    const result = await humanSuppressCurse(effect, { combat, combatant }, deps.humanDeps());
    if (result.ok) button.disabled = true;
    else deps.notify?.(result.text);
  });
  bind("[data-curse-counteract]", async (effect) => {
    if (!gm) return;
    const choice = await deps.promptCounteract?.();
    if (!choice) return;
    await gmCounteractCurse(effect, choice, deps.gmDeps());
  });
  bind("[data-curse-wish]", async (effect) => {
    if (!gm) return;
    await gmRemoveWish(effect, deps.gmDeps());
  });
}

// ---------------------------------------------------------------------------
// Grayscale item icons (#1208)
// ---------------------------------------------------------------------------

const DESATURATED_CLASS = "pf2edc-desaturated";

/** True when the actor carries a curse whose record sets the grayscale token
 * filter (the same record that drives the #1096 token filter). A suppressed
 * curse stays desaturated, matching the token, which keeps its filter flag;
 * only removal clears it. Any read failure means "not desaturated". */
export function isDesaturated(actor) {
  try {
    return findCurses(actor).some((e) => curseOf(e)?.tokenFilter === "grayscale");
  } catch {
    return false;
  }
}

const setClass = (el, on) => (on ? el?.classList?.add(DESATURATED_CLASS) : el?.classList?.remove(DESATURATED_CLASS));

/** Render hook body for actor sheets: toggles the class on the sheet root
 * (`element` itself or `element[0]` for jQuery). Returns whether it is set. */
export function markSheet(app, element) {
  try {
    const root = element?.[0] ?? element;
    if (!app?.actor || !root?.classList) return false;
    const on = isDesaturated(app.actor);
    setClass(root, on);
    return on;
  } catch (err) {
    console.error(`${MODULE_ID} | #1208: marking a sheet failed:`, err?.message);
    return false;
  }
}

/** The actor behind a chat message: the speaker's token actor first (an
 * unlinked token holds its own curse effect), then the speaker's actor. */
function speakerActor(message) {
  const speaker = message?.speaker;
  if (!speaker) return null;
  const g = globalThis;
  const token =
    g.game?.scenes?.get?.(speaker.scene)?.tokens?.get?.(speaker.token) ?? g.canvas?.tokens?.get?.(speaker.token);
  return token?.actor ?? g.game?.actors?.get?.(speaker.actor) ?? null;
}

/** renderChatMessageHTML body: marks a card's images for a desaturated
 * speaker; clears them otherwise. An unreadable speaker leaves it untouched. */
export function markChatCard(message, html, { resolveActor = speakerActor } = {}) {
  try {
    const actor = resolveActor(message);
    const root = html?.querySelectorAll ? html : html?.[0];
    if (!actor || !root?.querySelectorAll) return false;
    const on = isDesaturated(actor);
    for (const img of root.querySelectorAll(".item-card img, .chat-card img")) setClass(img, on);
    return on;
  } catch (err) {
    console.error(`${MODULE_ID} | #1208: marking a chat card failed:`, err?.message);
    return false;
  }
}

const CHAT_AVATAR_SELECTOR = ".message-header .portrait img";
const AVATAR_WAIT_MS = 5000;

/** renderChatMessageHTML body (#1211): marks the speaker avatar for a
 * desaturated speaker; clears it otherwise. Unreadable speaker: untouched.
 * pf2e's ChatMessagePF2e#renderHTML calls super.renderHTML() (which fires this
 * hook) and only THEN prepends div.portrait to the header, so the avatar does
 * not exist yet when the hook runs. When it is missing, watch the message
 * element until pf2e adds it, mark it, and stop. A re-render builds a new
 * element and fires the hook again, which clears or sets the mark. */
export function markChatAvatar(message, html, { resolveActor = speakerActor, observe = true } = {}) {
  try {
    const actor = resolveActor(message);
    const root = html?.querySelectorAll ? html : html?.[0];
    if (!actor || !root?.querySelectorAll) return false;
    const on = isDesaturated(actor);
    const imgs = root.querySelectorAll(CHAT_AVATAR_SELECTOR);
    for (const img of imgs) setClass(img, on);
    if (on && observe && !imgs.length && typeof globalThis.MutationObserver === "function" && root.nodeType === 1) {
      const watcher = new globalThis.MutationObserver(() => {
        const found = root.querySelectorAll(CHAT_AVATAR_SELECTOR);
        if (!found.length) return;
        for (const img of found) setClass(img, true);
        watcher.disconnect();
      });
      watcher.observe(root, { childList: true, subtree: true });
      setTimeout(() => watcher.disconnect(), AVATAR_WAIT_MS);
    }
    return on;
  } catch (err) {
    console.error(`${MODULE_ID} | #1211: marking a chat avatar failed:`, err?.message);
    return false;
  }
}

/** renderCombatTracker body (#1211): marks each combatant row's thumbnail whose
 * actor is desaturated and clears the rest. Returns how many are marked. */
export function markCombatTrackerThumbnails(app, html, { combat = app?.viewed ?? globalThis.game?.combat } = {}) {
  try {
    const root = html?.querySelectorAll ? html : html?.[0];
    if (!combat?.combatants || !root?.querySelectorAll) return 0;
    let marked = 0;
    for (const row of root.querySelectorAll("[data-combatant-id]")) {
      const actor = combat.combatants.get(row.dataset?.combatantId)?.actor;
      if (!actor) continue;
      const on = isDesaturated(actor);
      setClass(row.querySelector("img.token-image, .token-image img, img"), on);
      if (on) marked++;
    }
    return marked;
  } catch (err) {
    console.error(`${MODULE_ID} | #1211: marking tracker thumbnails failed:`, err?.message);
    return 0;
  }
}

function rerenderActorSheets(actor) {
  const sheets = [actor?.sheet, ...Object.values(actor?.apps ?? {})];
  for (const s of new Set(sheets)) if (s?.rendered) s.render(false);
}

/** Registers the sheet, chat-card, chat-avatar, tracker and curse-item hooks. deps.rerender(actor)
 * overrides the default sheet re-render. */
export function registerCurseItemIcons(hooks = globalThis.Hooks, deps = {}) {
  const guard = (name, fn) => (...args) => {
    try {
      return fn(...args);
    } catch (err) {
      console.error(`${MODULE_ID} | #1208: ${name} failed:`, err?.message);
    }
  };
  hooks.on("renderActorSheet", guard("renderActorSheet", (app, el) => markSheet(app, el)));
  hooks.on("renderApplicationV2", guard("renderApplicationV2", (app, el) => markSheet(app, el)));
  hooks.on("renderChatMessageHTML", guard("renderChatMessageHTML", (message, html) => markChatCard(message, html)));
  hooks.on("renderChatMessageHTML", guard("renderChatMessageHTML", (message, html) => markChatAvatar(message, html)));
  hooks.on("renderCombatTracker", guard("renderCombatTracker", (app, html) => markCombatTrackerThumbnails(app, html)));
  const onItem = (name) =>
    guard(name, (item) => {
      if (!curseOf(item) || !item.parent) return;
      (deps.rerender ?? rerenderActorSheets)(item.parent);
      (deps.rerenderTracker ?? (() => globalThis.ui?.combat?.render?.()))();
    });
  for (const name of ["createItem", "updateItem", "deleteItem"]) hooks.on(name, onItem(name));
}
