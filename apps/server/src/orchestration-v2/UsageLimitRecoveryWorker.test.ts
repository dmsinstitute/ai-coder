import { assert, describe, it } from "@effect/vitest";
import {
  ProviderInstanceId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  type ServerProvider,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import { accountSwitchCommand, limitRecoveryCommand } from "./UsageLimitRecoveryWorker.ts";

it.effect("idle sweeps skip SQL until the next wake time or a relevant event", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-07-01T09:00:00.000Z"));
    const startMs = Date.parse("2026-07-01T09:00:00.000Z");
    const queries = yield* Queue.unbounded<number>();
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const layer = UsageLimitRecoveryWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Scheduler.layer,
          Layer.mock(ProviderRegistry.ProviderRegistry)({ streamChanges: Stream.never }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getLimitRecoveryCandidates: () =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((nowMs) => Queue.offer(queries, nowMs - startMs)),
                Effect.as([]),
              ),
            // One armed thread resets at 60s.
            getLimitRecoveryWakeAt: (now) =>
              Effect.succeed(
                DateTime.toEpochMillis(now) < startMs + 60_000 ? startMs + 60_000 : null,
              ),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              autoResumeLimitedThreads: true,
              snoozeLimitedThreads: false,
              usageLimitFallbackOrder: [],
            } as never),
            streamChanges: Stream.never,
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      assert.equal(yield* Queue.take(queries), 0);
      // Eleven idle ticks before the recorded wake time, then the wake tick itself.
      yield* TestClock.adjust("60 seconds");
      assert.equal(yield* Queue.take(queries), 60_000);
      yield* Queue.offer(events, {
        type: "turn-item.updated",
        payload: { type: "assistant_message" },
      } as never);
      yield* TestClock.adjust("30 seconds");
      yield* Queue.offer(events, { type: "run.updated", payload: { status: "failed" } } as never);
      yield* TestClock.adjust("5 seconds");
      // A streaming item at 90s does not wake it; the failed run does on the 95s tick.
      assert.equal(yield* Queue.take(queries), 95_000);
    }).pipe(Effect.provide(layer));
  }),
);

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    providerInstanceId: ProviderInstanceId.make("account-a"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("account-a"),
      model: "test-model",
      options: [{ id: "reasoningEffort", value: "high" }],
    },
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
  };
  return candidate;
};

