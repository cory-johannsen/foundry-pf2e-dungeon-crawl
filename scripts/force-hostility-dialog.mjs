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
  applyAlliedEdit, applyHostilityEdit, canEditForceHostility, describeHostilityChanges, forcesWriteValue,
  isAlliedForce, isPairLocked, isPeaceLocked, listNonPartyForces, rawForceIdOf, readForces,
} from "./force-hostility.mjs";
import { setForceAllied } from "./force-allied.mjs";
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
    allied: tr(`${K}Allied`), alliedNote: tr(`${K}AlliedNote`),
    lockPeace: tr(`${K}LockPeace`), lockPeaceNote: tr(`${K}LockPeaceNote`), lockPeaceAllNote: tr(`${K}LockPeaceAllNote`),
    lockPeaceAlliedNote: tr(`${K}LockPeaceAlliedNote`), lockPeaceHostileNote: tr(`${K}LockPeaceHostileNote`),
  };
}

const lockedText = (labels, name) => String(labels?.locked ?? "{force}").replace("{force}", name);
/** #1444: a peace lock is stored on either entry (inert blockers do not clear it). */
const hasStoredLock = (forces, a, b) =>
  !!(
    (Array.isArray(forces[a]?.peaceWith) && forces[a].peaceWith.includes(b)) ||
    (Array.isArray(forces[b]?.peaceWith) && forces[b].peaceWith.includes(a))
  );

/** #1444: why the lock box for this pair is unavailable, as a label key, or null. */
function lockBlock({ alliedBy, allBy, hostile, locked }) {
  if (alliedBy) return "lockPeaceAlliedNote";
  if (allBy) return "lockPeaceAllNote";
  if (hostile && !locked) return "lockPeaceHostileNote";
  return null;
}

const isHostile = (forces, a, b) => !!(forces[a]?.hostileTo?.includes(b) || forces[b]?.hostileTo?.includes(a));

/**
 * #1443: a read-only view of `combat` as if the pending allied edit
 * (`{ [forceId]: boolean }`) were applied -- the flagged tokens friendly (or
 * back to their recorded disposition) and the table's allied/flipped fields
 * updated -- so combatSideStatus can say whether the edit would end the fight.
 * Never touches the real combat, combatants or tokens.
 */
function previewCombat(combat, pending) {
  let table = readForces(combat);
  const flipTo = new Map(); // forceId -> true (allied) | false (un-allied)
  for (const [id, allied] of Object.entries(pending ?? {})) {
    if (!isAlliedForce(table, id) === !allied) continue;
    flipTo.set(id, !!allied);
  }
  if (!flipTo.size || !table) return combat;
  const recorded = {};
  for (const [id, allied] of flipTo) {
    recorded[id] = table[id]?.flipped ?? {};
    table = applyAlliedEdit(table, id, allied, {}).forces;
  }
  const combatants = [...(combat.combatants ?? [])].map((c) => {
    const token = c.token;
    const id = rawForceIdOf(c);
    if (!token || !id || !flipTo.has(id)) return c;
    const disposition = flipTo.get(id) ? 1 : (recorded[id][token.id] ?? -1);
    return {
      id: c.id,
      isDefeated: c.isDefeated,
      actor: c.actor,
      getFlag: (...a) => c.getFlag?.(...a),
      token: { id: token.id, disposition, flags: token.flags, getFlag: (...a) => token.getFlag?.(...a) },
    };
  });
  return { combatants, getFlag: (m, k) => (k === "forces" ? table : combat.getFlag?.(m, k)) };
}

