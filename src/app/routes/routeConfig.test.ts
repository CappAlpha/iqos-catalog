import { describe, expect, it } from "vitest";

import { preloadRoute } from "./routeConfig";

describe("preloadRoute", () => {
  it.each(["constructor", "toString"])(
    "ignores inherited route key %s",
    (path) => {
      expect(() => preloadRoute(path)).not.toThrow();
    },
  );
});
