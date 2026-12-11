import { describe, expect, it } from "vite-plus/test";

import {
  ANTHROPIC_PLAN_ID,
  CLAUDE_COMPATIBLE_PLANS,
  claudePlanDraftError,
  claudePlanInstanceSettings,
  parsePlanModels,
} from "./claudeCompatiblePlans";

describe("Claude-compatible coding plans", () => {
  it("leaves an Anthropic instance unchanged", () => {
    const draft = { planId: ANTHROPIC_PLAN_ID, baseUrl: "", apiKey: "", modelsText: "" };
    expect(claudePlanDraftError(draft)).toBeNull();
    expect(claudePlanInstanceSettings(draft)).toBeNull();
  });

  it("points Claude Code at the plan with its key and models", () => {
    const settings = claudePlanInstanceSettings({
      planId: "zai",
      baseUrl: "https://api.z.ai/api/anthropic",
      apiKey: " key ",
      modelsText: "glm-5.4, glm-5.3-flash",
    });
    const env = Object.fromEntries(settings!.environment.map((entry) => [entry.name, entry]));
    expect(env.ANTHROPIC_BASE_URL?.value).toBe("https://api.z.ai/api/anthropic");
    expect(env.ANTHROPIC_AUTH_TOKEN).toMatchObject({ value: "key", sensitive: true });
    expect(env.ANTHROPIC_DEFAULT_OPUS_MODEL?.value).toBe("glm-5.4");
    expect(env.ANTHROPIC_DEFAULT_HAIKU_MODEL?.value).toBe("glm-5.3-flash");
    expect(env.API_TIMEOUT_MS?.value).toBe("3000000");
    expect(settings!.customModels.map((model) => model.slug)).toEqual(["glm-5.4", "glm-5.3-flash"]);
  });

  it("asks for a URL, a key and a model before saving", () => {
    const base = { planId: "custom", baseUrl: "https://x.test", apiKey: "k", modelsText: "m" };
    expect(claudePlanDraftError(base)).toBeNull();
    expect(claudePlanDraftError({ ...base, baseUrl: "" })).toMatch(/base URL/);
    expect(claudePlanDraftError({ ...base, apiKey: " " })).toMatch(/API key/);
    expect(claudePlanDraftError({ ...base, modelsText: " , " })).toMatch(/model/);
    expect(parsePlanModels("a, b\nb c")).toEqual(["a", "b", "c"]);
  });

  it("gives every preset an https endpoint and at least one model", () => {
    for (const plan of CLAUDE_COMPATIBLE_PLANS.filter((entry) => entry.id !== "custom")) {
      expect(plan.baseUrl).toMatch(/^https:\/\//);
      expect(plan.models.length).toBeGreaterThan(0);
    }
  });
});
