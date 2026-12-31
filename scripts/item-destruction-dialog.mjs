/**
 * #1610: the GM confirmation dialog for item destruction (Corrupt Water).
 * A failed save only QUEUES a creature's at-risk items (save-outcome-effects
 * `destroyLiquids`); this is the one place anything is deleted, and only the
 * items the GM leaves ticked. The form is pure-built and pure-read so it
 * tests without Foundry, and every Foundry dependency (the dialog renderer,
 * the deletion) is injected -- like force-hostility-dialog.mjs, but this file
 * imports nothing from dungeon-combat.mjs, so the graph stays acyclic.
 */
import { seatDialog } from "./agent-seat.mjs";
import { makeDeadline, countdownHtml, startDeadlineTicker } from "./dialog-deadline.mjs"; // #4376

const K = "PF2EDC.Dungeon.Combat.ItemDestruction.";
const MODULE_ID = "pf2e-dungeon-crawl";
const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
const tr = (k) => globalThis.game?.i18n?.localize?.(k) ?? k;

/** A dialog nobody answers must not wedge the AI turn: five minutes is a human
 * decision's timescale (the 30 s save-roll timeout would be far too short). */
export const ITEM_DESTRUCTION_TIMEOUT_MS = 5 * 60 * 1000;

export function currentLabels() {
  return { intro: tr(`${K}Intro`), quantity: tr(`${K}Quantity`), level: tr(`${K}Level`), countdown: tr("PF2EDC.Countdown.Label"), zero: tr("PF2EDC.Countdown.ZeroDestruction") };
}

/** Pure: the form markup. `entries`: [{ actorId, name, items: [{ id, name, quantity, level }] }]. */
export function destructionFormHtml({ entries, labels = {}, deadline }) {
  const sections = (entries ?? [])
    .map((entry) => {
      const rows = (entry.items ?? [])
        .map(
          (item) => `<li><label><input type="checkbox" data-item="${esc(item.id)}" data-actor="${esc(entry.actorId)}" checked> ${esc(item.name)} (${esc(labels.quantity ?? "x")}${esc(item.quantity)}, ${esc(labels.level ?? "Level")} ${esc(item.level)})</label></li>`,
        )
        .join("");
      return `<section class="pf2edc-destruction-creature"><h3>${esc(entry.name)}</h3><ul>${rows}</ul></section>`;
    })
    .join("");
  // #4376: the countdown comes first so it is the first thing the GM sees; no deadline, no countdown.
  const countdown = Number.isFinite(deadline) ? `<p>${countdownHtml({ deadline, label: labels.countdown ?? "Time left", zeroLabel: labels.zero ?? "Time's up: nothing is destroyed", esc })}</p>` : "";
  return `<form class="pf2edc-destruction-form">${countdown}<p>${esc(labels.intro ?? "")}</p>${sections}</form>`;
}

/** Pure-ish: the ticked items, grouped by actor (actors with none ticked dropped). */
export function readDestructionForm(root) {
  const byActor = new Map();
  for (const box of root?.querySelectorAll?.("input[type=checkbox][data-item]") ?? []) {
    if (!box.checked || box.dataset?.item == null) continue;
    const list = byActor.get(box.dataset.actor) ?? [];
    list.push(box.dataset.item);
    byActor.set(box.dataset.actor, list);
  }
  return Array.from(byActor, ([actorId, itemIds]) => ({ actorId, itemIds }));
}

/**
 * Opens the dialog. Resolves to the GM's selection, or null on cancel, close,
 * the agent seat, a render error or `timeoutMs` (nothing is destroyed then).
 */
export function confirmDestruction(entries, deps = {}) {
  const timeoutMs = deps.timeoutMs ?? ITEM_DESTRUCTION_TIMEOUT_MS;
  const deadline = makeDeadline(timeoutMs); // #4376: the countdown and the timeout come from this one deadline
  const build = () => ({
    window: { title: tr(`${K}Title`) },
    content: destructionFormHtml({ entries, labels: deps.labels ?? currentLabels(), deadline }),
    render: () => (deps.startTicker ?? startDeadlineTicker)(), // #4376: runs once the dialog is on screen
    buttons: [
      { action: "confirm", label: tr(`${K}Confirm`), default: true, callback: (_e, _b, dialog) => readDestructionForm(dialog.element) },
      { action: "cancel", label: tr(`${K}Cancel`), callback: () => null },
    ],
    rejectClose: false,
  });
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
  });
  const opened = (async () => {
    try {
      return (await seatDialog(build, { autoResult: null, render: deps.render, isSeat: deps.isSeat, title: tr(`${K}Title`) })) ?? null;
    } catch (err) {
      console.error(`${MODULE_ID} | #1610: the item-destruction dialog failed:`, err?.message ?? err);
      return null;
    }
  })();
  return Promise.race([opened, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Deletes exactly the ticked items via `deps.deleteItems(actorId, itemIds)`
 * (one call per item, so one failure never stops the rest). `deps.entries`
 * is what was offered: an id that was never offered is ignored. Never throws.
 */
export async function applyDestruction(selection, deps) {
  const offered = new Map();
  for (const entry of deps?.entries ?? []) {
    for (const item of entry.items ?? []) offered.set(`${entry.actorId}|${item.id}`, item);
  }
  const destroyed = [];
  const failed = [];
  for (const { actorId, itemIds } of selection ?? []) {
    for (const itemId of itemIds ?? []) {
      const item = offered.get(`${actorId}|${itemId}`);
      if (!item) continue;
      try {
        await deps.deleteItems(actorId, [itemId]);
        destroyed.push({ actorId, name: item.name, quantity: item.quantity });
      } catch (err) {
        console.error(`${MODULE_ID} | #1610: deleting ${item.name} failed:`, err?.message ?? err);
        failed.push({ actorId, itemId, name: item.name, error: err?.message ?? String(err) });
      }
    }
  }
  return { destroyed, failed };
}
