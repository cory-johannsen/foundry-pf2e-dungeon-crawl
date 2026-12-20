/**
 * #2208: "Set loot..." in the combat tracker's context menu: the GM sets the encounter-wide loot list and each force's
 * own list on a fight that was started by hand (or edits the ones a Generate Encounter fight carries). It writes the same
 * flags the Generate Encounter dialogs write (`loot` and `forces.<id>.loot`), so the victory payout (force-loot.mjs)
 * needs nothing more. The form is pure-built and pure-read so it tests without Foundry; the apply path re-reads the LIVE
 * flags (retaliation may have written to `forces` while the dialog was open) and writes only what changed.
 */
import {
  forceLootOf, isEmptyLoot, lootSectionHtml, normalizeLoot, readLootFromForm, withForceLoot, wireForceLoot,
} from "./encounter-loot.mjs";
import { forcesWriteValue, listNonPartyForces, rawForceIdOf, readForces } from "./force-hostility.mjs";
import { lootPaysOnVictory } from "./force-loot.mjs";
import { seatDialog } from "./agent-seat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const K = "PF2EDC.Dungeon.Combat.SetLoot.";
const E = "PF2EDC.Encounter.";
/** The pseudo force id of the encounter-wide section (a section is wired by its `data-force`). */
export const ENCOUNTER_SECTION = "__encounter__";
const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
const tr = (k) => globalThis.game?.i18n?.localize?.(k) ?? k;
const same = (a, b) => JSON.stringify(normalizeLoot(a)) === JSON.stringify(normalizeLoot(b));

/** GM only, for a combat that still exists and whose victory would pay the lists (a staged combat counts). */
export function canSetLoot(combat, user) {
  return !!user?.isGM && !!combat && combat.deleted !== true && lootPaysOnVictory(combat);
}

/** The force display names: the `forceName` token flag, else the id. */
function forceNames(combat, ids) {
  const out = Object.fromEntries(ids.map((id) => [id, id]));
  for (const c of combat?.combatants ?? []) {
    const id = rawForceIdOf(c);
    const token = c?.token;
    const name = token?.getFlag?.(MODULE_ID, "forceName") ?? token?.flags?.[MODULE_ID]?.forceName;
    if (id && name && Object.hasOwn(out, id)) out[id] = name;
  }
  return out;
}

function currentLabels() {
  const lootLabels = {
    quantity: tr(`${E}LootQuantity`), remove: tr(`${E}LootRemove`), includeGear: tr(`${E}LootIncludeGear`),
    coins: { pp: tr(`${E}LootPp`), gp: tr(`${E}LootGp`), sp: tr(`${E}LootSp`), cp: tr(`${E}LootCp`) },
  };
  return {
    title: tr(`${E}LootTitle`), forceTitle: tr(`${E}ForceLootTitle`),
    lootLabels, encounterHint: tr(`${E}LootDropHint`), forceHint: tr(`${E}ForceLootDropHint`),
  };
}

/** Pure: the form markup. `forces` is the stored table (or null); a force section per non-party force. */
export function setLootFormHtml({ global, forces, names = {}, labels = {} }) {
  const ll = labels.lootLabels ?? {};
  const section = (id, loot, title, hint, heading) =>
    `<section data-force="${esc(id)}">${heading ? `<h4>${esc(heading)}</h4>` : ""}<div class="pf2edc-force-loot-host">${lootSectionHtml({
      loot, labels: { ...ll, title, dropHint: hint }, prefix: `force-${id}-`,
    })}</div></section>`;
  const parts = [section(ENCOUNTER_SECTION, global, labels.title ?? "Encounter loot", labels.encounterHint ?? "", null)];
  for (const id of listNonPartyForces(forces)) {
    parts.push(section(id, forceLootOf(forces, id), labels.forceTitle ?? "Force loot", labels.forceHint ?? "", names[id] ?? id));
  }
  return `<form class="pf2edc-set-loot-form">${parts.join("")}</form>`;
}

/** Pure-ish: the form back into `{ global, perForce }`; `itemsByForce` holds each section's dropped rows. */
export function readSetLootForm(root, itemsByForce = {}, forceIds = []) {
  const read = (id) => readLootFromForm(root, itemsByForce?.[id] ?? [], `force-${id}-`);
  return { global: read(ENCOUNTER_SECTION), perForce: Object.fromEntries(forceIds.map((id) => [id, read(id)])) };
}

