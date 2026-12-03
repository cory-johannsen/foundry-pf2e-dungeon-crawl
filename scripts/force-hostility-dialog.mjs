/**
 * #1224: GM dialog to change a force's hostility mode / hostile pairings
 * mid-combat. The form is pure-built and pure-read so it tests without
 * Foundry; the apply path re-reads the LIVE `forces` table (retaliation may
 * have written to it while the dialog was open) and applies only the GM's
 * changed fields. Only the `forces` flag is written: per-force `retaliation`
 * rides along inside it untouched, and #1225's separate `grudges` flag is
 * never read or written here.
 */
import {
  applyHostilityEdit, canEditForceHostility, describeHostilityChanges,
  forceIdOf, isPairLocked, listNonPartyForces, readForces,
} from "./force-hostility.mjs";
import { autoResolveIfDecided, combatSideStatus } from "./dungeon-combat.mjs";
import { seatDialog } from "./agent-seat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const K = "PF2EDC.Dungeon.Combat.ForceHostility.";
const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
const tr = (k) => globalThis.game?.i18n?.localize?.(k) ?? k;

function currentLabels() {
  return {
    partyOnly: tr(`${K}PartyOnly`), everyone: tr(`${K}Everyone`), mode: tr(`${K}Mode`), pairs: tr(`${K}Pairs`),
    locked: tr(`${K}Locked`), partyNote: tr(`${K}PartyNote`), endWarning: tr(`${K}EndWarning`),
  };
}

const lockedText = (labels, name) => String(labels?.locked ?? "{force}").replace("{force}", name);
const isHostile = (forces, a, b) => !!(forces[a]?.hostileTo?.includes(b) || forces[b]?.hostileTo?.includes(a));

/** Would the combat end now? Mirrors the existing combat-end test (combatSideStatus). */
export function wouldEndCombat(combat) {
  try {
    const { hostilesDefeated, partyDefeated } = combatSideStatus(combat);
    return !!(hostilesDefeated || partyDefeated);
  } catch {
    return false;
  }
}

/** Force display names: the `forceName` token flag, else the id. */
export function forceNamesFor(combat, ids) {
  const out = {};
  for (const id of ids) out[id] = id;
  for (const c of combat?.combatants ?? []) {
    const token = c?.token;
    if (token?.disposition !== -1) continue;
    const id = forceIdOf(c);
    const name = token?.getFlag?.(MODULE_ID, "forceName") ?? token?.flags?.[MODULE_ID]?.forceName;
    if (name && Object.hasOwn(out, id)) out[id] = name;
  }
  return out;
}

/** Pure: the dialog's form markup. */
export function hostilityFormHtml({ forces, names = {}, labels = {}, endWarning = false }) {
  const ids = listNonPartyForces(forces);
  const nameOf = (id) => names[id] ?? id;
  const rows = ids
    .map((id) => {
      const all = forces[id].hostility === "all";
      return `<tr><td>${esc(nameOf(id))}</td><td><select name="mode-${esc(id)}" data-force="${esc(id)}">
        <option value="players"${all ? "" : " selected"}>${esc(labels.partyOnly)}</option>
        <option value="all"${all ? " selected" : ""}>${esc(labels.everyone)}</option></select></td></tr>`;
    })
    .join("");
  const head = ids.map((id) => `<th>${esc(nameOf(id))}</th>`).join("");
  const matrix = ids
    .map((a, i) => {
      const cells = ids
        .map((b, j) => {
          if (j <= i) return `<td class="pf2edc-hostility-cell">&mdash;</td>`;
          const lockedBy = forces[a].hostility === "all" ? a : forces[b].hostility === "all" ? b : null;
          const on = isHostile(forces, a, b);
          const note = lockedBy ? lockedText(labels, nameOf(lockedBy)) : "";
          return `<td class="pf2edc-hostility-cell"><input type="checkbox" data-a="${esc(a)}" data-b="${esc(b)}" data-initial="${on ? 1 : 0}"${on ? " checked" : ""}${lockedBy ? ` disabled title="${esc(note)}"` : ""}></td>`;
        })
        .join("");
      return `<tr><th>${esc(nameOf(a))}</th>${cells}</tr>`;
    })
    .join("");
  return `<form class="pf2edc-hostility-form">
    <table><thead><tr><th></th><th>${esc(labels.mode)}</th></tr></thead><tbody>${rows}</tbody></table>
    <table><caption>${esc(labels.pairs)}</caption><thead><tr><th></th>${head}</tr></thead><tbody>${matrix}</tbody></table>
    <p class="pf2edc-hostility-note">${esc(labels.partyNote)}</p>
    ${endWarning ? `<p class="pf2edc-hostility-warning">${esc(labels.endWarning)}</p>` : ""}
  </form>`;
}

const pendingModes = (root, forces) => {
  const modes = {};
  for (const sel of root.querySelectorAll("select[data-force]")) modes[sel.dataset.force] = sel.value;
  return modes;
};