/** Would the combat end now (or, with `edit.allied`, once that allied edit applied)? Mirrors the existing combat-end test (combatSideStatus). */
export function wouldEndCombat(combat, edit = null) {
  try {
    const view = edit?.allied ? previewCombat(combat, edit.allied) : combat;
    const { hostilesDefeated, partyDefeated } = combatSideStatus(view);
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
    // #1443: any disposition -- an allied force's tokens are friendly.
    const id = rawForceIdOf(c);
    if (!id) continue;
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
      const ally = forces[id].allied === true;
      return `<tr><td>${esc(nameOf(id))}</td><td><select name="mode-${esc(id)}" data-force="${esc(id)}"${ally ? ` disabled title="${esc(labels.alliedNote)}"` : ""}>
        <option value="players"${all ? "" : " selected"}>${esc(labels.partyOnly)}</option>
        <option value="all"${all ? " selected" : ""}>${esc(labels.everyone)}</option></select></td>
        <td><label><input type="checkbox" name="allied-${esc(id)}" data-allied="${esc(id)}" data-initial="${ally ? 1 : 0}"${ally ? " checked" : ""}> ${esc(labels.allied)}</label></td></tr>`;
    })
    .join("");
  const head = ids.map((id) => `<th>${esc(nameOf(id))}</th>`).join("");
  const matrix = ids
    .map((a, i) => {
      const cells = ids
        .map((b, j) => {
          if (j <= i) return `<td class="pf2edc-hostility-cell">&mdash;</td>`;
          const alliedBy = forces[a].allied === true ? a : forces[b].allied === true ? b : null;
          const lockedBy = forces[a].hostility === "all" ? a : forces[b].hostility === "all" ? b : null;
          const on = isHostile(forces, a, b);
          const stored = hasStoredLock(forces, a, b);
          const block = lockBlock({ alliedBy, allBy: lockedBy, hostile: on, locked: stored });
          const lockNote = block ? String(labels[block] ?? "") : String(labels.lockPeaceNote ?? "");
          const hostileDisabled = alliedBy || lockedBy || stored;
          const note = alliedBy ? String(labels.alliedNote ?? "") : lockedBy ? lockedText(labels, nameOf(lockedBy)) : "";
          return `<td class="pf2edc-hostility-cell"><input type="checkbox" data-a="${esc(a)}" data-b="${esc(b)}" data-initial="${on ? 1 : 0}"${on ? " checked" : ""}${hostileDisabled ? ` disabled title="${esc(note || String(labels.lockPeaceNote ?? ""))}"` : ""}>
            <label><input type="checkbox" data-lock-a="${esc(a)}" data-lock-b="${esc(b)}" data-initial="${stored ? 1 : 0}"${stored ? " checked" : ""}${block ? " disabled" : ""} title="${esc(lockNote)}"> ${esc(labels.lockPeace)}</label></td>`;
        })
        .join("");
      return `<tr><th>${esc(nameOf(a))}</th>${cells}</tr>`;
    })
    .join("");
  return `<form class="pf2edc-hostility-form">
    <table><thead><tr><th></th><th>${esc(labels.mode)}</th><th>${esc(labels.allied)}</th></tr></thead><tbody>${rows}</tbody></table>
    <table><caption>${esc(labels.pairs)}</caption><thead><tr><th></th>${head}</tr></thead><tbody>${matrix}</tbody></table>
    <p class="pf2edc-hostility-note">${esc(labels.partyNote)}</p>
    ${endWarning ? `<p class="pf2edc-hostility-warning">${esc(labels.endWarning)}</p>` : ""}
  </form>`;
}

const pendingModes = (root, forces, { skipDisabled = false } = {}) => {
  const modes = {};
  for (const sel of root.querySelectorAll("select[data-force]")) {
    if (skipDisabled && sel.disabled) continue; // #1443: an allied force's mode is not editable
    modes[sel.dataset.force] = sel.value;
  }
  return modes;
};

/** #1443: forceId -> checked, for the allied checkboxes only (`initial` = current state). */
const alliedBoxes = (root) =>
  Array.from(root.querySelectorAll("input[type=checkbox][data-allied]")).filter((b) => b.dataset?.allied != null);

/** Pure-ish: read the form. Only CHANGED modes/pairs are emitted; disabled (locked) boxes are skipped. */
export function readHostilityForm(root, forces) {
  const modes = {};
  for (const [id, value] of Object.entries(pendingModes(root, forces, { skipDisabled: true }))) {
    if (forces?.[id] && forces[id].hostility !== value) modes[id] = value;
  }
  const pairs = [];
  for (const box of root.querySelectorAll("input[type=checkbox][data-a]")) {
    // #1841: skip a disabled box (allied / Everyone) unless Lock peace alone disabled it.
    if (box.disabled && box.dataset?.lockDriven !== "1") continue;
    const initial = box.dataset.initial === "1";
    if (!!box.checked !== initial) pairs.push({ a: box.dataset.a, b: box.dataset.b, hostile: !!box.checked });
  }
  const allied = {};
  for (const box of alliedBoxes(root)) {
    if (!!box.checked !== (box.dataset.initial === "1")) allied[box.dataset.allied] = !!box.checked;
  }
  // #1444: peace-lock boxes; a disabled box is not editable, so never emitted.
  const locks = [];
  for (const box of root.querySelectorAll("input[data-lock-a]")) {
    if (box.disabled || box.dataset?.lockA == null) continue;
    if (!!box.checked !== (box.dataset.initial === "1")) locks.push({ a: box.dataset.lockA, b: box.dataset.lockB, locked: !!box.checked });
  }
  // `allied` / `locks` are emitted only when something changed (the #1224 edit shape is otherwise unchanged).
  const out = { modes, pairs };
  if (Object.keys(allied).length) out.allied = allied;
  if (locks.length) out.locks = locks;
  return out;
}

