import type { CustomModelEntry, ProviderInstanceEnvironmentVariable } from "@t3tools/contracts";

/**
 * Subscription coding plans that serve Claude Code through an Anthropic-compatible endpoint.
 * A Claude instance set up with one runs the normal `claude` CLI against that endpoint with the
 * plan's own key, so it bills the plan instead of an Anthropic account. Model ids change often,
 * so the dialog shows them for editing; these are only the starting values.
 */
export interface ClaudeCompatiblePlan {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** Where the plan's key is created; absent for the custom plan. */
  readonly keyUrl?: string;
  /** Empty only for the custom plan, whose URL the user types. */
  readonly baseUrl: string;
  /** Model ids, strongest first. The first also backs Opus and Sonnet, the last backs Haiku. */
  readonly models: ReadonlyArray<string>;
  readonly extraEnvironment?: ReadonlyArray<{ readonly name: string; readonly value: string }>;
}

export const ANTHROPIC_PLAN_ID = "anthropic";
export const CUSTOM_PLAN_ID = "custom";

export const CLAUDE_COMPATIBLE_PLANS: ReadonlyArray<ClaudeCompatiblePlan> = [
  {
    id: "zai",
    keyUrl: "https://z.ai/manage-apikey/apikey-list",
    label: "Z.ai GLM Coding Plan",
    description: "GLM models from Zhipu, international (z.ai).",
    baseUrl: "https://api.z.ai/api/anthropic",
    models: ["glm-5.4", "glm-5.3-flash"],
    extraEnvironment: [{ name: "API_TIMEOUT_MS", value: "3000000" }],
  },
  {
    id: "bigmodel",
    keyUrl: "https://open.bigmodel.cn/usercenter/apikeys",
    label: "Zhipu GLM Coding Plan (China)",
    description: "GLM models bought on open.bigmodel.cn.",
    baseUrl: "https://open.bigmodel.cn/api/anthropic",
    models: ["glm-5.4", "glm-5.3-flash"],
    extraEnvironment: [{ name: "API_TIMEOUT_MS", value: "3000000" }],
  },
  {
    id: "kimi",
    keyUrl: "https://www.kimi.com/code",
    label: "Kimi Code (Moonshot)",
    description: "The Kimi membership's coding quota (kimi.com/code).",
    baseUrl: "https://api.kimi.com/coding/",
    models: ["kimi-for-coding"],
  },
  {
    id: "minimax",
    keyUrl: "https://platform.minimax.io/user-center/basic-information/interface-key",
    label: "MiniMax Coding Plan",
    description: "MiniMax M models, international (minimax.io).",
    baseUrl: "https://api.minimax.io/anthropic",
    models: ["MiniMax-M3.1-Flash"],
    extraEnvironment: [{ name: "API_TIMEOUT_MS", value: "3000000" }],
  },
  {
    id: "minimax-cn",
    keyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    label: "MiniMax Coding Plan (China)",
    description: "MiniMax M models bought on minimaxi.com.",
    baseUrl: "https://api.minimaxi.com/anthropic",
    models: ["MiniMax-M3.1-Flash"],
    extraEnvironment: [{ name: "API_TIMEOUT_MS", value: "3000000" }],
  },
  {
    id: "qwen",
    keyUrl: "https://modelstudio.console.alibabacloud.com/",
    label: "Alibaba Qwen Coding Plan",
    description: "Model Studio Coding Plan, international. Uses the sk-sp- key.",
    baseUrl: "https://coding-intl.dashscope.aliyuncs.com/apps/anthropic",
    models: ["qwen3.6-plus", "qwen3-coder-plus"],
  },
  {
    id: "qwen-cn",
    keyUrl: "https://bailian.console.aliyun.com/",
    label: "Alibaba Qwen Coding Plan (China)",
    description: "Bailian Coding Plan bought in mainland China. Uses the sk-sp- key.",
    baseUrl: "https://coding.dashscope.aliyuncs.com/apps/anthropic",
    models: ["qwen3.6-plus", "qwen3-coder-plus"],
  },
  {
    id: "ark",
    keyUrl: "https://console.volcengine.com/ark",
    label: "Volcengine Ark Coding Plan (China)",
    description: "Doubao and partner models on Volcengine.",
    baseUrl: "https://ark.cn-beijing.volces.com/api/coding",
    models: ["ark-code-latest"],
  },
  {
    id: "byteplus",
    keyUrl: "https://console.byteplus.com/ark",
    label: "BytePlus ModelArk Coding Plan",
    description: "The international Ark Coding Plan.",
    baseUrl: "https://ark.ap-southeast.bytepluses.com/api/coding",
    models: ["ark-code-latest"],
  },
  {
    id: CUSTOM_PLAN_ID,
    label: "Other Anthropic-compatible endpoint",
    description: "Any plan or gateway that gives you a Claude Code base URL and key.",
    baseUrl: "",
    models: [],
  },
];

export function findClaudeCompatiblePlan(id: string): ClaudeCompatiblePlan | undefined {
  return CLAUDE_COMPATIBLE_PLANS.find((plan) => plan.id === id);
}

/** Model ids typed as a comma or newline separated list. */
export function parsePlanModels(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,]+/)) {
    const id = part.trim();
    if (id) seen.add(id);
  }
  return [...seen];
}

export interface ClaudePlanDraft {
  readonly planId: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly modelsText: string;
}

/** Why the draft cannot be saved yet, or null when it can. */
export function claudePlanDraftError(draft: ClaudePlanDraft): string | null {
  if (draft.planId === ANTHROPIC_PLAN_ID) return null;
  if (!/^https?:\/\/\S+$/.test(draft.baseUrl.trim())) return "Enter the plan's base URL.";
  if (draft.apiKey.trim() === "") return "Enter the plan's API key.";
  if (parsePlanModels(draft.modelsText).length === 0) return "Enter at least one model id.";
  return null;
}

/** The instance environment and custom models that point Claude Code at the plan. */
export function claudePlanInstanceSettings(draft: ClaudePlanDraft): {
  readonly environment: ReadonlyArray<ProviderInstanceEnvironmentVariable>;
  readonly customModels: ReadonlyArray<CustomModelEntry>;
} | null {
  if (draft.planId === ANTHROPIC_PLAN_ID || claudePlanDraftError(draft) !== null) return null;
  const models = parsePlanModels(draft.modelsText);
  const strongest = models[0]!;
  const lightest = models.at(-1)!;
  const plan = findClaudeCompatiblePlan(draft.planId);
  const variable = (name: string, value: string, sensitive = false) =>
    ({ name, value, sensitive }) as ProviderInstanceEnvironmentVariable;
  return {
    environment: [
      variable("ANTHROPIC_BASE_URL", draft.baseUrl.trim()),
      variable("ANTHROPIC_AUTH_TOKEN", draft.apiKey.trim(), true),
      // Claude Code's own aliases, used by subagents and background tasks, must name plan models.
      variable("ANTHROPIC_MODEL", strongest),
      variable("ANTHROPIC_DEFAULT_OPUS_MODEL", strongest),
      variable("ANTHROPIC_DEFAULT_SONNET_MODEL", strongest),
      variable("ANTHROPIC_DEFAULT_HAIKU_MODEL", lightest),
      variable("CLAUDE_CODE_SUBAGENT_MODEL", strongest),
      // Keeps Claude Code from calling Anthropic's own services with a key they don't know.
      variable("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"),
      ...(plan?.extraEnvironment ?? []).map((entry) => variable(entry.name, entry.value)),
    ],
    customModels: models.map((slug) => ({ slug, name: slug })),
  };
}
