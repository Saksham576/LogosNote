import { afterEach, vi } from "vitest";

globalThis.fetch = async () => {
  throw new Error("Unexpected fetch in offline test");
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (typeof window !== "undefined") window.localStorage.clear();
});
