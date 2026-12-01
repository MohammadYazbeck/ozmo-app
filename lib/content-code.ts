const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
] as const;

const TYPE_CODE: Record<string, string> = {
  reel: "V",
  story: "S",
  post: "P",
};

function normalizedShortcut(shortcut: string) {
  return shortcut.trim().toUpperCase();
}

function typeCode(type: string) {
  return TYPE_CODE[type] ?? type.slice(0, 1).toUpperCase();
}

export function storedContentCode(
  shortcut: string,
  year: number,
  month: number,
  type: string,
  sequence: number,
  extra = false,
) {
  return `${normalizedShortcut(shortcut)}-${MONTHS[month - 1]}${String(year).slice(-2)}-${typeCode(type)}${extra ? "X" : ""}${sequence}`;
}

export function displayContentCode(
  shortcut: string,
  month: number,
  type: string,
  sequence: number,
  extra = false,
) {
  return `${normalizedShortcut(shortcut)}-${MONTHS[month - 1]}-${typeCode(type)}${extra ? "X" : ""}${sequence}`;
}
