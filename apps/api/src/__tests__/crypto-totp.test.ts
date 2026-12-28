import { describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  decryptSecret,
  deriveEncryptionKey,
  encryptSecret,
  hashSessionToken,
} from "../lib/crypto.js";
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpCode,
  hashRecoveryCode,
  verifyTotpCode,
} from "../lib/totp.js";

describe("crypto helpers", () => {
  it("encrypts and decrypts TOTP secrets with AES-256-GCM", () => {
    const key = deriveEncryptionKey("0123456789abcdef0123456789abcdef");
    const plaintext = "JBSWY3DPEHPK3PXP";
    const encrypted = encryptSecret(plaintext, key);

    expect(encrypted).not.toContain(plaintext);
    expect(decryptSecret(encrypted, key)).toBe(plaintext);
  });

  it("rejects tampered ciphertext", () => {
    const key = deriveEncryptionKey("0123456789abcdef0123456789abcdef");
    const encrypted = encryptSecret("JBSWY3DPEHPK3PXP", key);
    const parts = encrypted.split(":");
    const ciphertext = Buffer.from(parts[3] ?? "", "base64url");
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 0xff;
    parts[3] = ciphertext.toString("base64url");
    const tampered = parts.join(":");

    expect(() => decryptSecret(tampered, key)).toThrow();
  });

  it("hashes session tokens deterministically and compares in constant time", () => {
    const h1 = hashSessionToken("token-alpha");
    const h2 = hashSessionToken("token-alpha");
    expect(constantTimeEqual(h1, h2)).toBe(true);
    expect(constantTimeEqual(h1, hashSessionToken("token-beta"))).toBe(false);
    expect(constantTimeEqual("short", "much-longer-value")).toBe(false);
  });
});

describe("RFC 6238 TOTP & recovery codes", () => {
  it("round-trips Base32 encoding", () => {
    const raw = Buffer.from("12345678901234567890", "utf8");
    const encoded = base32Encode(raw);
    expect(base32Decode(encoded).equals(raw)).toBe(true);
  });

  it("matches RFC 6238 SHA1 test vector (truncated to 6 digits)", () => {
    // RFC 6238 Appendix B: secret "12345678901234567890", T=59s -> 94287082 -> 287082
    const secret = base32Encode(Buffer.from("12345678901234567890", "utf8"));
    expect(generateTotpCode(secret, 59_000)).toBe("287082");
    expect(verifyTotpCode(secret, "287082", { nowMs: 59_000 })).toBe(true);
    expect(verifyTotpCode(secret, "287082", { nowMs: 89_000, window: 1 })).toBe(
      true,
    );
    expect(verifyTotpCode(secret, "000000", { nowMs: 59_000 })).toBe(false);
  });

  it("normalizes hyphens and casing when hashing recovery codes", () => {
    const key = deriveEncryptionKey("0123456789abcdef0123456789abcdef");
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    const first = codes[0];
    expect(first).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(
      hashRecoveryCode(first ?? "", key),
    ).toBe(hashRecoveryCode((first ?? "").toLowerCase().replace("-", ""), key));
  });
});
