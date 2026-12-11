import { ProviderSetupError, type ProviderInstanceId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";

import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";
import * as PtyAdapter from "@t3tools/shared/PtyAdapter";

const TERMINAL_METHOD_ID = "claude-cli-login";
const TRANSCRIPT_LIMIT = 16_384;

/**
 * In-app sign-in for a Claude instance: runs `claude auth login` (and `claude auth logout`) in a
 * terminal shown in Settings, with the instance's own environment so each account
 * (CLAUDE_CONFIG_DIR) signs in to itself. Returns None where no PTY is available.
 */
export const makeClaudeAuth = Effect.fn("makeClaudeAuth")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly cwd: string;
  readonly configDir: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly onChanged: Effect.Effect<void>;
}) {
  const pty = yield* Effect.serviceOption(PtyAdapter.PtyAdapter);
  if (Option.isNone(pty)) return Option.none();
  const failure = (operation: string, detail: string, cause?: unknown) =>
    new ProviderSetupError({ instanceId: options.instanceId, operation, detail, cause });

  const spawn = (operation: string, args: ReadonlyArray<string>) =>
    pty.value
      .spawn({
        shell: options.binaryPath,
        args: [...args],
        cwd: options.cwd,
        cols: 80,
        rows: 24,
        env: options.environment,
      })
      .pipe(
        Effect.mapError((cause) =>
          failure(operation, "Could not start the Claude CLI in a terminal.", cause),
        ),
      );

  const authenticate = Effect.fn("ClaudeAuth.authenticate")(function* (
    _methodId: string,
    context: ProviderAuthFlow.ProviderAuthFlowContext,
  ) {
    const exited = yield* Deferred.make<number>();
    const output = yield* Queue.sliding<string>(64);
    const process = yield* spawn("start", ["auth", "login"]);
    const detachData = process.onData((data) => {
      Queue.offerUnsafe(output, data.slice(-TRANSCRIPT_LIMIT));
    });
    const detachExit = process.onExit(({ exitCode }) => {
      Deferred.doneUnsafe(exited, Effect.succeed(exitCode));
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        detachData();
        detachExit();
        try {
          process.kill();
        } catch {}
      }),
    );
    let transcript = "";
    let outputOffset = 0;
    const update = () =>
      context.setInteraction(
        { type: "terminal", id: "terminal", output: transcript, outputOffset },
        (response) =>
          response.type === "terminal"
            ? Effect.try({
                try: () => {
                  if (response.size) process.resize(response.size.cols, response.size.rows);
                  if (response.data) process.write(response.data);
                },
                catch: () => failure("respond", "The Claude sign-in terminal is no longer open."),
              })
            : Effect.void,
      );
    yield* update();
    yield* Queue.take(output).pipe(
      Effect.flatMap((data) => {
        outputOffset += data.length;
        transcript = (transcript + data).slice(-TRANSCRIPT_LIMIT);
        return update();
      }),
      Effect.forever,
      Effect.forkScoped,
    );
    if ((yield* Deferred.await(exited)) !== 0)
      return yield* failure("start", "`claude auth login` did not finish successfully.");
    yield* context.verifying;
    yield* options.onChanged;
  });

  const logout = Effect.scoped(
    Effect.gen(function* () {
      const exited = yield* Deferred.make<number>();
      const process = yield* spawn("logout", ["auth", "logout"]);
      const detachExit = process.onExit(({ exitCode }) => {
        Deferred.doneUnsafe(exited, Effect.succeed(exitCode));
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          detachExit();
          try {
            process.kill();
          } catch {}
        }),
      );
      if ((yield* Deferred.await(exited)) !== 0)
        return yield* failure("logout", "`claude auth logout` did not finish successfully.");
    }),
  ).pipe(
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () => Effect.fail(failure("logout", "Claude did not finish signing out in time.")),
    }),
    Effect.andThen(options.onChanged),
  );

  const controller = yield* ProviderAuthFlow.make({
    instanceId: options.instanceId,
    // Instances that share a config directory share one login.
    credentialBinding: { owner: "provider", key: `claude:${options.configDir}` },
    methods: Effect.succeed([
      {
        id: TERMINAL_METHOD_ID,
        name: "Claude CLI sign-in",
        description: "Runs `claude auth login` for this account in a terminal here.",
        type: "terminal" as const,
      },
    ]),
    defaultMethodId: TERMINAL_METHOD_ID,
    authenticate,
    logout,
  });
  return Option.some(controller);
});
