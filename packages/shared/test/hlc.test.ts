import { describe, expect, it } from "vitest";
import { HLC_ZERO, HybridClock, compareHlc, parseHlc } from "../src";

describe("HybridClock", () => {
  it("produit des horodatages strictement croissants même si l'heure ne bouge pas", () => {
    const c = new HybridClock("devA", () => 1000);
    const a = c.tick(), b = c.tick(), d = c.tick();
    expect(compareHlc(a, b)).toBe(-1);
    expect(compareHlc(b, d)).toBe(-1);
  });

  it("reste croissant quand l'horloge système recule", () => {
    let now = 5000;
    const c = new HybridClock("devA", () => now);
    const a = c.tick();
    now = 1000;
    expect(c.tick() > a).toBe(true);
  });

  it("après réception, les écritures locales passent après l'horodatage distant", () => {
    const remote = new HybridClock("devB", () => 9000).tick();
    const c = new HybridClock("devA", () => 1000);
    c.receive(remote);
    expect(c.tick() > remote).toBe(true);
  });

  it("ignore un horodatage distant aberrant (trop dans le futur)", () => {
    const c = new HybridClock("devA", () => 1000);
    c.receive(new HybridClock("devB", () => 1000 + 3 * 86_400_000).tick());
    expect(parseHlc(c.tick()).wall).toBe(1000);
  });

  it("HLC_ZERO est antérieur à tout", () => {
    expect(new HybridClock("x", () => 1).tick() > HLC_ZERO).toBe(true);
  });
});
