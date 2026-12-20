/**
 * #1562: the GM-specified loot of a Generate Encounter fight. Pure (no Foundry globals; the dialog passes
 * labels in). A loot record is `{ items: [{ source, quantity }], coins: { pp, gp, sp, cp }, includeNpcGear }`.
 * Items are kept as source documents plus a quantity, so deleting or editing the source item later does not
 * change the payout.
 */
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";

export const COIN_KEYS = Object.freeze(["pp", "gp", "sp", "cp"]);

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const toQuantity = (q) => {
  const n = Math.floor(Number(q));
  return Number.isFinite(n) && n >= 1 ? n : 1;
};
const toCoin = (c) => {
  const n = Math.floor(Number(c));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The normalized loot record; junk reads as empty. */
export function normalizeLoot(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const items = (Array.isArray(src.items) ? src.items : [])
    .filter((r) => r && typeof r === "object" && r.source && typeof r.source === "object")
    .map((r) => ({ source: r.source, quantity: toQuantity(r.quantity) }));
  const coins = Object.fromEntries(COIN_KEYS.map((k) => [k, toCoin(src.coins?.[k])]));
  return { items, coins, includeNpcGear: src.includeNpcGear === true };
}

/** No items and every coin 0. The "also pay NPC gear" checkbox alone does not make a list. */
export function isEmptyLoot(loot) {
  const l = normalizeLoot(loot);
  return l.items.length === 0 && COIN_KEYS.every((k) => l.coins[k] === 0);
}

const rowKey = (s) => s?.uuid ?? s?._stats?.compendiumSource ?? `${s?.name}|${s?.type}`;

/** A new loot record with `source` added; the same item twice becomes one row with summed quantity. Pure. */
export function addLootItem(loot, source, quantity = 1) {
  const l = normalizeLoot(loot);
  if (!source || typeof source !== "object") return l;
  const key = rowKey(source);
  const add = toQuantity(quantity);
  const at = l.items.findIndex((r) => rowKey(r.source) === key);
  if (at >= 0) return { ...l, items: l.items.map((r, i) => (i === at ? { ...r, quantity: r.quantity + add } : r)) };
  return { ...l, items: [...l.items, { source, quantity: add }] };
}

const isCoinItem = (s) => s?.system?.stackGroup === "coins" || s?.system?.category === "coin";
const isLootable = (s) => LOOTABLE_ITEM_TYPES.includes(s?.type) && !isCoinItem(s);

/**
 * A loot row from a drop event's data (`{ type, uuid }`), or null (never throws) for anything that is not a
 * lootable item: an Actor or folder, a missing uuid, a coin item (the coins fields pay coins), a non-lootable
 * type, or a uuid that does not resolve. `resolve(uuid)` is `fromUuid`; the source is its plain object.
 */
export async function lootRowFromDrop(data, resolve) {
  try {
    if (!data || data.type !== "Item" || typeof data.uuid !== "string" || !data.uuid) return null;
    const doc = await resolve(data.uuid);
    if (!doc) return null;
    const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
    if (!isLootable(obj)) return null;
    delete obj._id;
    return { source: { ...obj, uuid: data.uuid }, quantity: 1 };
  } catch {
    return null;
  }
}

/**
 * The Loot fieldset: drop zone, one row per item (quantity input, remove button), four coin inputs and the
 * "also pay NPC gear" checkbox. `labels`: title, dropHint, quantity, remove, coins { pp, gp, sp, cp }, includeGear.
 */
export function lootSectionHtml({ loot, labels = {}, prefix = "" } = {}) {
  const l = normalizeLoot(loot);
  const { title = "Loot", dropHint = "Drop items here", quantity = "Quantity", remove = "Remove", coins = {}, includeGear = "Also pay the NPCs' own gear" } = labels;
  const rows = l.items
    .map(
      (r, i) =>
        `<li data-loot-index="${i}"><span class="pf2edc-loot-name">${esc(r.source.name)}</span>` +
        `<input type="number" min="1" step="1" name="${esc(prefix)}lootQty${i}" value="${r.quantity}" aria-label="${esc(quantity)}" />` +
        `<button type="button" class="pf2edc-loot-remove" data-loot-index="${i}">${esc(remove)}</button></li>`,
    )
    .join("");
  const coinInputs = COIN_KEYS.map(
    (k) => `<label>${esc(coins[k] ?? k)} <input type="number" min="0" step="1" name="${esc(prefix)}loot${k[0].toUpperCase()}${k.slice(1)}" value="${l.coins[k]}" /></label>`,
  ).join("");
  return (
    `<fieldset class="pf2edc-loot"${prefix ? ` data-loot-prefix="${esc(prefix)}"` : ""}><legend>${esc(title)}</legend>` +
    `<div class="pf2edc-loot-drop">${esc(dropHint)}</div><ul class="pf2edc-loot-items">${rows}</ul>` +
    `<div class="pf2edc-loot-coins">${coinInputs}</div>` +
    `<label><input type="checkbox" name="${esc(prefix)}lootIncludeGear"${l.includeNpcGear ? " checked" : ""} /> ${esc(includeGear)}</label></fieldset>`
  );
}

/** The class a drop zone carries while a drag is over any part of it. */
export const LOOT_DRAGOVER_CLASS = "pf2edc-loot-dragover";

/**
 * #1562: makes the whole Loot fieldset the drop zone, not only its "Drop items here" strip (live check: a drop on
 * the list, a coin field or the fieldset itself was silently ignored). One listener set on `zone` handles drops on
 * every descendant by bubbling, so nothing fires twice; `dragover`/`dragenter` are accepted so the browser allows the
 * drop and an input never inserts the dragged text; the zone is highlighted while a drag is over any part of it.
 * `onDrop(event)` is called once per drop; a throwing handler is swallowed (logged) and the highlight is still
 * cleared. Attaching twice to the same element is a no-op.
 */
export function wireLootDropZone(zone, onDrop) {
  if (!zone || zone.dataset?.lootDropWired === "1") return;
  if (zone.dataset) zone.dataset.lootDropWired = "1";
  const accept = (ev) => {
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    zone.classList.add(LOOT_DRAGOVER_CLASS);
  };
  zone.addEventListener("dragenter", accept);
  zone.addEventListener("dragover", accept);
  zone.addEventListener("dragleave", (ev) => {
    // Moving between two children of the zone fires a dragleave too: keep the highlight while still inside it.
    if (ev.relatedTarget && zone.contains(ev.relatedTarget)) return;
    zone.classList.remove(LOOT_DRAGOVER_CLASS);
  });
  zone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    zone.classList.remove(LOOT_DRAGOVER_CLASS);
    try {
      const result = onDrop(ev);
      if (result && typeof result.catch === "function") result.catch((err) => console.warn("pf2e-dungeon-crawl | #1562: loot drop failed:", err?.message ?? err));
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | #1562: loot drop failed:", err?.message ?? err);
    }
  });
}

