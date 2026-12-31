import { z } from "zod";

/**
 * ISO 4217 minor-unit decimal digits for supported currencies.
 * Currencies omitted from this table default to 2 decimal places.
 */
export const CURRENCY_MINOR_UNITS: Readonly<Record<string, number>> = {
  PHP: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  SGD: 2,
  AUD: 2,
  CAD: 2,
  HKD: 2,
  MYR: 2,
  THB: 2,
  IDR: 2,
  INR: 2,
  JPY: 0,
  KRW: 0,
  VND: 0,
  BHD: 3,
  KWD: 3,
  OMR: 3,
};

export const SUPPORTED_CURRENCIES = Object.keys(CURRENCY_MINOR_UNITS);

export const CurrencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Currency must be a valid 3-letter code (like PHP, USD, or JPY).");

export type CurrencyCode = z.infer<typeof CurrencyCodeSchema>;

export function getCurrencyMinorUnits(currency: string): number {
  const normalized = currency.trim().toUpperCase();
  const known = CURRENCY_MINOR_UNITS[normalized];
  if (known !== undefined) {
    return known;
  }
  try {
    const resolved = new Intl.NumberFormat("en", {
      style: "currency",
      currency: normalized,
    }).resolvedOptions().maximumFractionDigits;
    return typeof resolved === "number" ? resolved : 2;
  } catch {
    return 2;
  }
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoCalendarDate(value: string): boolean {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * ISO 8601 calendar date string (YYYY-MM-DD) validated against real calendar dates.
 */
export const IsoDateSchema = z
  .string()
  .regex(ISO_DATE_PATTERN, "Date must follow YYYY-MM-DD format")
  .refine(isValidIsoCalendarDate, "Date must be a valid calendar date");

export type IsoDate = z.infer<typeof IsoDateSchema>;

/**
 * ISO 8601 year-month string (YYYY-MM).
 */
export const IsoMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must follow YYYY-MM format");

export type IsoMonth = z.infer<typeof IsoMonthSchema>;
