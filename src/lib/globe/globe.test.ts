import { expect, it, vi } from "vitest";
import { GlobeUnavailable } from "../contract";
import { createGlobe } from ".";

it("says so when there is no WebGL 2", () => {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  vi.spyOn(canvas, "getContext").mockReturnValue(null);
  const inset = { left: 0, right: 0, top: 0, bottom: 0 };
  expect(() =>
    createGlobe(canvas, {
      reducedMotion: false,
      autoRotate: true,
      frozen: false,
      inset,
    }),
  ).toThrow(GlobeUnavailable);
  expect(document.querySelector("[data-globe-labels]")).toBeNull();
});
