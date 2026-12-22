import type { Millis } from "../contract";

const time = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const shortTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
});
const preciseTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 1,
});
const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});
const integer = new Intl.NumberFormat("en-US");

/** `14:02:10`, with the date in front when it is not the day of `today`. */
export function formatTime(at: Millis, today: Millis = at): string {
  const date = day.format(at);
  return date === day.format(today)
    ? time.format(at)
    : `${date}, ${time.format(at)}`;
}

export function formatShortTime(at: Millis): string {
  return shortTime.format(at);
}

export function formatPreciseTime(at: Millis): string {
  return preciseTime.format(at);
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return join(minutes, "min", seconds % 60, "s");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return join(hours, "h", minutes % 60, "min");
  return join(Math.floor(hours / 24), "d", hours % 24, "h");
}

function join(big: number, unit: string, small: number, smallUnit: string) {
  return small ? `${big} ${unit} ${small} ${smallUnit}` : `${big} ${unit}`;
}

export function formatNumber(value: number): string {
  return integer.format(value);
}

/** `1 address`, `12 addresses`, `3 countries`. */
export function formatCount(value: number, noun: string): string {
  return `${formatNumber(value)} ${value === 1 ? noun : plural(noun)}`;
}

function plural(noun: string): string {
  if (noun.endsWith("s")) return `${noun}es`;
  return noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`;
}

/** Decimal units, as macOS shows them. */
export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** Rounded down, so that it never claims more than was reached. */
export function formatShare(part: number, whole: number): string {
  return `${Math.floor((part / whole) * 100)}%`;
}

export function formatCoordinates(lat: number, lon: number): string {
  const ns = lat < 0 ? "S" : "N";
  const ew = lon < 0 ? "W" : "E";
  return `${Math.abs(lat).toFixed(1)}° ${ns}, ${Math.abs(lon).toFixed(1)}° ${ew}`;
}
