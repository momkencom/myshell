import { describe, expect, it } from "vitest";
import { validateSshHost, validateSshUsername } from "./ssh.service.js";

describe("SSH connection validation", () => {
  it("accepts DNS names and bracketed IPv6 hosts", () => {
    expect(validateSshHost("server.example.com")).toBe(true);
    expect(validateSshHost("[2001:db8::1]")).toBe(true);
  });

  it("rejects control characters and malformed hosts", () => {
    expect(validateSshHost("host name")).toBe(false);
    expect(validateSshHost("host\r\nname")).toBe(false);
    expect(validateSshHost("bad host")).toBe(false);
  });

  it("validates SSH usernames", () => {
    expect(validateSshUsername("deploy.user")).toBe(true);
    expect(validateSshUsername("root user")).toBe(false);
  });
});