/** The loot record from the dialog's form: coin inputs and the checkbox from `root`, item rows from `items`
 * (the dialog's in-memory rows, whose quantities are read from their inputs when present). #2208: `prefix` selects one
 * of several Loot sections sharing a form (default "": the names are unchanged). */
export function readLootFromForm(root, items = [], prefix = "") {
  const coins = Object.fromEntries(
    COIN_KEYS.map((k) => [k, root?.querySelector?.(`[name="${prefix}loot${k[0].toUpperCase()}${k.slice(1)}"]`)?.value]),
  );
  const rows = (Array.isArray(items) ? items : []).map((r, i) => {
    const q = root?.querySelector?.(`[name="${prefix}lootQty${i}"]`)?.value;
    return { ...r, quantity: q === undefined ? r.quantity : q };
  });
  return normalizeLoot({
    items: rows,
    coins,
    includeNpcGear: root?.querySelector?.(`[name="${prefix}lootIncludeGear"]`)?.checked === true,
  });
}

/** What the payout adds: item data (quantity set, `_id` removed; coin and non-lootable items dropped) and the
 * non-zero coin totals. Does not mutate its input. */
export function payoutFromLoot(loot) {
  const l = normalizeLoot(loot);
  const itemDataList = l.items
    .filter((r) => isLootable(r.source))
    .map((r) => {
      const { _id, ...rest } = r.source;
      return { ...rest, system: { ...(rest.system ?? {}), quantity: r.quantity } };
    });
  const totals = Object.fromEntries(COIN_KEYS.filter((k) => l.coins[k] > 0).map((k) => [k, l.coins[k]]));
  return { itemDataList, totals };
}