/** Re-evaluate each pair box's lock against the form's pending modes. */
export function applyFormLocks(root, forces, { names = {}, labels = {} } = {}) {
  const pending = structuredClone(forces);
  for (const [id, value] of Object.entries(pendingModes(root, forces))) if (pending[id]) pending[id].hostility = value;
  // #1443: a force ticked "allied" has its mode and pair controls switched off.
  const allied = new Set(alliedBoxes(root).filter((b) => b.checked).map((b) => b.dataset.allied));
  for (const sel of root.querySelectorAll("select[data-force]")) {
    sel.disabled = allied.has(sel.dataset.force);
    sel.title = sel.disabled ? String(labels.alliedNote ?? "") : "";
  }
  const lockBoxes = new Map(); // "a|b" -> #1444 lock box
  for (const lb of root.querySelectorAll("input[data-lock-a]")) {
    if (lb.dataset?.lockA != null) lockBoxes.set(`${lb.dataset.lockA}|${lb.dataset.lockB}`, lb);
  }
  for (const box of root.querySelectorAll("input[type=checkbox][data-a]")) {
    const { a, b } = box.dataset;
    if (a == null) continue;
    const alliedBy = allied.has(a) ? a : allied.has(b) ? b : null;
    const lockedBy = pending[a]?.hostility === "all" ? a : pending[b]?.hostility === "all" ? b : null;
    const lockBox = lockBoxes.get(`${a}|${b}`);
    const lockTicked = !!lockBox?.checked;
    const hardLocked = !!alliedBy || isPairLocked(pending, a, b);
    box.disabled = hardLocked || lockTicked;
    // #1841: a box disabled ONLY because Lock peace was just ticked still carries the GM's
    // "no longer hostile" edit; readHostilityForm reads it. Allied / Everyone locks stay skipped.
    if (lockTicked && !hardLocked) box.dataset.lockDriven = "1";
    else delete box.dataset.lockDriven;
    box.title = alliedBy
      ? String(labels.alliedNote ?? "")
      : lockedBy
        ? lockedText(labels, names[lockedBy] ?? lockedBy)
        : lockTicked ? String(labels.lockPeaceNote ?? "") : "";
    if (lockBox) {
      const block = lockBlock({ alliedBy, allBy: lockedBy, hostile: !!box.checked, locked: lockTicked });
      lockBox.disabled = !!block;
      lockBox.title = String(labels[block ?? "lockPeaceNote"] ?? "");
    }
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
        root.addEventListener("change", () => {
          applyFormLocks(root, forces, { names, labels });
          // #1443: show the end warning when the pending allied edit would end the fight.
          try {
            const warning = root.querySelector?.(".pf2edc-hostility-warning");
            const ends = wouldEndCombat(combat, readHostilityForm(root, forces));
            if (warning) warning.hidden = !ends;
            else if (ends) root.querySelector?.("form")?.insertAdjacentHTML?.("beforeend", `<p class="pf2edc-hostility-warning">${esc(labels.endWarning)}</p>`);
          } catch {
            /* cosmetic */
          }
        });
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
 * Apply the GM's edit to the LIVE table: one write for the mode/pair edits,
 * then (#1443) each changed allied entry through setForceAllied (which flips or
 * restores the force's tokens), a whisper, then the combat-end check (result
 * handed to `onResolved`) last. Never throws.
 */
export async function applyHostilityEditToCombat(combat, edit, deps = {}) {
  const live = readForces(combat);
  if (!live) return { ok: false, reason: "no-table" };
  const setFlag = deps.setFlag ?? ((c, key, value) => c.setFlag(MODULE_ID, key, value));
  const resolve = deps.resolve ?? autoResolveIfDecided;
  const setAllied = deps.setForceAllied ?? setForceAllied;
  const { forces: next, changes } = applyHostilityEdit(live, edit);
  let written = JSON.stringify(next) !== JSON.stringify(live);
  if (written) {
    try {
      await setFlag(combat, "forces", forcesWriteValue(live, next));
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
  // #1443: allied edits, against the table as just written.
  for (const [id, allied] of Object.entries(edit?.allied ?? {})) {
    if (typeof allied !== "boolean") continue;
    const current = readForces(combat);
    if (id === "party" || !current || !Object.hasOwn(current, id) || isAlliedForce(current, id) === allied) continue;
    let result;
    try {
      result = await setAllied(combat, id, allied);
    } catch (err) {
      result = { ok: false, reason: err?.message ?? "error" };
    }
    if (result?.ok) {
      changes.push({ kind: "allied", id, allied });
      written = true;
    } else {
      console.error(`${MODULE_ID} | #1443: changing the allied state of force ${id} failed:`, result?.reason);
      try {
        globalThis.ui?.notifications?.error?.(tr(`${K}AlliedFailed`));
      } catch {
        /* cosmetic */
      }
    }
  }
  if (changes.length) {
    try {
      const names = deps.nameOf ?? ((id) => forceNamesFor(combat, [id])[id]);
      const text = describeHostilityChanges(changes, names, {
        partyOnly: tr(`${K}PartyOnly`), everyone: tr(`${K}Everyone`),
        nowHostile: tr(`${K}NowHostile`), nowPeace: tr(`${K}NowPeace`), skipped: tr(`${K}Skipped`),
        allied: tr(`${K}AlliedChange`), noLongerAllied: tr(`${K}NoLongerAllied`),
        peaceLocked: tr(`${K}PeaceLocked`), peaceUnlocked: tr(`${K}PeaceUnlocked`),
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
    resolved = await resolve(combat, { anyGm: true });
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

/** The combat-tracker context-menu entry (GM-only, forces table with >= 1 non-party force, #1443). */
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
