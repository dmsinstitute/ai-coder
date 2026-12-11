import { OrchestratorMcpFailure, type TerminalSummary, ThreadId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as AgentTerminalAccess from "../../../terminal/AgentTerminalAccess.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TerminalToolkit } from "./tools.ts";

const DEFAULT_LINES = 200;
const MAX_OUTPUT_CHARS = 60_000;

const fail = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

/** Drops colors, cursor moves and other control sequences so the agent reads plain text. */
export function plainTerminalText(raw: string): string {
  const withoutEscapes = raw
    // OSC sequences: ESC ] ... BEL or ESC \
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    // CSI sequences: ESC [ params final
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    // Other two-byte escapes.
    .replace(/\u001b[@-Z\\-_]/g, "");
  const lines = withoutEscapes.replace(/\r\n/g, "\n").split("\n");
  // A carriage return redraws the line; keep what was drawn last.
  return lines
    .map((line) => {
      const parts = line.split("\r");
      return parts.filter((part) => part.length > 0).at(-1) ?? "";
    })
    .join("\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

export function lastLines(text: string, count: number): { output: string; truncated: boolean } {
  const lines = text.replace(/\n+$/, "").split("\n");
  let output = lines.slice(-count).join("\n");
  let truncated = lines.length > count;
  if (output.length > MAX_OUTPUT_CHARS) {
    output = output.slice(-MAX_OUTPUT_CHARS);
    truncated = true;
  }
  return { output, truncated };
}

const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = yield* McpInvocationContext.requireThreadScope(scope, "Terminal access");
  return thread.thread.threadId;
});

const threadTerminals = Effect.fn("terminalTools.threadTerminals")(function* (threadId: string) {
  const terminals = yield* TerminalManager.TerminalManager;
  const snapshot = yield* Deferred.make<ReadonlyArray<TerminalSummary>>();
  const stop = yield* terminals.subscribeMetadata((event) =>
    event.type === "snapshot"
      ? Deferred.succeed(snapshot, event.terminals).pipe(Effect.asVoid)
      : Effect.void,
  );
  const all = yield* Deferred.await(snapshot).pipe(Effect.ensuring(Effect.sync(stop)));
  return all.filter((terminal) => terminal.threadId === threadId);
});

const pickTerminal = Effect.fn("terminalTools.pickTerminal")(function* (
  threadId: string,
  terminalId: string | undefined,
) {
  const terminals = yield* threadTerminals(threadId);
  if (terminalId !== undefined) {
    const found = terminals.find((terminal) => terminal.terminalId === terminalId);
    if (found === undefined) {
      return yield* fail(
        "invalid_request",
        `No terminal "${terminalId}" is open in this thread. Call t3_terminal_list.`,
      );
    }
    return found;
  }
  if (terminals.length === 1) return terminals[0]!;
  return yield* fail(
    "invalid_request",
    terminals.length === 0
      ? "The user has no terminal open in this thread. Ask them to open one in the terminal panel."
      : "This thread has several terminals. Pass `terminalId` from t3_terminal_list.",
  );
});

const authorize = Effect.fn("terminalTools.authorize")(function* (
  threadId: string,
  terminal: TerminalSummary,
  access: "read" | "write",
  reason: string,
  input?: string,
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const enabled = yield* settings.getSettings.pipe(
    Effect.map((value) => value.enableAgentTerminalAccess),
    Effect.orElseSucceed(() => false),
  );
  if (!enabled) {
    return yield* fail(
      "capability_denied",
      "Agent terminal access is turned off in T3 Code's settings.",
    );
  }
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const titles: Record<string, string> = yield* threads
    .getThreadTitles([ThreadId.make(threadId)])
    .pipe(Effect.orElseSucceed(() => ({})));
  const access_ = yield* AgentTerminalAccess.AgentTerminalAccess;
  const outcome = yield* access_.authorize({
    threadId,
    threadTitle: titles[threadId] ?? "",
    terminalId: terminal.terminalId,
    terminalLabel: terminal.label,
    pid: terminal.pid,
    access,
    reason,
    input,
  });
  switch (outcome) {
    case "granted":
      return;
    case "denied":
      return yield* fail("capability_denied", "The user declined terminal access.");
    case "unanswered":
      return yield* fail(
        "capability_denied",
        "The user did not answer the terminal access popup in time. Ask in chat before trying again.",
      );
    case "nobody":
      return yield* fail(
        "capability_denied",
        "No T3 Code window is open to approve terminal access. Ask the user to open T3 Code.",
      );
  }
});

const readHistory = Effect.fn("terminalTools.readHistory")(function* (
  threadId: string,
  terminalId: string,
) {
  const terminals = yield* TerminalManager.TerminalManager;
  const history = yield* Deferred.make<string>();
  const stop = yield* terminals
    .observeStream({ threadId, terminalId }, (event) =>
      event.type === "snapshot"
        ? Deferred.succeed(history, event.snapshot.history).pipe(Effect.asVoid)
        : Effect.void,
    )
    .pipe(Effect.mapError((error) => fail("orchestration_error", error.message)));
  return yield* Deferred.await(history).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(5),
      orElse: () => Effect.fail(fail("orchestration_error", "The terminal did not answer.")),
    }),
    Effect.ensuring(Effect.sync(stop)),
  );
});

export const layer = McpToolAccess.toLayer(TerminalToolkit, {
  t3_terminal_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const threadId = yield* callerThread;
      const terminals = yield* threadTerminals(threadId);
      return {
        terminals: terminals.map((terminal) => ({
          terminalId: terminal.terminalId,
          label: terminal.label,
          cwd: terminal.cwd,
          status: terminal.status,
          hasRunningCommand: terminal.hasRunningSubprocess,
        })),
      };
    }),
  ),
  t3_terminal_read: McpToolAccess.readsAsCaller(({ terminalId, reason, lines }) =>
    Effect.gen(function* () {
      const threadId = yield* callerThread;
      const terminal = yield* pickTerminal(threadId, terminalId);
      yield* authorize(threadId, terminal, "read", reason);
      const raw = yield* readHistory(threadId, terminal.terminalId);
      return {
        terminalId: terminal.terminalId,
        ...lastLines(plainTerminalText(raw), lines ?? DEFAULT_LINES),
      };
    }),
  ),
  t3_terminal_write: McpToolAccess.actsAsCaller(({ terminalId, reason, text, enter }) =>
    Effect.gen(function* () {
      const threadId = yield* callerThread;
      const terminal = yield* pickTerminal(threadId, terminalId);
      if (terminal.status !== "running") {
        return yield* fail("invalid_request", "That terminal's shell is not running.");
      }
      const data = enter === true ? `${text}\r` : text;
      yield* authorize(threadId, terminal, "write", reason, data);
      const terminals = yield* TerminalManager.TerminalManager;
      yield* terminals
        .write({ threadId, terminalId: terminal.terminalId, data })
        .pipe(Effect.mapError((error) => fail("orchestration_error", error.message)));
      return { terminalId: terminal.terminalId, written: true };
    }),
  ),
});
