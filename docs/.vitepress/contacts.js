// Phones, e-mails and links of a site. `info.social` is the site's general contact list
// (phone, e-mail, social networks...); collaborators are the fallback.
// Pure logic: shared by the build and the browser components.

const PHONE = /^\+?[\d\s().-]{6,}$/;
const EMAIL = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

const clean = (value, scheme) => String(value ?? "").trim().replace(scheme, "").trim();

/** The phone number in `value`, or "" if it is something else. */
export function asPhone(value) {
  const s = clean(value, /^tel:/i);
  return PHONE.test(s) && s.replace(/\D/g, "").length >= 6 ? s : "";
}

/** The e-mail address in `value`, or "" if it is something else. */
export function asEmail(value) {
  const s = clean(value, /^mailto:/i);
  return EMAIL.test(s) ? s : "";
}

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);
const first = (values, parse) => values.map(parse).find(Boolean) || "";

/** First phone and e-mail of the general list, else of the collaborators ("" if none). */
export function siteContacts(config) {
  const collaborators = list(config?.info?.collaborators);
  const values = [...list(config?.info?.social), ...collaborators.flatMap((c) => [...list(c?.social), c?.phonenumber])];
  return { phone: first(values, asPhone), email: first(values, asEmail) };
}

/** The general list without phones and e-mails: social networks and other links. */
export function siteLinks(config) {
  return list(config?.info?.social).filter((v) => v && !asPhone(v) && !asEmail(v));
}

/** International form of a number; 9 digits without prefix are taken as Spanish. */
export function intlPhone(value) {
  const s = String(value ?? "").replace(/[^\d+]/g, "");
  if (s.startsWith("+")) return s;
  if (s.startsWith("00")) return `+${s.slice(2)}`;
  return s.length === 9 ? `+34${s}` : s;
}

export const telHref = (value) => `tel:${intlPhone(value)}`;
