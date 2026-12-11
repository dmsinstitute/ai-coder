// Stream JPEG frames and accept desktop input only for sessions with the corresponding scopes.
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Socket from "effect/socket/Socket";

import { authenticateMediaRequest } from "../auth/http.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ServerSettings from "../serverSettings.ts";
import { GNOME_DESKTOP_HELPER_SOURCE } from "./gnomeDesktopHelper.ts";

export const DESKTOP_STREAM_ROUTE_PREFIX = "/api/desktop-stream";
/** The owner has not turned remote desktop on. */
export const DESKTOP_DISABLED_CLOSE_CODE = 4403;
/** The host cannot capture its desktop; the reason carries a message for the user. */
export const DESKTOP_UNAVAILABLE_CLOSE_CODE = 4501;

const MAX_SOCKET_BUFFER_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_MESSAGE_BYTES = 8 * 1024;
const MAX_PENDING_INPUT_MESSAGES = 64;
const MESSAGE_INFO = 1;
const MESSAGE_FRAME = 2;
const MESSAGE_ERROR = 3;
const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

type HelperMessage =
  | { readonly _tag: "info"; readonly json: string }
  | { readonly _tag: "frame"; readonly data: Uint8Array }
  | { readonly _tag: "error"; readonly json: string };

/** Splits the helper's `[type][u32 length][payload]` stdout into messages. */
function makeHelperParser() {
  let buffer = new Uint8Array(0);
  return (chunk: Uint8Array): HelperMessage[] => {
    const merged = new Uint8Array(buffer.byteLength + chunk.byteLength);
    merged.set(buffer, 0);
    merged.set(chunk, buffer.byteLength);
    const messages: HelperMessage[] = [];
    let offset = 0;
    while (merged.byteLength - offset >= 5) {
      const view = new DataView(merged.buffer, merged.byteOffset + offset, 5);
      const kind = view.getUint8(0);
      const length = view.getUint32(1);
      if (merged.byteLength - offset - 5 < length) break;
      const payload = merged.slice(offset + 5, offset + 5 + length);
      offset += 5 + length;
      if (kind === MESSAGE_FRAME) messages.push({ _tag: "frame", data: payload });
      else if (kind === MESSAGE_INFO)
        messages.push({ _tag: "info", json: textDecoder.decode(payload) });
      else if (kind === MESSAGE_ERROR)
        messages.push({ _tag: "error", json: textDecoder.decode(payload) });
    }
    buffer = merged.slice(offset);
    return messages;
  };
}

const INPUT_TYPES = new Set(["move", "button", "scroll", "key", "text", "release"]);

/** Accepts only known message shapes, re-encoded, so the helper never sees arbitrary JSON. */
function sanitizeClientMessage(
  raw: unknown,
  canOperate: boolean,
): { readonly kind: "ack" } | { readonly kind: "helper"; readonly line: string } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const message = raw as Record<string, unknown>;
  if (message.type === "ack") return { kind: "ack" };
  const t = message.t;
  if (t === "config") {
    const config: Record<string, number> = {};
    for (const field of ["fps", "maxWidth", "quality"] as const) {
      const value = message[field];
      if (typeof value === "number" && Number.isFinite(value)) config[field] = value;
    }
    return { kind: "helper", line: JSON.stringify({ t, ...config }) };
  }
  if (typeof t !== "string" || !INPUT_TYPES.has(t) || !canOperate) return null;
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  switch (t) {
    case "move":
      return {
        kind: "helper",
        line: JSON.stringify({ t, x: number(message.x), y: number(message.y) }),
      };
    case "button":
      return typeof message.button === "string"
        ? {
            kind: "helper",
            line: JSON.stringify({ t, button: message.button, down: message.down === true }),
          }
        : null;
    case "scroll":
      return {
        kind: "helper",
        line: JSON.stringify({
          t,
          dx: Math.trunc(number(message.dx)),
          dy: Math.trunc(number(message.dy)),
        }),
      };
    case "key":
      return typeof message.key === "string" && message.key.length <= 32
        ? {
            kind: "helper",
            line: JSON.stringify({ t, key: message.key, down: message.down === true }),
          }
        : null;
    case "text":
      return typeof message.text === "string"
        ? { kind: "helper", line: JSON.stringify({ t, text: message.text.slice(0, 2000) }) }
        : null;
    default:
      return { kind: "helper", line: JSON.stringify({ t }) };
  }
}

