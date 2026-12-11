import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { lastLines, plainTerminalText } from "../mcp/toolkits/terminal/handlers.ts";
import { make, type TerminalAccessAsk } from "./AgentTerminalAccess.ts";

const ask: TerminalAccessAsk = {
  threadId: "thread-1",
  threadTitle: "Fix the build",
  terminalId: "default",
  terminalLabel: "Terminal 1",
  pid: 42,
  access: "read",
  reason: "See the test failure",
};

// Private fork: an agent reaches a user's terminal only through a popup the user answers.
describe("AgentTerminalAccess", () => {
  it.effect("refuses when no window can show the popup", () =>
    Effect.gen(function* () {
      const access = yield* make();
      expect(yield* access.authorize(ask)).toBe("nobody");
    }),
  );

  it.effect("waits for the user's answer and remembers a per-shell grant", () =>
    Effect.gen(function* () {
      const access = yield* make();
      const events = yield* Queue.unbounded<ReadonlyArray<string>>();
      yield* access.requests.pipe(
        Stream.runForEach((event) =>
          Queue.offer(
            events,
            event.requests.map((request) => request.requestId),
          ),
        ),
        Effect.forkScoped,
      );
      // The popup list starts empty, which also means a window is watching.
      expect(yield* Queue.take(events)).toEqual([]);
      // Takes popup lists until a request shows, then until it is gone.
      const shown = Effect.gen(function* () {
        let ids = yield* Queue.take(events);
        while (ids.length === 0) ids = yield* Queue.take(events);
        return ids[0]!;
      });
      const closed = Effect.gen(function* () {
        let ids = yield* Queue.take(events);
        while (ids.length > 0) ids = yield* Queue.take(events);
      });

      const denied = yield* access.authorize(ask).pipe(Effect.forkScoped);
      yield* access.answer({ requestId: yield* shown, decision: "deny" });
      expect(yield* Fiber.join(denied)).toBe("denied");
      yield* closed;

      const write = { ...ask, access: "write" as const, input: "npm test\r" };
      const granted = yield* access.authorize(write).pipe(Effect.forkScoped);
      yield* access.answer({ requestId: yield* shown, decision: "terminal" });
      expect(yield* Fiber.join(granted)).toBe("granted");
      yield* closed;

      // Typing covers reading in the same shell, but not in a restarted one.
      expect(yield* access.authorize(ask)).toBe("granted");
      const restarted = yield* access.authorize({ ...ask, pid: 43 }).pipe(Effect.forkScoped);
      yield* access.answer({ requestId: yield* shown, decision: "once" });
      expect(yield* Fiber.join(restarted)).toBe("granted");
      yield* closed;
      // "Once" leaves nothing behind.
      const again = yield* access.authorize({ ...ask, pid: 43 }).pipe(Effect.forkScoped);
      yield* access.answer({ requestId: yield* shown, decision: "deny" });
      expect(yield* Fiber.join(again)).toBe("denied");
    }),
  );

  it.effect("gives up when the popup goes unanswered", () =>
    Effect.gen(function* () {
      const access = yield* make({ timeout: "1 minute" });
      const events = yield* Queue.unbounded<number>();
      yield* access.requests.pipe(
        Stream.runForEach((event) => Queue.offer(events, event.requests.length)),
        Effect.forkScoped,
      );
      expect(yield* Queue.take(events)).toBe(0);
      const pending = yield* access.authorize(ask).pipe(Effect.forkScoped);
      expect(yield* Queue.take(events)).toBe(1);
      yield* TestClock.adjust("2 minutes");
      expect(yield* Fiber.join(pending)).toBe("unanswered");
    }),
  );
});

describe("terminal output for agents", () => {
  it("strips colors and keeps the last redraw of a line", () => {
    expect(
      plainTerminalText("\u001b[32mok\u001b[0m\r\n10%\r50%\r100%\n\u001b]0;title\u0007$ "),
    ).toBe("ok\n100%\n$ ");
    expect(lastLines("a\nb\nc\n", 2)).toEqual({ output: "b\nc", truncated: true });
  });
});
