import { createHmac, randomBytes } from "node:crypto";
import { constantTimeEqual } from "./crypto.js";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      const index = (value >>> (bits - 5)) & 31;
      output += BASE32_ALPHABET[index] ?? "";
      bits -= 5;
    }
  }

  if (bits > 0) {
    const index = (value << (5 - bits)) & 31;
    output += BASE32_ALPHABET[index] ?? "";
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const normalized = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of normalized) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error("Invalid Base32 character in TOTP secret");
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(randomBytes(byteLength));
}

export function buildOtpauthUri(options: {
  secret: string;
  accountName: string;
  issuer: string;
}): string {
  const label = encodeURIComponent(`${options.issuer}:${options.accountName}`);
  const params = new URLSearchParams({
    secret: options.secret,
    issuer: options.issuer,
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function generateTotpCode(
  secret: string,
  timeMs: number = Date.now(),
  stepSeconds = 30,
  digits = 6,
): string {
  const key = base32Decode(secret);
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac("sha1", key).update(counterBuf).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const b0 = (digest[offset] ?? 0) & 0x7f;
  const b1 = digest[offset + 1] ?? 0;
  const b2 = digest[offset + 2] ?? 0;
  const b3 = digest[offset + 3] ?? 0;
  const binaryCode = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3;
  const mod = 10 ** digits;

  return String(binaryCode % mod).padStart(digits, "0");
}

export function matchTotpStep(
  secret: string,
  code: string,
  options: { nowMs?: number; window?: number; stepSeconds?: number } = {},
): number | null {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) {
    return null;
  }

  const nowMs = options.nowMs ?? Date.now();
  const window = options.window ?? 1;
  const stepSeconds = options.stepSeconds ?? 30;
  let matchedStep: number | null = null;

  for (let delta = -window; delta <= window; delta += 1) {
    const stepTimeMs = nowMs + delta * stepSeconds * 1000;
    const candidate = generateTotpCode(secret, stepTimeMs, stepSeconds, 6);
    if (constantTimeEqual(candidate, trimmed)) {
      matchedStep = Math.floor(stepTimeMs / 1000 / stepSeconds);
    }
  }

  return matchedStep;
}

export function verifyTotpCode(
  secret: string,
  code: string,
  options: { nowMs?: number; window?: number; stepSeconds?: number } = {},
): boolean {
  return matchTotpStep(secret, code, options) !== null;
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = randomBytes(10);
    let raw = "";
    for (const byte of bytes) {
      raw += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length] ?? "A";
    }
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashRecoveryCode(code: string, key: Buffer): string {
  return createHmac("sha256", key)
    .update(normalizeRecoveryCode(code), "utf8")
    .digest("hex");
}