const parseClientMessage = (chunk: Uint8Array | string): unknown => {
  const bytes = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.byteLength;
  if (bytes > MAX_INPUT_MESSAGE_BYTES) return null;
  const text = typeof chunk === "string" ? chunk : textDecoder.decode(chunk);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const closeWith = (
  writer: (event: Socket.CloseEvent) => Effect.Effect<void, Socket.SocketError>,
  code: number,
  reason: string,
) => writer(new Socket.CloseEvent(code, reason.slice(0, 120))).pipe(Effect.ignore);

// Request middleware owns tracing, including long-lived WebSocket sessions.
const handler = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (
    Option.isNone(url) ||
    url.value.pathname !== `${DESKTOP_STREAM_ROUTE_PREFIX}/ws` ||
    request.headers.upgrade?.toLowerCase() !== "websocket"
  ) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }
  const session = yield* authenticateMediaRequest(AuthTerminalReadScope);
  const canOperate =
    session.scopes.includes(AuthTerminalOperateScope) &&
    url.value.searchParams.get("interactive") !== "false";
  const settings = yield* ServerSettings.ServerSettingsService;
  const platform = yield* HostProcess.Platform;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const settingsChanges = yield* settings.subscribeChanges;
      const enabled = yield* settings.getSettings.pipe(
        Effect.map((value) => value.remoteDesktopEnabled),
        Effect.orElseSucceed(() => false),
      );
      const incoming = NodeHttpServerRequest.toIncomingMessage(request);
      // JPEGs are already compressed; without deflate every pending byte sits in the bounded socket buffer.
      delete incoming.headers["sec-websocket-extensions"];
      const transport = incoming.socket;
      const socket = yield* request.upgrade;
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;
      const writeClose = (event: Socket.CloseEvent) => writer.write(event);
      if (!enabled) {
        yield* closeWith(writeClose, DESKTOP_DISABLED_CLOSE_CODE, "Remote desktop is turned off.");
        return HttpServerResponse.empty();
      }
      if (platform !== "linux") {
        yield* closeWith(
          writeClose,
          DESKTOP_UNAVAILABLE_CLOSE_CODE,
          "Remote desktop currently supports Linux GNOME hosts only.",
        );
        return HttpServerResponse.empty();
      }

      const child = yield* spawner.spawn(
        ChildProcess.make("python3", ["-I", "-c", GNOME_DESKTOP_HELPER_SOURCE], {
          extendEnv: true,
          shell: false,
        }),
      );
      const input = yield* Queue.dropping<Uint8Array>(MAX_PENDING_INPUT_MESSAGES);
      yield* Stream.fromQueue(input).pipe(
        Stream.run(child.stdin),
        Effect.ignore,
        Effect.forkScoped,
      );
      const toHelper = (line: string) => Queue.offer(input, textEncoder.encode(`${line}\n`));
      // Without held input there is nothing to release, but ask anyway in case the helper outlives us briefly.
      yield* Effect.addFinalizer(() =>
        Queue.offer(input, textEncoder.encode('{"t":"release"}\n')).pipe(
          Effect.andThen(Queue.shutdown(input)),
          Effect.ignore,
        ),
      );
      yield* child.stderr.pipe(Stream.runDrain, Effect.ignore, Effect.forkScoped);

      const disconnectSlowViewer = Effect.sync(() => transport.destroy()).pipe(
        Effect.andThen(Effect.interrupt),
      );
      const write = (data: Uint8Array | string) =>
        Effect.suspend(() => {
          const bytes = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
          if (transport.writableLength + bytes + 14 > MAX_SOCKET_BUFFER_BYTES) {
            return disconnectSlowViewer;
          }
          return writer.write(data);
        });

      let inFlight = false;
      let pending: Uint8Array | null = null;
      const sendFrame = (data: Uint8Array) => {
        inFlight = true;
        return write(data);
      };
      const parse = makeHelperParser();
      const sendOutput = child.stdout.pipe(
        Stream.runForEach((chunk) =>
          Effect.forEach(
            parse(chunk),
            (message) => {
              switch (message._tag) {
                case "frame":
                  if (!inFlight) return sendFrame(message.data);
                  pending = message.data;
                  return Effect.void;
                case "info":
                  return write(`{"type":"info","screen":${message.json}}`);
                case "error":
                  return write(`{"type":"error","error":${message.json}}`);
              }
            },
            { discard: true },
          ),
        ),
        Effect.andThen(
          closeWith(
            writeClose,
            DESKTOP_UNAVAILABLE_CLOSE_CODE,
            "The desktop capture stopped. Reconnect to try again.",
          ),
        ),
      );
      const receive = Effect.fnUntraced(function* (chunk: Uint8Array | string) {
        const message = sanitizeClientMessage(parseClientMessage(chunk), canOperate);
        if (message === null) return;
        if (message.kind === "helper") {
          if (!(yield* toHelper(message.line))) return yield* disconnectSlowViewer;
          return;
        }
        const next = pending;
        inFlight = false;
        pending = null;
        if (next !== null) yield* sendFrame(next);
      });
      const receiveInput = reader.pull.pipe(
        Effect.flatMap((chunks) => Effect.forEach(chunks, receive, { discard: true })),
        Effect.forever,
      );
      yield* write(`{"type":"hello","canOperate":${canOperate ? "true" : "false"}}`);
      const closeWhenDisabled = settingsChanges.pipe(
        Stream.filter((value) => !value.remoteDesktopEnabled),
        Stream.take(1),
        Stream.runForEach(() =>
          closeWith(writeClose, DESKTOP_DISABLED_CLOSE_CODE, "Remote desktop is turned off."),
        ),
      );
      yield* Effect.raceFirst(Effect.raceFirst(sendOutput, receiveInput), closeWhenDisabled);
      return HttpServerResponse.empty();
    }),
  ).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty()));
});

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const services = yield* Effect.context<
      ServerSettings.ServerSettingsService | ChildProcessSpawner.ChildProcessSpawner
    >();
    yield* router.add(
      "GET",
      `${DESKTOP_STREAM_ROUTE_PREFIX}/*`,
      handler().pipe(Effect.provideContext(services)),
    );
  }),
);
