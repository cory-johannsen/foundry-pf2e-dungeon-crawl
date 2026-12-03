/**
 * #1222: the creature search dialog behind a force's "Pick creature…" button.
 * Searches the creature compendia through `api.findCreatures` and resolves to
 * the chosen entry `{ pack, id, name, level }` or null. The search/format
 * helpers are pure and unit-tested; the DialogV2 wrapper (pickCreature) is
 * covered by live verification.
 */
import { seatDialog } from "./agent-seat.mjs"; // #1269
import { traitFieldHtml, wireTraitPickerButtons, readTraitField } from "./trait-picker.mjs";

/** Result rows shown at most; more matches ask the GM to refine the search. */
export const PICKER_MAX_RESULTS = 50;
const RARITIES = ["", "common", "uncommon", "rare", "unique"];

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const levelOrNull = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Search form values -> `api.findCreatures` arguments (`namePattern` is a RegExp source, so escaped). */
export function buildSearchArgs({ name = "", minLevel = null, maxLevel = null, traits = [], rarity = "" } = {}) {
  const trimmed = String(name ?? "").trim();
  return {
    namePattern: trimmed ? escapeRegex(trimmed) : null,
    minLevel: levelOrNull(minLevel),
    maxLevel: levelOrNull(maxLevel),
    traits: traits ?? [],
    rarity: RARITIES.includes(rarity) && rarity ? rarity : null,
  };
}

/**
 * Run the search. Results are sorted by level then name and capped at
 * PICKER_MAX_RESULTS. A thrown findCreatures notifies and reports `failed`
 * without changing anything else (the caller leaves the pin list alone).
 */
export async function searchCreatures(api, criteria) {
  let found;
  try {
    found = await api.findCreatures(buildSearchArgs(criteria));
  } catch (err) {
    console.error("pf2e-dungeon-crawl | creature search failed", err);
    ui.notifications.error(game.i18n.localize("PF2EDC.Encounter.PinSearchFailed"));
    return { results: [], truncated: false, failed: true };
  }
  const sorted = [...(found ?? [])].sort((a, b) => a.level - b.level || String(a.name).localeCompare(String(b.name)));
  return { results: sorted.slice(0, PICKER_MAX_RESULTS), truncated: sorted.length > PICKER_MAX_RESULTS, failed: false };
}

/** The result list markup; labels are pre-localized by the caller. */
export function resultRowsHtml(results, { levelAbbrev = "Lv", noResults = "No creatures found.", refine = "Showing the first matches; refine your search.", truncated = false } = {}) {
  if (!results.length) return `<li class="pf2edc-picker-empty">${esc(noResults)}</li>`;
  const rows = results
    .map(
      (r, i) =>
        `<li><button type="button" class="pf2edc-picker-result" data-index="${i}">${esc(r.name)} <span>${esc(levelAbbrev)} ${r.level}</span> <span>${esc(r.rarity ?? "common")}</span></button></li>`,
    )
    .join("");
  return truncated ? `${rows}<li class="pf2edc-picker-more">${esc(refine)}</li>` : rows;
}

const L = (k) => game.i18n.localize(`PF2EDC.Encounter.${k}`);

/**
 * Open the picker. `traits` is the full trait list for the trait chooser.
 * Resolves to `{ pack, id, name, level }` or null when cancelled.
 */
export async function pickCreature({ api, traits = [], initial = {} } = {}) {
  let results = [];
  let selected = null;
  // #1269: never opens on the Agent seat (nothing is picked: null).
  return Promise.resolve(seatDialog({
    classes: ["pf2edc-encounter-dialog"],
    window: { title: L("PinSearchTitle"), resizable: true },
    position: { width: 480 },
    content: `<form>
      <div class="form-group"><label>${L("PinSearchName")}</label><input type="text" name="pickName" value="${esc(initial.name ?? "")}" /></div>
      <div class="form-group"><label>${L("PinSearchMinLevel")}</label><input type="number" step="1" name="pickMin" /></div>
      <div class="form-group"><label>${L("PinSearchMaxLevel")}</label><input type="number" step="1" name="pickMax" /></div>
      ${traitFieldHtml({ name: "pickTraits", label: L("ThemeLabel"), buttonLabel: L("ChooseTraitsButton"), selected: [] })}
      <div class="form-group"><label>${L("PinSearchRarity")}</label><select name="pickRarity">${RARITIES.map((r) => `<option value="${r}">${r || "—"}</option>`).join("")}</select></div>
      <button type="button" class="pf2edc-picker-search">${L("PinSearchButton")}</button>
      <ul class="pf2edc-picker-results"></ul></form>`,
    render: (_event, dialog) => {
      const root = dialog.element;
      wireTraitPickerButtons(root, traits);
      const list = root.querySelector(".pf2edc-picker-results");
      const addBtn = root.querySelector('button[data-action="add"]');
      if (addBtn) addBtn.disabled = true;
      const doSearch = async () => {
        const out = await searchCreatures(api, {
          name: root.querySelector('[name="pickName"]').value,
          minLevel: root.querySelector('[name="pickMin"]').value,
          maxLevel: root.querySelector('[name="pickMax"]').value,
          traits: readTraitField(root, "pickTraits"),
          rarity: root.querySelector('[name="pickRarity"]').value,
        });
        if (out.failed) return;
        results = out.results;
        selected = null;
        if (addBtn) addBtn.disabled = true;
        list.innerHTML = resultRowsHtml(results, {
          levelAbbrev: L("LevelAbbrev"),
          noResults: L("PinSearchNoResults"),
          refine: L("PinSearchRefine"),
          truncated: out.truncated,
        });
        list.querySelectorAll(".pf2edc-picker-result").forEach((b) =>
          b.addEventListener("click", () => {
            selected = results[Number(b.dataset.index)] ?? null;
            list.querySelectorAll(".pf2edc-picker-result").forEach((o) => o.classList.toggle("active", o === b));
            if (addBtn) addBtn.disabled = !selected;
          }),
        );
      };
      root.querySelector(".pf2edc-picker-search").addEventListener("click", doSearch);
      root.querySelector('[name="pickName"]').addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          doSearch();
        }
      });
    },
    buttons: [
      {
        action: "add",
        label: L("PinAddButton"),
        default: true,
        callback: () => (selected ? { pack: selected.pack, id: selected.id, name: selected.name, level: selected.level } : null),
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  }, { autoResult: null })).then((r) => (r && typeof r === "object" ? r : null));
}