describe("limitRecoveryCommand arming", () => {
  it("does not freshly arm a failure whose reset passed days ago", () => {
    const thread = failedThread(5 * 24 * HOUR_MS, 4 * 24 * HOUR_MS);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
    assert.isNull(limitRecoveryCommand(thread, true, nowMs, true));
  });

  it("still arms a failure whose reset only just passed", () => {
    const thread = failedThread(6 * HOUR_MS, HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it("arms a reset that is exactly 24 hours overdue", () => {
    const thread = failedThread(30 * HOUR_MS, 24 * HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it("does not arm a reset that is 24 hours and 1ms overdue", () => {
    const thread = failedThread(30 * HOUR_MS, 24 * HOUR_MS + 1);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
  });
});

const account = (id: string, overrides: Partial<ServerProvider> = {}): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-10-19T12:00:00.000Z",
  version: null,
  models: [{ slug: "test-model", name: "Test model", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  ...overrides,
});

describe("accountSwitchCommand", () => {
  it("preserves the model and options when continuing on another account", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const command = accountSwitchCommand(
      thread,
      [account("account-a"), account("account-b")],
      new Map(),
      nowMs,
    );
    assert.equal(command?.type, "message.dispatch");
    if (command?.type !== "message.dispatch") return;
    assert.deepEqual(command.modelSelection, {
      ...thread.modelSelection,
      instanceId: ProviderInstanceId.make("account-b"),
    });
    assert.equal(command.manualContinuationOfRunId, thread.latestRunId);
    assert.equal(command.dispatchMode.type, "start_immediately");
  });

  it("tries the same provider before another provider, then preserves compatible reasoning on fallback", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const alternate = account("claude", {
      driver: ProviderDriverKind.make("claudeAgent"),
      models: [
        {
          slug: "default-model",
          name: "Default",
          isDefault: true,
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                type: "select",
                label: "Reasoning",
                role: "reasoning",
                options: [{ id: "high", label: "High" }],
              },
            ],
          },
        },
      ],
    });
    const providers = [account("account-a"), alternate, account("account-b")];
    const same = accountSwitchCommand(thread, providers, new Map(), nowMs);
    assert.equal(
      same?.type === "message.dispatch" && same.modelSelection?.instanceId,
      ProviderInstanceId.make("account-b"),
    );
    const fallback = accountSwitchCommand(
      thread,
      providers,
      new Map([[ProviderInstanceId.make("account-b"), nowMs + HOUR_MS]]),
      nowMs,
    );
    assert.deepEqual(fallback?.type === "message.dispatch" && fallback.modelSelection, {
      instanceId: ProviderInstanceId.make("claude"),
      model: "default-model",
      options: [{ id: "effort", value: "high" }],
    });
    assert.isNull(
      accountSwitchCommand(
        thread,
        providers,
        new Map([
          [ProviderInstanceId.make("account-b"), nowMs + HOUR_MS],
          [alternate.instanceId, nowMs + HOUR_MS],
        ]),
        nowMs,
      ),
    );
  });

  it("skips unavailable, incompatible, and known limited accounts", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const providers = [
      account("account-a"),
      account("disabled", { enabled: false }),
      account("signed-out", { auth: { status: "unauthenticated" } }),
      account("missing-model", { models: [] }),
      account("offline", { availability: "unavailable" }),
      account("limited"),
    ];
    assert.isNull(
      accountSwitchCommand(
        thread,
        providers,
        new Map([[ProviderInstanceId.make("limited"), nowMs + HOUR_MS]]),
        nowMs,
      ),
    );
  });

  it("skips accounts reporting an exhausted quota for the selected model", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const target = account("account-b", {
      usageLimits: {
        checkedAt: "2026-10-19T12:00:00.000Z",
        windows: [
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 100,
            modelIds: ["test-model"],
          },
        ],
      },
    });
    assert.isNull(accountSwitchCommand(thread, [account("account-a"), target], new Map(), nowMs));
    assert.isNotNull(
      accountSwitchCommand(
        thread,
        [
          account("account-a"),
          {
            ...target,
            usageLimits: {
              ...target.usageLimits!,
              windows: [{ ...target.usageLimits!.windows[0]!, modelIds: ["other-model"] }],
            },
          },
        ],
        new Map(),
        nowMs,
      ),
    );
  });

  it("only switches recent unknown-reset failures and respects an armed recovery", () => {
    const thread = { ...failedThread(1000, -HOUR_MS), usageLimitResetAt: null };
    const providers = [account("account-a"), account("account-b")];
    assert.isNotNull(accountSwitchCommand(thread, providers, new Map(), nowMs));
    assert.isNull(accountSwitchCommand(thread, providers, new Map(), nowMs + HOUR_MS));
    assert.isNull(
      accountSwitchCommand(
        {
          ...thread,
          limitRecovery: {
            runId: thread.latestRunId!,
            resetAt: "2026-10-19T13:00:00.000Z",
            autoResume: true,
            snooze: false,
          },
        },
        providers,
        new Map(),
        nowMs,
      ),
    );
  });

  it("treats a coding plan endpoint as another provider and picks one of its own models", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const plan = account("glm-plan", {
      auth: { status: "authenticated", type: "customEndpoint", endpoint: "https://api.z.ai" },
      models: [
        { slug: "test-model", name: "Test model", isCustom: false, capabilities: null },
        { slug: "glm-5.4", name: "glm-5.4", isCustom: true, capabilities: null },
      ],
    });
    const command = accountSwitchCommand(thread, [account("account-a"), plan], new Map(), nowMs);
    assert.equal(command?.type, "message.dispatch");
    if (command?.type !== "message.dispatch") return;
    assert.equal(command.modelSelection?.instanceId, ProviderInstanceId.make("glm-plan"));
    assert.equal(command.modelSelection?.model, "glm-5.4");

    // Another real account of the same provider still wins over the plan.
    const preferred = accountSwitchCommand(
      thread,
      [account("account-a"), plan, account("account-b")],
      new Map(),
      nowMs,
    );
    if (preferred?.type !== "message.dispatch") return assert.fail("expected a dispatch");
    assert.equal(preferred.modelSelection?.instanceId, ProviderInstanceId.make("account-b"));
  });
});

describe("accountSwitchCommand with a user fallback order", () => {
  const models = [
    { slug: "test-model", name: "Test model", isCustom: false, capabilities: null },
    { slug: "small-model", name: "Small model", isCustom: false, capabilities: null },
  ];
  const providers = [
    account("account-a", { models }),
    account("account-b", { models }),
    account("account-c", { models }),
  ];
  const target = (command: ReturnType<typeof accountSwitchCommand>) =>
    command?.type === "message.dispatch" ? command.modelSelection : undefined;

  it("follows the order from the thread's current entry, including another model on the same account", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const order = [
      { instanceId: "account-a", model: "test-model" },
      { instanceId: "account-a", model: "small-model" },
      { instanceId: "account-c" },
    ];
    const first = target(accountSwitchCommand(thread, providers, new Map(), nowMs, order));
    assert.equal(first?.instanceId, ProviderInstanceId.make("account-a"));
    assert.equal(first?.model, "small-model");
    const onSmall = {
      ...thread,
      modelSelection: { ...thread.modelSelection, model: "small-model" },
    };
    assert.equal(
      target(accountSwitchCommand(onSmall, providers, new Map(), nowMs, order))?.instanceId,
      ProviderInstanceId.make("account-c"),
    );
  });

  it("skips limited accounts, starts at the top when the current one is not listed, and never wraps", () => {
    const thread = failedThread(1000, -HOUR_MS);
    const order = [{ instanceId: "account-b" }, { instanceId: "account-c" }];
    const limited = new Map([[ProviderInstanceId.make("account-b"), nowMs + HOUR_MS]]);
    assert.equal(
      target(accountSwitchCommand(thread, providers, limited, nowMs, order))?.instanceId,
      ProviderInstanceId.make("account-c"),
    );
    const onLast = { ...thread, providerInstanceId: ProviderInstanceId.make("account-c") };
    assert.isNull(accountSwitchCommand(onLast, providers, new Map(), nowMs, order));
  });
});
