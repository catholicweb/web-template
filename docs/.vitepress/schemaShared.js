// Small pieces shared by seo.js (JSON-LD of each page) and eventsFeed.js (events.jsonld), kept apart so
// that neither imports the other. Pure module (no I/O).

// Calendar event type id -> Wikidata item published as additionalType.
export const TYPE_URIS = {
  mass: "http://www.wikidata.org/entity/Q132612",
  adoration: "http://www.wikidata.org/entity/Q1059575",
  confessions: "http://www.wikidata.org/entity/Q14955083",
  funeral: "http://www.wikidata.org/entity/Q7361870",
};

/**
 * Free-text address ("Calle Mayor 3, 31001 Pamplona, Navarra, España") -> schema.org PostalAddress.
 * Only what can be told safely is split: the part that starts with a 5-digit postal code gives
 * postalCode + addressLocality, what comes before it is the street, what follows is the region.
 * Anything else stays whole in streetAddress.
 */
export function postalAddress(address, country = "ES") {
  const text = String(address ?? "").trim();
  if (!text) return undefined;
  const node = { "@type": "PostalAddress", addressCountry: String(country || "ES").toUpperCase() };
  const parts = text.split(",").map((s) => s.trim()).filter(Boolean);
  if (/^(españa|spain|espagne)$/i.test(parts.at(-1) ?? "")) parts.pop();
  const i = parts.findIndex((p) => /^\d{5}(\s|$)/.test(p));
  if (i < 0) return { ...node, streetAddress: text };
  const [, postalCode, locality] = /^(\d{5})\s*(.*)$/.exec(parts[i]);
  return {
    ...node,
    streetAddress: parts.slice(0, i).join(", ") || undefined,
    postalCode,
    addressLocality: locality || undefined,
    addressRegion: parts[i + 1] || undefined,
  };
}
