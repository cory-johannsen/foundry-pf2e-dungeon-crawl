/**
 * #3078: which party members take part in a generated encounter. Pure helpers: the dialog's checklist HTML,
 * reading it back, normalizing the id list that rides with the encounter, and filtering members and scene tokens.
 *
 * `participants` is `null` for the whole party (the default: no checklist, or every member checked) or an Array
 * of actor ids. The party XP budget uses the subset's size (GM Core, Encounter Budget: the Character Adjustment
 * per character more or fewer than four); XP and loot are untouched (every character still gets the XP).
 */

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * A fieldset `pf2edc-participants` with one `participant-<id>` checkbox per member, checked unless `selected` is an
 * array that omits it. `labels` are pre-localized: `title` (legend) and `hint`. Empty for no members.
 */
export function participantsHtml({ members, selected = null, labels = {} } = {}) {
  const list = Array.from(members ?? []);
  if (!list.length) return "";
  const chosen = Array.isArray(selected) ? new Set(selected) : null;
  const items = list
    .map(
      (m) =>
        `<label class="pf2edc-participant"><input type="checkbox" name="participant-${esc(m.id)}" value="${esc(m.id)}"${chosen && !chosen.has(m.id) ? "" : " checked"} /> ${esc(m.name)}</label>`,
    )
    .join("");
  return `<fieldset class="pf2edc-participants"><legend>${esc(labels.title ?? "")}</legend><div class="pf2edc-participant-checks">${items}</div><p class="hint">${esc(labels.hint ?? "")}</p></fieldset>`;
}

/** The checked participant ids, in `members` order. */
export function readParticipants(root, members) {
  const checked = new Set(
    Array.from(root.querySelectorAll('input[name^="participant-"]:checked')).map((el) => el.value),
  );
  return Array.from(members ?? [])
    .map((m) => m.id)
    .filter((id) => checked.has(id));
}

/**
 * `null` when `raw` is not an array or no members are known, or when every member is included (the whole party);
 * otherwise the ids present in `members`, deduplicated, in member order. An empty result is `[]` so the caller can refuse it.
 */
export function normalizeParticipants(raw, members) {
  const list = Array.from(members ?? []);
  if (!Array.isArray(raw) || !list.length) return null;
  const want = new Set(raw);
  const kept = list.map((m) => m.id).filter((id, i, all) => want.has(id) && all.indexOf(id) === i);
  return kept.length === new Set(list.map((m) => m.id)).size ? null : kept;
}

/** The members who take part: all of them when `participants` is null. */
export function subsetMembers(members, participants) {
  if (!Array.isArray(participants)) return members;
  const want = new Set(participants);
  return Array.from(members ?? []).filter((m) => want.has(m.id));
}

/**
 * `tokens` (an Array or a Collection with `filter`) without the party tokens whose actor is not a participant. Monster
 * tokens and tokens with no actor stay. Identity when `participants` is null.
 */
export function filterPartyTokens(tokens, partyIds, participants) {
  if (!Array.isArray(participants)) return tokens;
  const want = new Set(participants);
  return tokens.filter((t) => !(partyIds.has(t.actor?.id) && !want.has(t.actor?.id)));
}
