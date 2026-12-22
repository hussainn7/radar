import type { App } from "../ipc/generated/App";
import data from "../../assets/logos.json";
import { DEMO_LOGOS } from "./demo";

/** A brand on a tile. Drawn in a square of `box` units. */
export interface Logo {
  tile: string;
  box: number;
  /** Fill colour and SVG path. */
  layers: ReadonlyArray<readonly [string, string]>;
}

/** What stands next to a name. */
export type Picture =
  | { kind: "image"; url: string }
  | { kind: "logo"; logo: Logo }
  /** One or two characters. `color` is that of an app, if it has one. */
  | { kind: "letter"; text: string; color: string | null };

type Index = (name: string) => Logo | null;

const logos = data.logos as unknown as Readonly<Record<string, Logo>>;

/** An entry that ends in "*" also covers what continues it with a new word. */
function index(entries: Readonly<Record<string, string>>): Index {
  const exact = new Map<string, Logo>();
  const starts: Array<readonly [string, Logo]> = [];
  for (const [name, slug] of Object.entries(entries)) {
    const logo = logos[slug];
    if (!logo) continue;
    if (name.endsWith("*")) starts.push([name.slice(0, -1), logo]);
    else exact.set(name, logo);
  }
  return (name) => {
    const key = name.toLowerCase();
    const found = exact.get(key);
    if (found) return found;
    const start = starts.find(
      ([text]) =>
        key.startsWith(text) && !/^\p{L}/u.test(key.slice(text.length)),
    );
    return start?.[1] ?? null;
  };
}

const companies = index(data.companies);
const programs = index(data.programs);

/** The logo of a company, as the local database spells its name. */
export function companyLogo(name: string): Logo | null {
  return companies(name);
}

/** For what is part of macOS. */
export const appleLogo: Logo | null = logos["apple"] ?? null;

/**
 * For a program without an icon of its own. Apps are left out: macOS hands out
 * their icons, and one that shares its name with a tool is not that tool.
 */
export function programLogo({ name, alias, kind }: App): Logo | null {
  if (kind === "system") return appleLogo;
  return kind === "commandLine" ? programs(alias ?? name) : null;
}

/** Marks of the made-up apps and companies. For demo mode only. */
export function demoLogo(name: string): Logo | null {
  return DEMO_LOGOS[name] ?? null;
}
