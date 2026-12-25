import { describe, it, expect } from "vitest";
import { siteContacts, siteLinks, intlPhone, telHref } from "../../docs/.vitepress/contacts.js";

const collaborators = [{ phonenumber: "600 000 000", social: ["p@x.org"] }];
const config = { info: { social: ["https://tiktok.com/@a.b", "948 123 456", "mailto:info@x.org"], collaborators } };

describe("contacts", () => {
  it("prefers the general list", () => {
    expect(siteContacts(config)).toEqual({ phone: "948 123 456", email: "info@x.org" });
  });
  it("falls back to the collaborators", () => {
    expect(siteContacts({ info: { collaborators } })).toEqual({ phone: "600 000 000", email: "p@x.org" });
    expect(siteContacts({})).toEqual({ phone: "", email: "" });
  });
  it("keeps only links as networks", () => {
    expect(siteLinks(config)).toEqual(["https://tiktok.com/@a.b"]);
  });
  it("adds the prefix once", () => {
    expect(telHref("948 123 456")).toBe("tel:+34948123456");
    expect(telHref("+34 948 123 456")).toBe("tel:+34948123456");
    expect(intlPhone("")).toBe("");
  });
});
