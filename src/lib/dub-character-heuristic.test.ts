import { describe, expect, it } from "vitest";

import { heuristicTypeForName } from "@/lib/dub-projects.functions";

describe("character type heuristics (no-LLM fallback)", () => {
  it("maps common speaker labels to cast types", () => {
    expect(heuristicTypeForName("NARRATOR")).toBe("narrator");
    expect(heuristicTypeForName("Narrator")).toBe("narrator");
    expect(heuristicTypeForName("VILLAIN")).toBe("monster");
    expect(heuristicTypeForName("ROBOT-7")).toBe("robot");
    expect(heuristicTypeForName("OLD MAN WICK")).toBe("elderly_male");
    expect(heuristicTypeForName("GRANDMA")).toBe("elderly_female");
    expect(heuristicTypeForName("PRINCESS LILA")).toBe("girl");
    expect(heuristicTypeForName("PRINCE KAI")).toBe("boy");
    expect(heuristicTypeForName("HERO")).toBe("adult_male");
    expect(heuristicTypeForName("HEROINE")).toBe("girl");
    expect(heuristicTypeForName("QUEEN MIRA")).toBe("adult_female");
  });

  it("returns null for unknown names so distinct voices get cycled", () => {
    expect(heuristicTypeForName("SASHA")).toBeNull();
    expect(heuristicTypeForName("Speaker 1")).toBeNull();
    expect(heuristicTypeForName("JOHN_2")).toBeNull();
  });
});
