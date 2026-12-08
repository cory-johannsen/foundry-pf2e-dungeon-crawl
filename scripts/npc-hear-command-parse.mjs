// scripts/npc-hear-command-parse.mjs
// #1772: pure recognizer for the two "allies who hear and understand"
// abilities, Bellowing Command and Tactician of Cocytus. Matched by item name
// plus closed verified text, so a reworded ability is not guessed at. No
// imports: renderPlain is injected so the module never forms a cycle with
// npc-self-parse.

const norm = (text) => String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim();

const ENTRIES = [
  {
    name: "bellowing command",
    family: "hearCommandQuickened",
    params: { rangeFeet: 60, traitFilter: "ogre", restrictTo: ["step", "stride"] },
    verifiedText: [
      "each ogre ally who hears and understands this command becomes quickened until the end of that ally's next turn but can use the extra action only to step or stride.",
    ],
  },
  {
    name: "tactician of cocytus",
    family: "telepathicStride",
    params: { telepathic: true, traitFilter: "evil" },
    verifiedText: [
      "telepathically send a tactical repositioning to its allies",
      "all commanded or allied evil creatures in the range of its telepathy to immediately stride",
    ],
  },
];

/** `{ family, cost: 1, params }` or `null` when the item is not one of the two reviewed abilities as written. */
export function recognizeHearCommand(item, { renderPlain }) {
  const name = norm(item?.name);
  const entry = ENTRIES.find((e) => e.name === name);
  if (!entry) return null;
  const plain = norm(renderPlain(String(item?.system?.description?.value ?? "")));
  if (!entry.verifiedText.every((t) => plain.includes(t))) return null;
  return { family: entry.family, cost: 1, params: structuredClone(entry.params) };
}

/** `commands N ogre allies to hasten (...)` / `telepathically repositions N allies (free Stride)`. */
export function describeHearCommand(descriptor, { allyNames = [] } = {}) {
  const n = allyNames.length;
  const names = n ? `: ${allyNames.join(", ")}` : "";
  if (descriptor.family === "hearCommandQuickened") {
    return `commands ${n} ogre ${n === 1 ? "ally" : "allies"} to hasten (Quickened, Step or Stride only)${names}`;
  }
  return `telepathically repositions ${n} ${n === 1 ? "ally" : "allies"} (free Stride)${names}`;
}
