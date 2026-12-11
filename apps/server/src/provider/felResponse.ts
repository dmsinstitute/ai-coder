// @effect-diagnostics nodeBuiltinImport:off
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as path from "node:path";

import type { ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerSettings from "../serverSettings.ts";

/**
 * Strict FEL replies: a thread can require every assistant reply to be FEL sentences, one per line,
 * in a chosen world model's vocabulary. The model is told so when a turn starts, and each finished
 * reply is checked by `fel_response.py` (World_Model/tools) before it is published. A reply that
 * fails is replaced by the checker's problems, with the original quoted below them. Passing means
 * the wording is well formed FEL, not that the statements are true or adopted.
 */
export interface FelReplies {
  readonly worldModelPath: string;
  readonly toolsPath: string;
}

export const repliesForThread = Effect.fn("FelResponse.repliesForThread")(function* (
  threadId: ThreadId,
) {
  const service = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(service)) return null;
  const settings = yield* service.value.getSettings.pipe(Effect.orElseSucceed(() => null));
  const policy = settings?.threadFelResponsePolicies[threadId] ?? null;
  if (settings === null || policy === null) return null;
  return { worldModelPath: policy.worldModelPath, toolsPath: settings.felToolsPath.trim() };
});

const CheckerResult = Schema.Struct({
  ok: Schema.Boolean,
  examples: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String }))),
  errors: Schema.optional(Schema.Array(Schema.Unknown)),
});
type CheckerResult = typeof CheckerResult.Type;

// A finished reply arrives as both a message and a turn item; check it once.
const recent = new Map<string, { at: number; result: CheckerResult }>();
const RECENT_MS = 60_000;

export class FelCheckerError extends Schema.TaggedError<FelCheckerError>()("FelCheckerError", {
  message: Schema.String,
}) {}

const runChecker = (fel: FelReplies, operation: "context" | "response", text: string) =>
  Effect.tryPromise({
    try: (signal) =>
      new Promise<CheckerResult>((resolve, reject) => {
        const env = { ...process.env };
        if (fel.toolsPath !== "") {
          env.PYTHONPATH = [fel.toolsPath, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
        }
        const child = execFile(
          "python3",
          ["-m", "fel_response"],
          { timeout: 60_000, maxBuffer: 1024 * 1024, signal, env },
          (error, stdout, stderr) => {
            try {
              resolve(Schema.decodeUnknownSync(CheckerResult)(JSON.parse(stdout)));
            } catch {
              reject(error ?? new Error(stderr.trim() || "fel_response printed no result"));
            }
          },
        );
        child.stdin?.on("error", reject);
        child.stdin?.end(JSON.stringify({ worldModelPath: fel.worldModelPath, operation, text }));
      }),
    catch: (cause) => new FelCheckerError({ message: describe(cause) }),
  });

const check = Effect.fn("FelResponse.check")(function* (
  fel: FelReplies,
  operation: "context" | "response",
  text: string,
) {
  const key = createHash("sha256")
    .update(`${fel.toolsPath}\0${fel.worldModelPath}\0${operation}\0${text}`)
    .digest("hex");
  const now = yield* Clock.currentTimeMillis;
  for (const [stale, entry] of recent) if (now - entry.at > RECENT_MS) recent.delete(stale);
  const hit = recent.get(key);
  if (hit !== undefined) return hit.result;
  const result = yield* runChecker(fel, operation, text);
  recent.set(key, { at: yield* Clock.currentTimeMillis, result });
  return result;
});

function describe(error: unknown): string {
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const { statement, code, reason, suggestion } = error as Record<string, unknown>;
    const where = typeof statement === "number" ? `line ${statement + 1}: ` : "";
    const fix = typeof suggestion === "string" && suggestion !== "" ? ` (try: ${suggestion})` : "";
    if (typeof reason === "string")
      return `${where}${code ? `${String(code)}: ` : ""}${reason}${fix}`;
    if (typeof (error as { message?: unknown }).message === "string") {
      return String((error as { message: string }).message);
    }
  }
  return JSON.stringify(error);
}

/** What the model is told at the start of each turn in a thread with FEL replies on. */
export const instructions = Effect.fn("FelResponse.instructions")(function* (fel: FelReplies) {
  const examples = yield* check(fel, "context", "").pipe(
    Effect.map((result) => (result.examples ?? []).map((example) => example.text)),
    Effect.orElseSucceed((): string[] => []),
  );
  return [
    "Strict FEL reply mode is on for this thread. Write every reply as FEL sentences, one sentence per line, with no Markdown, bullets or other prose.",
    `Use only words defined in the world model at "${fel.worldModelPath}"; read its definitions when you need more. Do not change the world model to get a reply through. Tool calls and their results keep their normal formats.`,
    "The server checks each finished reply and shows its problems instead of the reply if it is not well-formed FEL. Passing means well formed, not true.",
    ...(examples.length > 0 ? ["Reference sentences from the world model:", ...examples] : []),
  ].join("\n");
});

export const WITHHELD_HEADING = "**Not well-formed FEL, so this reply was withheld.**";

/** The problems listed in a withheld reply, or null if the text is not one. */
export function withheldProblems(text: string): string[] | null {
  if (!text.startsWith(WITHHELD_HEADING)) return null;
  const end = text.indexOf("\nReply as written:");
  return (end === -1 ? text : text.slice(0, end))
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2));
}

/** The message that asks the model to try again after a withheld reply. */
export function retryRequest(problems: readonly string[], attempt: number, limit: number): string {
  return [
    `Your last reply was withheld because it is not well-formed FEL (automatic retry ${attempt} of ${limit}).`,
    ...problems.map((problem) => `- ${problem}`),
    "Write the reply again as FEL sentences, one per line, using only words the world model defines.",
  ].join("\n");
}

/** The reply to publish: the text itself if it is well-formed FEL, else the checker's problems. */
export const enforce = Effect.fn("FelResponse.enforce")(function* (fel: FelReplies, text: string) {
  const outcome = yield* check(fel, "response", text).pipe(
    Effect.map((result) => (result.ok ? null : (result.errors ?? []).map(describe))),
    Effect.catch((cause) => Effect.succeed([`The FEL checker could not run: ${cause.message}`])),
  );
  if (outcome === null) return text;
  const quoted = text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return [
    WITHHELD_HEADING,
    "",
    ...(outcome.length > 0 ? outcome : ["The checker rejected the reply."]).map(
      (problem) => `- ${problem}`,
    ),
    "",
    "Reply as written:",
    "",
    quoted,
  ].join("\n");
});
