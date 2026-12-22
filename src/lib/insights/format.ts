import type { Millis } from "../contract";

/** A number and its unit, so that they can be set in different sizes. */
export interface Quantity {
  value: string;
  unit: string;
}

const integer = new Intl.NumberFormat("en-US");
const shortTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
});
const time = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});

export function count(value: number): string {
  return integer.format(value);
}

/** `1 address`, `12 addresses`. */
export function plural(value: number, one: string, many = `${one}s`): string {
  return `${count(value)} ${value === 1 ? one : many}`;
}

/** Decimal units, as macOS shows them. */
export function amount(bytes: number): Quantity {
  if (bytes < 1000) {
    return { value: count(bytes), unit: bytes === 1 ? "byte" : "bytes" };
  }
  return scaled(bytes, ["KB", "MB", "GB", "TB"]);
}

export function speed(bytesPerSecond: number): Quantity {
  if (bytesPerSecond > 0 && bytesPerSecond < 100) {
    return { value: "<0.1", unit: "KB/s" };
  }
  return scaled(bytesPerSecond, ["KB/s", "MB/s", "GB/s"]);
}

/** With a space that keeps the unit on the line of its number. */
export function text({ value, unit }: Quantity): string {
  return `${value}\u00a0${unit}`;
}

function scaled(bytes: number, units: readonly string[]): Quantity {
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = value === 0 || value >= 99.95 ? 0 : 1;
  return { value: value.toFixed(digits), unit: units[unit]! };
}

/** Never 0% for something, nor 100% for less than all. */
export function share(part: number, whole: number): string {
  if (part <= 0 || whole <= 0) return "0%";
  const percent = (part / whole) * 100;
  if (percent < 1) return "<1%";
  if (percent > 99 && part < whole) return ">99%";
  return `${Math.round(percent)}%`;
}

/** Rounded down: a duration never claims more than was observed. */
export function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}\u00a0s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}\u00a0min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return join(hours, "h", minutes % 60, "min");
  return join(Math.floor(hours / 24), "d", hours % 24, "h");
}

function join(big: number, unit: string, small: number, smallUnit: string) {
  const first = `${big}\u00a0${unit}`;
  return small ? `${first} ${small}\u00a0${smallUnit}` : first;
}

/** `14:02`, with the date in front when it is not the day of `today`. */
export function clock(at: Millis, today: Millis): string {
  return withDay(shortTime, at, today);
}

/** `14:02:10`, for moments within a minute. */
export function exactClock(at: Millis, today: Millis): string {
  return withDay(time, at, today);
}

function withDay(format: Intl.DateTimeFormat, at: Millis, today: Millis) {
  const date = day.format(at);
  return date === day.format(today)
    ? format.format(at)
    : `${date}, ${format.format(at)}`;
}

/** `Harbor`, `Harbor and Quill`, `Harbor and 3 others`. */
export function people(names: readonly string[]): string {
  const [first = "", second] = names;
  if (second === undefined) return first;
  return names.length === 2
    ? `${first} and ${second}`
    : `${first} and ${names.length - 1} others`;
}
