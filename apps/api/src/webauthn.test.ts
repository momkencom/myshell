import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  coseKeyToSpkiPem,
  parseAuthenticatorData,
  resolveWebAuthnRpFromRequest,
  verifyAssertionSignature,
  verifyClientDataJson,
  verifyRpIdHash,
} from "./auth/webauthn.js";

function encodeCborSimple(bytes: Buffer): Buffer {
  // Helper for tests only — builds a minimal CBOR map for an ES256 COSE key
  return bytes;
}

function buildEs256CoseKeyBuffer(x: Buffer, y: Buffer): Buffer {
  // Map of 5 entries: {1: 2, 3: -7, -1: 1, -2: x(32), -3: y(32)}
  return encodeCborSimple(
    Buffer.concat([
      Buffer.from([0xa5]), // map(5)
      Buffer.from([0x01, 0x02]), // 1: 2 (EC2)
      Buffer.from([0x03, 0x26]), // 3: -7 (ES256)
      Buffer.from([0x20, 0x01]), // -1: 1 (P-256)
      Buffer.from([0x21, 0x58, 0x20]), // -2: bytes(32)
      x,
      Buffer.from([0x22, 0x58, 0x20]), // -3: bytes(32)
      y,
    ]),
  );
}

describe("WebAuthn native crypto helpers", () => {
  it("parses attested authenticatorData and converts ES256 COSE key to SPKI PEM", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const x = Buffer.from(jwk.x!, "base64url");
    const y = Buffer.from(jwk.y!, "base64url");
    const coseBuf = buildEs256CoseKeyBuffer(x, y);

    const rpId = "myshell.example.com";
    const rpIdHash = createHash("sha256").update(rpId).digest();
    const flags = Buffer.from([0x41]); // UP + AT
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(3, 0);
    const aaguid = Buffer.alloc(16, 0xaa);
    const credId = Buffer.from("cred-test-001", "utf8");
    const credLen = Buffer.alloc(2);
    credLen.writeUInt16BE(credId.length, 0);

    const authData = Buffer.concat([rpIdHash, flags, signCount, aaguid, credLen, credId, coseBuf]);
    const parsed = parseAuthenticatorData(authData);

    expect(parsed.userPresent).toBe(true);
    expect(parsed.attestedCredentialIncluded).toBe(true);
    expect(parsed.signCount).toBe(3);
    expect(parsed.credentialId?.toString("utf8")).toBe("cred-test-001");
    expect(verifyRpIdHash(parsed.rpIdHash, rpId)).toBe(true);
    expect(verifyRpIdHash(parsed.rpIdHash, "other.example.com")).toBe(false);

    const { spkiPem, algorithm } = coseKeyToSpkiPem(parsed.cosePublicKey!);
    expect(algorithm).toBe(-7);
    expect(spkiPem).toContain("BEGIN PUBLIC KEY");

    // Sign an assertion and verify it
    const clientDataBytes = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: "challenge-abc",
        origin: `https://${rpId}`,
      }),
    );
    const assertionAuthData = Buffer.concat([rpIdHash, Buffer.from([0x01]), signCount]);
    const signedData = Buffer.concat([
      assertionAuthData,
      createHash("sha256").update(clientDataBytes).digest(),
    ]);
    const signer = createSign("sha256");
    signer.update(signedData);
    signer.end();
    const sig = signer.sign({ key: privateKey, dsaEncoding: "der" });

    expect(
      verifyAssertionSignature({
        spkiPem,
        algorithm,
        authenticatorData: assertionAuthData,
        clientDataBytes,
        signature: sig,
      }),
    ).toBe(true);

    expect(
      verifyAssertionSignature({
        spkiPem,
        algorithm,
        authenticatorData: assertionAuthData,
        clientDataBytes: Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: "tampered", origin: `https://${rpId}` })),
        signature: sig,
      }),
    ).toBe(false);
  });

  it("strictly validates clientDataJSON type, challenge, and origin", () => {
    const valid = Buffer.from(
      JSON.stringify({
        type: "webauthn.create",
        challenge: "xyz-123",
        origin: "https://app.example.com",
      }),
    );
    expect(verifyClientDataJson(valid, "webauthn.create", "xyz-123", "https://app.example.com")).toEqual({
      ok: true,
    });
    expect(verifyClientDataJson(valid, "webauthn.get", "xyz-123", "https://app.example.com").ok).toBe(false);
    expect(verifyClientDataJson(valid, "webauthn.create", "wrong", "https://app.example.com").ok).toBe(false);
    expect(verifyClientDataJson(valid, "webauthn.create", "xyz-123", "https://evil.example.com").ok).toBe(false);
  });

  it("derives RP ID cleanly from host headers", () => {
    const rp = resolveWebAuthnRpFromRequest({
      hostHeader: "demo.example.com:3000, proxy.internal",
      protocol: "https",
      originHeader: "https://demo.example.com",
    });
    expect(rp).toEqual({
      rpId: "demo.example.com",
      origin: "https://demo.example.com",
    });
  });
});
