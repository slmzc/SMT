import { describe, expect, it } from "vitest";
import { keepsScroll, softFormHref, softHref } from "../src/lib/soft-nav";

const NOW = "https://smia.example/wallets?chain=base";

describe("softHref", () => {
  it("takes over internal links, keeping path, query and hash", () => {
    expect(softHref({ href: "/tokens?page=2#top" }, NOW)).toBe("/tokens?page=2#top");
    expect(softHref({ href: "https://smia.example/wallets?chain=bnb" }, NOW)).toBe("/wallets?chain=bnb");
  });
  it("leaves alone: other sites, new tabs, downloads, marked links, API/login, and a repeat of this page", () => {
    expect(softHref({ href: "https://elsewhere.example/x" }, NOW)).toBeNull();
    expect(softHref({ href: "/tokens", target: "_blank" }, NOW)).toBeNull();
    expect(softHref({ href: "/export.csv", download: true }, NOW)).toBeNull();
    expect(softHref({ href: "/tokens", marked: true }, NOW)).toBeNull();
    expect(softHref({ href: "/api/health" }, NOW)).toBeNull();
    expect(softHref({ href: "/login" }, NOW)).toBeNull();
    expect(softHref({ href: "/wallets?chain=base#notes" }, NOW)).toBeNull();
  });
  it("keeps full loads between two different Explore addresses", () => {
    const here = "https://smia.example/explore?q=0xaaa";
    expect(softHref({ href: "/explore?q=0xbbb" }, here)).toBeNull();
    expect(softHref({ href: "/explore?q=0xaaa&chain=base" }, here)).toBe("/explore?q=0xaaa&chain=base");
    expect(softHref({ href: "/explore?q=0xbbb" }, NOW)).toBe("/explore?q=0xbbb");
  });
});

describe("softFormHref", () => {
  it("turns a GET filter form into the address it would open", () => {
    expect(softFormHref({ action: "https://smia.example/wallets", method: "get" }, [["q", "abc"], ["chain", "base"]], NOW)).toBe("/wallets?q=abc&chain=base");
    expect(softFormHref({ action: "https://smia.example/search", method: "GET" }, [["q", "RIO"]], NOW)).toBe("/search?q=RIO");
  });
  it("ignores POST forms, opted-out forms and file fields", () => {
    expect(softFormHref({ action: "/x", method: "post" }, [], NOW)).toBeNull();
    expect(softFormHref({ action: "/x", method: "get", marked: true }, [], NOW)).toBeNull();
    expect(softFormHref({ action: "https://smia.example/wallets", method: "get" }, [["q", "a"], ["f", {}]], NOW)).toBe("/wallets?q=a");
  });
});

describe("keepsScroll", () => {
  it("is true only for a move within the same page", () => {
    expect(keepsScroll("/wallets?chain=bnb", NOW)).toBe(true);
    expect(keepsScroll("/tokens", NOW)).toBe(false);
  });
});