/** Opens the dialog. Resolves to the GM's `{ global, perForce }`, or null (cancel / close / Agent seat). */
export function openSetLootDialog(combat, deps = {}) {
  if (!combat) return null;
  const build = () => {
    const labels = currentLabels();
    const forces = readForces(combat);
    const ids = listNonPartyForces(forces);
    const global = normalizeLoot(combat.getFlag?.(MODULE_ID, "loot"));
    const itemsByForce = { [ENCOUNTER_SECTION]: global.items, ...Object.fromEntries(ids.map((id) => [id, forceLootOf(forces, id).items])) };
    return {
      window: { title: tr(`${K}Title`), resizable: true },
      content: setLootFormHtml({ global, forces, names: forceNames(combat, ids), labels }),
      render: (_event, dialog) => {
        const root = dialog?.element;
        if (!root?.querySelectorAll) return;
        const opts = {
          labels: labels.lootLabels,
          itemsByForce,
          resolve: (uuid) => globalThis.fromUuid(uuid),
          getDropData: (ev) => {
            try {
              return globalThis.foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
            } catch {
              return null;
            }
          },
          warn: () => globalThis.ui?.notifications?.warn?.(tr(`${E}LootDropIgnored`)),
        };
        root.querySelectorAll("[data-force]").forEach((el) => {
          // wireForceLoot / renderForceLootSection re-render with the section's own title and hint
          const id = el.dataset.force;
          wireForceLoot(el, { ...opts, labels: { ...opts.labels, title: id === ENCOUNTER_SECTION ? labels.title : labels.forceTitle, dropHint: id === ENCOUNTER_SECTION ? labels.encounterHint : labels.forceHint } });
        });
      },
      buttons: [
        { action: "apply", label: tr(`${K}Apply`), default: true, callback: (_e, _b, dialog) => readSetLootForm(dialog.element, itemsByForce, ids) },
        { action: "cancel", label: tr(`${K}Cancel`), callback: () => null },
      ],
      rejectClose: false,
    };
  };
  return seatDialog(build, { autoResult: null, render: deps.render, isSeat: deps.isSeat, title: tr(`${K}Title`) });
}

/**
 * Writes the GM's `{ global, perForce }` to the LIVE flags: the encounter-wide list through setFlag/unsetFlag on `loot`,
 * the force lists in one `forces` write (a removed list leaves as a `-=loot` marker). Only what changed is written; a force
 * the table does not hold and the party are ignored. Never throws: a failed write tells the GM and returns ok:false.
 */
export async function applyLootEdit(combat, edit) {
  if (!combat || !edit || typeof edit !== "object") return { ok: true, changed: false };
  let changed = false;
  try {
    if (edit.global !== undefined) {
      const next = normalizeLoot(edit.global);
      const raw = combat.getFlag?.(MODULE_ID, "loot");
      if (isEmptyLoot(next)) {
        if (raw !== undefined && raw !== null) {
          await combat.unsetFlag(MODULE_ID, "loot");
          changed = true;
        }
      } else if (!same(raw, next)) {
        await combat.setFlag(MODULE_ID, "loot", next);
        changed = true;
      }
    }
    const live = readForces(combat);
    if (live && edit.perForce && typeof edit.perForce === "object") {
      let next = live;
      for (const [id, loot] of Object.entries(edit.perForce)) next = withForceLoot(next, id, loot);
      if (JSON.stringify(next) !== JSON.stringify(live)) {
        await combat.setFlag(MODULE_ID, "forces", forcesWriteValue(live, next));
        changed = true;
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2208: saving the loot lists failed:`, err?.message ?? err);
    try {
      globalThis.ui?.notifications?.error?.(tr(`${K}ApplyFailed`));
    } catch {
      /* cosmetic */
    }
    return { ok: false, changed };
  }
  return { ok: true, changed };
}

export async function openAndApplySetLoot(combat, deps = {}) {
  if (!combat) return null;
  const edit = await (deps.open ?? openSetLootDialog)(combat, deps);
  if (!edit) return null;
  return applyLootEdit(combat, edit);
}

/** The combat-tracker context-menu entry (GM only, a live combat whose victory pays the lists). */
export function setLootMenuItem({ getGame = () => globalThis.game, open = openAndApplySetLoot } = {}) {
  return {
    name: `${K}Entry`,
    icon: '<i class="fa-solid fa-sack-dollar"></i>',
    condition: () => canSetLoot(getGame()?.combat, getGame()?.user),
    callback: () => {
      const g = getGame();
      if (canSetLoot(g?.combat, g?.user)) return open(g.combat);
    },
  };
}
