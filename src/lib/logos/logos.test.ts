import { describe, expect, it } from "vitest";
import data from "../../assets/logos.json";
import type { App } from "../ipc/generated/App";
import { appleLogo, companyLogo, demoLogo, programLogo } from "./index";

const tool = (name: string, change: Partial<App> = {}): App => ({
  id: `exe:/usr/local/bin/${name}`,
  name,
  alias: null,
  kind: "commandLine",
  ...change,
});
const logo = (slug: keyof typeof data.logos) => data.logos[slug];

describe("the logo of a company", () => {
  it.each([
    ["Google", "google"],
    ["X (Twitter)", "x"],
    ["Telefónica", "telefonica"],
    ["AT&T", "atandt"],
    ["IBM", "ibm"],
    ["IBM Deutschland", "ibm"],
    ["SAP America", "sap"],
    ["Bosch (China) Investment", "bosch"],
  ] as const)("is found for %s", (name, slug) => {
    expect(companyLogo(name)).toBe(logo(slug));
  });

  it.each(["Sappi Europe", "Boschung Mecatronic", "Google Fan Club", "", "*"])(
    "is not lent to %j",
    (name) => expect(companyLogo(name)).toBeNull(),
  );
});

describe("the logo of a program", () => {
  it("goes by the command", () => {
    expect(programLogo(tool("node"))).toBe(logo("nodedotjs"));
    expect(programLogo(tool("python3.12"))).toBe(logo("python"));
    expect(programLogo(tool("com.docker.backend"))).toBe(logo("docker"));
    expect(programLogo(tool("nodeinfo"))).toBeNull();
  });

  it("is that of Apple for what belongs to macOS", () => {
    expect(appleLogo).toBe(logo("apple"));
    expect(programLogo(tool("trustd", { kind: "system" }))).toBe(appleLogo);
  });

  it("is never guessed for an app", () => {
    expect(programLogo(tool("Docker", { kind: "app" }))).toBeNull();
  });
});

it("keeps what the demo made up apart from real companies", () => {
  expect(demoLogo("Marmot Cloud")).not.toBeNull();
  expect(companyLogo("Marmot Cloud")).toBeNull();
  expect(demoLogo("Google")).toBeNull();
});

it("only holds drawings", () => {
  for (const [slug, { tile, layers }] of Object.entries(data.logos)) {
    expect(tile, slug).toMatch(/^#[\da-f]{6}$/);
    for (const [fill, path] of layers as [string, string][]) {
      expect(fill, slug).toMatch(/^#[\da-f]{6}$/);
      expect(path, slug).toMatch(/^[MmLlHhVvCcSsQqTtAaZz\d\s,.-]+$/);
    }
  }
});
