/**
 * Local calendar ISO 8601 date helpers.
 * Uses the user's local timezone (e.g. Asia/Manila UTC+8) rather than UTC so
 * early-morning entries between 00:00 and 07:59 local time never default to yesterday.
 */
export function getLocalDateIso(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getLocalMonthIso(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function getLocalSuggestedDateIso(
  daysAhead: number,
  now: Date = new Date(),
): string {
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysAhead,
  );
  return getLocalDateIso(target);
}
