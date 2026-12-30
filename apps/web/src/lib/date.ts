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

export function formatMonthLabel(monthIso: string): string {
  const parts = monthIso.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return monthIso;
  }
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

export function getMonthSelectOptions(
  selectedMonth: string,
  now: Date = new Date(),
): Array<{ value: string; label: string; keywords: string }> {
  const values = new Set<string>();
  for (let offset = 6; offset >= -18; offset -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    values.add(getLocalMonthIso(d));
  }
  if (/^\d{4}-\d{2}$/.test(selectedMonth)) {
    values.add(selectedMonth);
  }
  return Array.from(values)
    .sort((a, b) => b.localeCompare(a))
    .map((value) => ({
      value,
      label: formatMonthLabel(value),
      keywords: value,
    }));
}

export function formatTransactionGroupDate(
  isoDate: string,
  now: Date = new Date(),
): string {
  if (isoDate === getLocalDateIso(now)) {
    return "Today";
  }
  if (isoDate === getLocalSuggestedDateIso(-1, now)) {
    return "Yesterday";
  }
  const parts = isoDate.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return isoDate;
  }
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
