/**
 * Private fork: agents may read or type in a terminal the user opened in their thread, but
 * only after the user says yes in a popup. A request waits for an answer from a connected
 * T3 Code window; with no window open, or no answer in time, the agent is refused.
 */
import type {
  TerminalAccessAnswerInput,
  TerminalAccessDecision,
  TerminalAccessKind,
  TerminalAccessRequest,
  TerminalAccessRequestsEvent,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

/** How long a popup waits for the user before the agent is refused. */
export const TERMINAL_ACCESS_ANSWER_TIMEOUT = Duration.minutes(3);

export interface TerminalAccessAsk {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly terminalId: string;
  readonly terminalLabel: string;
  /** The shell's process id: a grant ends when the shell is replaced. */
  readonly pid: number | null;
  readonly access: TerminalAccessKind;
  readonly reason: string;
  readonly input?: string | undefined;
}

export type TerminalAccessOutcome = "granted" | "denied" | "unanswered" | "nobody";

interface Pending {
  readonly request: TerminalAccessRequest;
  readonly answer: Deferred.Deferred<TerminalAccessDecision>;
}

export class AgentTerminalAccess extends Context.Service<
  AgentTerminalAccess,
  {
    /** Waits for the user unless an earlier "until the shell exits" answer covers it. */
    readonly authorize: (ask: TerminalAccessAsk) => Effect.Effect<TerminalAccessOutcome>;
    readonly answer: (input: TerminalAccessAnswerInput) => Effect.Effect<void>;
    /** Pending requests, for windows that show the popup. */
    readonly requests: Stream.Stream<TerminalAccessRequestsEvent>;
  }
>()("t3/terminal/AgentTerminalAccess") {}

const grantKey = (ask: Pick<TerminalAccessAsk, "threadId" | "terminalId" | "pid">) =>
  JSON.stringify([ask.threadId, ask.terminalId, ask.pid]);

export const make = Effect.fn("AgentTerminalAccess.make")(function* (options?: {
  readonly timeout?: Duration.Input;
}) {
  const pending = yield* SubscriptionRef.make<ReadonlyArray<Pending>>([]);
  // Typing implies reading, so a write grant answers both.
  const grants = new Map<string, TerminalAccessKind>();
  let viewers = 0;
  let nextId = 0;

  const covered = (ask: TerminalAccessAsk) => {
    const grant = grants.get(grantKey(ask));
    return grant === "write" || grant === ask.access;
  };

  const authorize = Effect.fn("AgentTerminalAccess.authorize")(function* (ask: TerminalAccessAsk) {
    if (covered(ask)) return "granted" as const;
    if (viewers === 0) return "nobody" as const;
    const answer = yield* Deferred.make<TerminalAccessDecision>();
    nextId += 1;
    const now = yield* DateTime.now;
    const request: TerminalAccessRequest = {
      requestId: `terminal-access-${DateTime.toEpochMillis(now)}-${nextId}`,
      threadId: ask.threadId,
      threadTitle: ask.threadTitle,
      terminalId: ask.terminalId,
      terminalLabel: ask.terminalLabel,
      access: ask.access,
      reason: ask.reason,
      ...(ask.input === undefined ? {} : { input: ask.input }),
      requestedAt: DateTime.formatIso(now),
    };
    const entry: Pending = { request, answer };
    yield* SubscriptionRef.update(pending, (list) => [...list, entry]);
    const decision = yield* Deferred.await(answer).pipe(
      Effect.timeoutOption(options?.timeout ?? TERMINAL_ACCESS_ANSWER_TIMEOUT),
      Effect.ensuring(
        SubscriptionRef.update(pending, (list) => list.filter((item) => item !== entry)),
      ),
    );
    if (Option.isNone(decision)) return "unanswered" as const;
    if (decision.value === "deny") return "denied" as const;
    if (decision.value === "terminal") {
      const key = grantKey(ask);
      if (grants.get(key) !== "write") grants.set(key, ask.access);
    }
    return "granted" as const;
  });

  const answer = (input: TerminalAccessAnswerInput) =>
    SubscriptionRef.get(pending).pipe(
      Effect.flatMap((list) => {
        const entry = list.find((item) => item.request.requestId === input.requestId);
        return entry === undefined
          ? Effect.void
          : Deferred.succeed(entry.answer, input.decision).pipe(Effect.asVoid);
      }),
    );

  const requests = Stream.callback<TerminalAccessRequestsEvent>((queue) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          viewers += 1;
        }),
        () =>
          Effect.sync(() => {
            viewers -= 1;
          }),
      );
      yield* SubscriptionRef.changes(pending).pipe(
        Stream.runForEach((list) =>
          Queue.offer(queue, { requests: list.map((item) => item.request) }),
        ),
        Effect.forkScoped,
      );
    }),
  );

  return AgentTerminalAccess.of({ authorize, answer, requests });
});

export const layer = Layer.effect(AgentTerminalAccess, make());
