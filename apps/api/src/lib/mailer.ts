import { BRAND } from "@finance-tracker/shared";
import { createCircuitBreaker } from "./circuit-breaker.js";

const RESEND_EMAILS_URL = "https://api.resend.com/emails";

export interface PasswordResetMailer {
  sendPasswordResetEmail(input: {
    to: string;
    resetUrl: string;
    expiresMinutes: number;
  }): Promise<void>;
  sendOAuthOnlyRecoveryNotice(input: {
    to: string;
    loginUrl: string;
  }): Promise<void>;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderEmailShell(title: string, bodyHtml: string): string {
  return [
    "<!doctype html>",
    '<html lang="en"><body style="margin:0;padding:24px;background:#f6f5f1;color:#141413;font-family:Inter,Arial,sans-serif;line-height:1.5;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2dfd7;border-radius:8px;padding:24px;">',
    `<tr><td><p style="margin:0 0 16px;font-size:15px;font-weight:600;color:#141413;">${escapeHtml(BRAND.name)}</p>`,
    `<h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#141413;">${escapeHtml(title)}</h1>`,
    bodyHtml,
    "</td></tr></table></body></html>",
  ].join("");
}

/**
 * Zero-dependency transactional mailer using Resend's HTTPS API and Node 22 native
 * fetch with a 10s timeout and circuit breaker (zero tracking pixels/images).
 */
export function createResendMailer(config: {
  apiKey: string;
  from: string;
  now?: () => number;
  fetchFn?: typeof fetch;
}): PasswordResetMailer {
  const breaker = createCircuitBreaker({
    failureThreshold: 5,
    resetTimeoutMs: 30_000,
    now: config.now,
  });
  const fetchImpl = config.fetchFn ?? fetch;

  async function sendEmail(payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<void> {
    await breaker.execute(async () => {
      const response = await fetchImpl(RESEND_EMAILS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: config.from,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        throw new Error(`Resend API returned HTTP ${response.status}`);
      }
    });
  }

  return {
    async sendPasswordResetEmail({ to, resetUrl, expiresMinutes }) {
      const safeUrl = escapeHtml(resetUrl);
      const subject = `Reset your ${BRAND.name} password`;
      const text = [
        `Reset your ${BRAND.name} password`,
        "",
        `Use the link below to choose a new password. This link works once and expires in ${expiresMinutes} minutes:`,
        resetUrl,
        "",
        "For your protection, resetting your password signs out all active sessions. If you have two-factor authentication turned on, it stays active.",
        "",
        `If you did not request a password reset, you can ignore this email.`,
      ].join("\n");

      const html = renderEmailShell(
        "Reset your password",
        [
          `<p style="margin:0 0 16px;font-size:14px;color:#525252;">Use the button below to choose a new password. This link works once and expires in ${expiresMinutes} minutes.</p>`,
          `<p style="margin:0 0 16px;"><a href="${safeUrl}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:500;padding:10px 18px;border-radius:6px;">Set a new password</a></p>`,
          `<p style="margin:0 0 12px;font-size:13px;color:#525252;">Resetting your password signs out all active sessions. If you have two-factor authentication enabled, it remains active on your next sign-in.</p>`,
          `<p style="margin:0 0 8px;font-size:12px;color:#6b7280;word-break:break-all;">Or paste this link into your browser: ${safeUrl}</p>`,
          `<p style="margin:12px 0 0;font-size:12px;color:#6b7280;">If you did not ask for this, you can safely ignore this message.</p>`,
        ].join(""),
      );

      await sendEmail({ to, subject, text, html });
    },

    async sendOAuthOnlyRecoveryNotice({ to, loginUrl }) {
      const safeUrl = escapeHtml(loginUrl);
      const subject = `Sign in to ${BRAND.name} with Google`;
      const text = [
        `A password reset was requested for your ${BRAND.name} email address.`,
        "",
        `This account uses Google Sign-In and does not have a ${BRAND.name} password to reset.`,
        `Sign in with Google here: ${loginUrl}`,
        "",
        "If you did not request this, you can safely ignore this message.",
      ].join("\n");

      const html = renderEmailShell(
        "Your account uses Google Sign-In",
        [
          `<p style="margin:0 0 16px;font-size:14px;color:#525252;">Someone requested a password reset for this email address, but your ${escapeHtml(BRAND.name)} account signs in with Google and has no separate password.</p>`,
          `<p style="margin:0 0 16px;"><a href="${safeUrl}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:500;padding:10px 18px;border-radius:6px;">Go to sign in</a></p>`,
          `<p style="margin:0;font-size:12px;color:#6b7280;">If you did not request this, you can safely ignore this message.</p>`,
        ].join(""),
      );

      await sendEmail({ to, subject, text, html });
    },
  };
}