const isPlain = (t) => !!t && typeof t === "object" && !Array.isArray(t);

/** #2208: the normalized list stored at `forces.<forceId>.loot` (empty when absent or junk). */
export function forceLootOf(forces, forceId) {
  if (!isPlain(forces) || !Object.hasOwn(forces, forceId)) return normalizeLoot(undefined);
  const entry = forces[forceId];
  return normalizeLoot(isPlain(entry) ? entry.loot : undefined);
}

/**
 * #2208: a clone of `forces` with `forceId`'s list set, or its `loot` key deleted when the list is empty. A missing force
 * entry, `party` and a malformed table come back as the same object (nothing to write). Never mutates its input.
 */
export function withForceLoot(forces, forceId, loot) {
  if (!isPlain(forces) || forceId === "party" || !Object.hasOwn(forces, forceId) || !isPlain(forces[forceId])) return forces;
  const next = structuredClone(forces);
  const l = normalizeLoot(loot);
  if (isEmptyLoot(l)) delete next[forceId].loot;
  else next[forceId].loot = l;
  return next;
}

/**
 * #2208: wires one force card's Loot section (a `fieldset[data-force]` holding `.pf2edc-force-loot-host`): the whole box is a drop zone, Remove drops a row, a quantity edit keeps the
 * in-memory rows current. `opts`: labels (lootSectionHtml labels), itemsByForce (force id -> the dropped rows, shared with
 * readForcesFromForm), resolve (fromUuid), getDropData (the drag event's `{ type, uuid }`), warn (an ignored drop),
 * onChange (after a re-render).
 */
export function wireForceLoot(fs, opts) {
  const id = fs.dataset.force;
  const prefix = `force-${id}-`;
  const host = fs.querySelector(".pf2edc-force-loot-host");
  const box = host?.querySelector(".pf2edc-loot");
  if (!box) return;
  const current = () => readLootFromForm(fs, opts.itemsByForce[id] ?? [], prefix);
  wireLootDropZone(box, async (ev) => {
    const row = await lootRowFromDrop(opts.getDropData(ev), opts.resolve);
    if (!row) {
      opts.warn?.();
      return;
    }
    renderForceLootSection(fs, addLootItem(current(), row.source, 1), opts);
  });
  host.querySelectorAll(".pf2edc-loot-remove").forEach((b) =>
    b.addEventListener("click", () => {
      const cur = current();
      const at = Number(b.dataset.lootIndex);
      renderForceLootSection(fs, { ...cur, items: cur.items.filter((_, i) => i !== at) }, opts);
    }),
  );
  host.querySelectorAll(`input[name^="${prefix}lootQty"]`).forEach((el) =>
    el.addEventListener("change", () => {
      opts.itemsByForce[id] = current().items;
    }),
  );
}

/** #2208: re-renders one force card's Loot section (and only it) from `loot`, then wires it. */
export function renderForceLootSection(fs, loot, opts) {
  const id = fs.dataset.force;
  const l = normalizeLoot(loot);
  opts.itemsByForce[id] = l.items;
  fs.querySelector(".pf2edc-force-loot-host").innerHTML = lootSectionHtml({ loot: l, labels: opts.labels, prefix: `force-${id}-` });
  wireForceLoot(fs, opts);
  opts.onChange?.(fs);
}
