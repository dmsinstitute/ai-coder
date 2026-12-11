import {
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as FelResponse from "../provider/felResponse.ts";
import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/** Automatic retries after a withheld reply, per message the user sends. */
export const MAX_FEL_RETRIES = 2;
const RETRY_PREFIX = "fel-retry:";

export interface FelRetryState {
  /** The problems of the last withheld reply in each run still going. */
  readonly withheld: Map<RunId, readonly string[]>;
  /** Retries already sent since the user's last own message, per thread. */
  readonly retries: Map<ThreadId, number>;
}

export const makeState = (): FelRetryState => ({ withheld: new Map(), retries: new Map() });

export interface FelRetry {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly text: string;
}

/**
 * What one domain event means for retries: a retry to send when a run that ended with a withheld
 * reply completes, else null. A reply that passes, or a message the user writes, starts the count over.
 */
export function observe(state: FelRetryState, event: OrchestrationV2DomainEvent): FelRetry | null {
  if (event.type === "message.updated") {
    const message = event.payload;
    if (message.streaming) return null;
    if (message.role === "user" && !message.id.startsWith(RETRY_PREFIX)) {
      state.retries.delete(message.threadId);
    } else if (message.role === "assistant" && message.runId !== null) {
      const problems = FelResponse.withheldProblems(message.text);
      if (problems === null) state.withheld.delete(message.runId);
      else state.withheld.set(message.runId, problems);
    }
    return null;
  }
  if (event.type !== "run.updated") return null;
  const run = event.payload;
  if (
    run.status === "preparing" ||
    run.status === "queued" ||
    run.status === "starting" ||
    run.status === "running" ||
    run.status === "waiting"
  ) {
    return null;
  }
  const problems = state.withheld.get(run.id);
  state.withheld.delete(run.id);
  // A run the user stopped, or one that failed, is not retried.
  if (problems === undefined || run.status !== "completed") return null;
  const attempt = (state.retries.get(run.threadId) ?? 0) + 1;
  if (attempt > MAX_FEL_RETRIES) return null;
  state.retries.set(run.threadId, attempt);
  return {
    threadId: run.threadId,
    runId: run.id,
    text: FelResponse.retryRequest(problems, attempt, MAX_FEL_RETRIES),
  };
}

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const state = makeState();
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        const retry = observe(state, event);
        if (retry === null) return Effect.void;
        return Effect.gen(function* () {
          // The thread may have left strict FEL mode while the run finished.
          if ((yield* FelResponse.repliesForThread(retry.threadId)) === null) return;
          yield* threads.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`${RETRY_PREFIX}${retry.runId}`),
            messageId: MessageId.make(`${RETRY_PREFIX}${retry.runId}`),
            threadId: retry.threadId,
            text: retry.text,
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "agent",
            creationSource: "server",
          });
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("orchestration-v2.fel-retry.dispatch-failed", {
              threadId: retry.threadId,
              cause,
            }),
          ),
        );
      }),
    );
  }),
);
