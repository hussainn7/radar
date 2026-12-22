import type { DerivedView } from "../contract";
import type { Phase } from "../ipc/generated/Phase";
import type { Contacts } from "./filters";
import { formatCount } from "./format";
import { gapReason } from "./wording";

export interface Piece {
  text: string;
  strong?: boolean;
}

export interface Facts {
  /** `null` before the first message. */
  phase: Phase["phase"] | null;
  view: Pick<DerivedView, "gap" | "totals">;
  contacts: Pick<Contacts, "companies" | "countries">;
  /** Whether `view` is what was observed a moment ago. */
  current: boolean;
  filtering: boolean;
  /** Name of the only app shown. */
  app: string | null;
  company: (name: string) => string;
}

const plain = (text: string): Piece => ({ text });
const strong = (text: string): Piece => ({ text, strong: true });

/** The state of this Mac in one sentence, about the moment on display. */
export function headline(facts: Facts): Piece[] {
  const { phase, view, current, filtering, app, contacts } = facts;
  if (phase === null || phase === "starting") {
    return [plain("Getting ready to watch")];
  }
  if (view.gap) {
    const reason = gapReason(view.gap.reason);
    return [plain(`Nothing is known about this moment: ${reason}`)];
  }
  if (phase === "failed") return [plain("Radar is not watching right now")];

  const { apps, endpoints } = view.totals;
  if (endpoints === 0) {
    // Only what Radar sees is known, never that there was nothing.
    if (filtering)
      return [plain("Nothing that Radar sees matches your filter")];
    const none = `Radar ${current ? "sees" : "saw"} no connections`;
    const outside = `outside this Mac${current ? " right now" : ""}`;
    return app === null
      ? [plain(`${none} ${outside}`)]
      : [plain(`${none} of `), strong(app), plain(` ${outside}`)];
  }
  const who = app ?? formatCount(apps, filtering ? "matching app" : "app");
  const one = app !== null || apps === 1;
  const verb = current ? (one ? "is" : "are") : one ? "was" : "were";
  const pieces = [
    strong(who),
    plain(` ${verb} talking to `),
    whom(facts, endpoints),
  ];
  if (contacts.countries > 0) {
    const countries = formatCount(contacts.countries, "country");
    pieces.push(plain(" in "), strong(countries));
  }
  return pieces;
}

/** Companies mean something to a person. Addresses are what is left. */
function whom(facts: Facts, endpoints: number): Piece {
  const { companies } = facts.contacts;
  const [first] = companies;
  if (first === undefined) return strong(formatCount(endpoints, "address"));
  return companies.length === 1 && facts.app !== null
    ? strong(facts.company(first))
    : strong(formatCount(companies.length, "company"));
}
