import {
  createHash,
  createPublicKey,
  randomBytes,
  verify as cryptoVerify,
  type JsonWebKey,
} from "node:crypto";
import { createCircuitBreaker } from "./circuit-breaker.js";
import { constantTimeEqual } from "./crypto.js";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;

export interface GoogleVerifiedProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
}

export interface GoogleOAuthVerifier {
  exchangeCodeAndVerify(input: {
    code: string;
    codeVerifier: string;
    expectedNonce: string;
  }): Promise<GoogleVerifiedProfile>;
}

export interface GoogleOAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  verifier?: GoogleOAuthVerifier;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier, "utf8")
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function generateOAuthState(): string {
  return randomBytes(24).toString("base64url");
}

export function generateOAuthNonce(): string {
  return randomBytes(24).toString("base64url");
}

export function buildGoogleAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  loginHint?: string;
  maxAgeSeconds?: number;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: "openid email",
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  if (input.loginHint) {
    params.set("login_hint", input.loginHint);
  }
  if (input.maxAgeSeconds !== undefined) {
    params.set("max_age", String(input.maxAgeSeconds));
  }
  return `${GOOGLE_AUTHORIZE_URL}?${params.toString()}`;
}

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface GoogleJwksResponse {
  keys?: GoogleJwk[];
}

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
  typ?: unknown;
}

interface GoogleIdTokenPayload {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  nonce?: unknown;
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const raw = Buffer.from(segment, "base64url").toString("utf8");
  return JSON.parse(raw) as T;
}

export function createDefaultGoogleOAuthVerifier(config: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  now?: () => number;
}): GoogleOAuthVerifier {
  const nowFn = config.now ?? Date.now;
  const tokenBreaker = createCircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 30_000,
    now: nowFn,
  });
  const jwksBreaker = createCircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 30_000,
    now: nowFn,
  });
  let cachedKeys: GoogleJwk[] = [];
  let cacheExpiresAt = 0;

  async function fetchGoogleJwks(forceRefresh: boolean): Promise<GoogleJwk[]> {
    const nowMs = nowFn();
    if (!forceRefresh && cachedKeys.length > 0 && nowMs < cacheExpiresAt) {
      return cachedKeys;
    }

    return jwksBreaker.execute(async () => {
      const res = await fetch(GOOGLE_JWKS_URL, {
        method: "GET",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        throw new Error("Could not fetch Google signing keys");
      }
      const body = (await res.json()) as GoogleJwksResponse;
      if (!Array.isArray(body.keys) || body.keys.length === 0) {
        throw new Error("Google signing keys response was empty");
      }
      cachedKeys = body.keys;
      cacheExpiresAt = nowMs + JWKS_CACHE_TTL_MS;
      return cachedKeys;
    });
  }

  return {
    async exchangeCodeAndVerify(input): Promise<GoogleVerifiedProfile> {
      const formBody = new URLSearchParams({
        code: input.code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
        code_verifier: input.codeVerifier,
      });

      const tokenRes = await tokenBreaker.execute(async () => {
        const res = await fetch(GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formBody.toString(),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          throw new Error("Google token exchange failed");
        }
        return res;
      });

      const tokenJson = (await tokenRes.json()) as { id_token?: unknown };
      const idToken =
        typeof tokenJson.id_token === "string" ? tokenJson.id_token : "";
      const parts = idToken.split(".");
      if (parts.length !== 3) {
        throw new Error("Invalid Google ID token format");
      }

      const [headerB64, payloadB64, signatureB64] = parts;
      if (!headerB64 || !payloadB64 || !signatureB64) {
        throw new Error("Incomplete Google ID token");
      }

      const header = decodeBase64UrlJson<JwtHeader>(headerB64);
      if (header.alg !== "RS256" || typeof header.kid !== "string") {
        throw new Error("Unsupported Google ID token algorithm");
      }

      let keys = await fetchGoogleJwks(false);
      let jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
      if (!jwk) {
        keys = await fetchGoogleJwks(true);
        jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
      }
      if (!jwk) {
        throw new Error("Google signing key not found");
      }

      const publicKey = createPublicKey({ key: jwk, format: "jwk" });
      const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
      const signature = Buffer.from(signatureB64, "base64url");
      const signatureValid = cryptoVerify(
        "RSA-SHA256",
        signingInput,
        publicKey,
        signature,
      );
      if (!signatureValid) {
        throw new Error("Google ID token signature verification failed");
      }

      const payload = decodeBase64UrlJson<GoogleIdTokenPayload>(payloadB64);
      const nowSeconds = Math.floor(nowFn() / 1000);

      if (typeof payload.iss !== "string" || !GOOGLE_ISSUERS.has(payload.iss)) {
        throw new Error("Invalid Google ID token issuer");
      }
      if (payload.aud !== config.clientId) {
        throw new Error("Invalid Google ID token audience");
      }
      if (
        typeof payload.exp !== "number" ||
        payload.exp + CLOCK_SKEW_SECONDS <= nowSeconds
      ) {
        throw new Error("Google ID token has expired");
      }
      if (
        typeof payload.nonce !== "string" ||
        !constantTimeEqual(payload.nonce, input.expectedNonce)
      ) {
        throw new Error("Google ID token nonce mismatch");
      }
      if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
        throw new Error("Google ID token missing subject");
      }
      if (
        typeof payload.email !== "string" ||
        payload.email.trim().length === 0
      ) {
        throw new Error("Google ID token missing email");
      }

      return {
        sub: payload.sub.trim(),
        email: payload.email.trim().toLowerCase(),
        emailVerified: payload.email_verified === true,
      };
    },
  };
}
