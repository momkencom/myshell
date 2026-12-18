import { describe, expect, it } from "vitest";
import { isPublicAddress, validateResolvedAddresses } from "./proxy-transport.js";

describe("direct proxy DNS destination validation", () => {
  it("allows globally routable IPv4 and IPv6 addresses", () => {
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    expect(isPublicAddress("2001:4860:4860::8888")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
  });

  it("rejects private, loopback, link-local, shared and special-use IPv4 ranges", () => {
    for (const address of [
      "0.0.0.1", "10.0.0.1", "100.64.0.1", "127.0.0.1",
      "169.254.1.1", "172.16.0.1", "192.0.0.1", "192.0.2.1",
      "192.168.1.1", "192.88.99.1", "192.175.48.1", "198.18.0.1",
      "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1",
    ]) expect(isPublicAddress(address), address).toBe(false);
  });

  it("rejects non-global, mapped, documentation and transition IPv6 ranges", () => {
    for (const address of [
      "::", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1",
      "ff02::1", "2001:db8::1", "2001:0:1::1", "2002:7f00:1::", "3fff::1",
    ]) expect(isPublicAddress(address), address).toBe(false);
  });

  it("fails closed when any DNS answer is private, even if another answer is public", () => {
    expect(validateResolvedAddresses([
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.8", family: 4 },
    ])).toBe(false);
    expect(validateResolvedAddresses([{ address: "93.184.216.34", family: 4 }])).toBe(true);
    expect(validateResolvedAddresses([])).toBe(false);
  });
});