/** Pure-ish: read the form. Only CHANGED modes/pairs are emitted; disabled (locked) boxes are skipped. */
export function readHostilityForm(root, forces) {
  const modes = {};
  for (const [id, value] of Object.entries(pendingModes(root, forces))) {
    if (forces?.[id] && forces[id].hostility !== value) modes[id] = value;
  }
  const pairs = [];
  for (const box of root.querySelectorAll("input[type=checkbox][data-a]")) {
    if (box.disabled) continue;
    const initial = box.dataset.initial === "1";
    if (!!box.checked !== initial) pairs.push({ a: box.dataset.a, b: box.dataset.b, hostile: !!box.checked });
  }
  return { modes, pairs };
}

/** Re-evaluate each pair box's lock against the form's pending modes. */
export function applyFormLocks(root, forces, { names = {}, labels = {} } = {}) {
  const pending = structuredClone(forces);
  for (const [id, value] of Object.entries(pendingModes(root, forces))) if (pending[id]) pending[id].hostility = value;
  for (const box of root.querySelectorAll("input[type=checkbox][data-a]")) {
    const { a, b } = box.dataset;
    const lockedBy = pending[a]?.hostility === "all" ? a : pending[b]?.hostility === "all" ? b : null;
    box.disabled = isPairLocked(pending, a, b);
    box.title = lockedBy ? lockedText(labels, names[lockedBy] ?? lockedBy) : "";
  }
}

/** Opens the dialog. Resolves to the GM's edit, or null (cancel / close / agent seat). */
export function openForceHostilityDialog(combat, deps = {}) {
  const forces = readForces(combat);
  if (!forces) return null;
  const build = () => {
    const labels = currentLabels();
    const names = forceNamesFor(combat, listNonPartyForces(forces));
    return {
      window: { title: tr(`${K}Title`) },
      content: hostilityFormHtml({ forces, names, labels, endWarning: wouldEndCombat(combat) }),
      render: (_event, dialog) => {
        const root = dialog?.element;
        if (!root?.addEventListener) return;
        root.addEventListener("change", () => applyFormLocks(root, forces, { names, labels }));
      },
      buttons: [
        { action: "apply", label: tr(`${K}Apply`), default: true, callback: (_e, _b, dialog) => readHostilityForm(dialog.element, forces) },
        { action: "cancel", label: tr(`${K}Cancel`), callback: () => null },
      ],
      rejectClose: false,
    };
  };
  return seatDialog(build, { autoResult: null, render: deps.render, isSeat: deps.isSeat, title: tr(`${K}Title`) });
}

/**
 * Apply the GM's edit to the LIVE table: one write, a whisper, then the
 * combat-end check (result handed to `onResolved`). Never throws.
 */
export async function applyHostilityEditToCombat(combat, edit, deps = {}) {
  const live = readForces(combat);
  if (!live) return { ok: false, reason: "no-table" };
  const setFlag = deps.setFlag ?? ((c, key, value) => c.setFlag(MODULE_ID, key, value));
  const resolve = deps.resolve ?? autoResolveIfDecided;
  const { forces: next, changes } = applyHostilityEdit(live, edit);
  const written = JSON.stringify(next) !== JSON.stringify(live);
  if (written) {
    try {
      await setFlag(combat, "forces", next);
    } catch (err) {
      console.error(`${MODULE_ID} | #1224: saving force hostility failed:`, err?.message ?? err);
      try {
        globalThis.ui?.notifications?.error?.(tr(`${K}ApplyFailed`));
      } catch {
        /* cosmetic */
      }
      return { ok: false, reason: "write-failed" };
    }
  }
  if (changes.length) {
    try {
      const names = deps.nameOf ?? ((id) => forceNamesFor(combat, [id])[id]);
      const text = describeHostilityChanges(changes, names, {
        partyOnly: tr(`${K}PartyOnly`), everyone: tr(`${K}Everyone`),
        nowHostile: tr(`${K}NowHostile`), nowPeace: tr(`${K}NowPeace`), skipped: tr(`${K}Skipped`),
      });
      const whisper = deps.whisper ?? ((content) => globalThis.ChatMessage.create({
        content, whisper: globalThis.ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
      }));
      await whisper(`<p><strong>${esc(tr(`${K}WhisperPrefix`))}:</strong> ${esc(text)}</p>`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1224: whisper failed:`, err?.message ?? err);
    }
  }
  if (!written) return { ok: true, changed: false, changes };
  let resolved = null;
  try {
    resolved = await resolve(combat);
    if (resolved) await deps.onResolved?.(resolved);
  } catch (err) {
    console.error(`${MODULE_ID} | #1224: combat-end check failed:`, err?.message ?? err);
  }
  return { ok: true, changed: true, changes, resolved };
}

export async function openAndApplyForceHostility(combat, deps = {}) {
  if (!combat) return null;
  const edit = await (deps.open ?? openForceHostilityDialog)(combat, deps);
  if (!edit) return null;
  return applyHostilityEditToCombat(combat, edit, deps);
}

/** The combat-tracker context-menu entry (GM-only, forces table with >= 2 non-party forces). */
export function forceHostilityMenuItem({ getGame = () => globalThis.game, onResolved } = {}) {
  return {
    name: `${K}Entry`,
    icon: '<i class="fa-solid fa-people-arrows"></i>',
    condition: () => canEditForceHostility(getGame()?.combat, getGame()?.user),
    callback: () => {
      const g = getGame();
      if (canEditForceHostility(g?.combat, g?.user)) return openAndApplyForceHostility(g.combat, { onResolved });
    },
  };
}
