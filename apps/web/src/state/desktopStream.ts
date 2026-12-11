// Private fork: access to the host's /api/desktop-stream socket (remote desktop).
import {
  type DeviceHubAccess,
  resolveDeviceHubAccess,
} from "@t3tools/client-runtime/state/deviceHubAccess";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom, AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "./session";

export const DESKTOP_STREAM_BASE_PATH = "/api/desktop-stream";
export const DESKTOP_DISABLED_CLOSE_CODE = 4403;
export const DESKTOP_UNAVAILABLE_CLOSE_CODE = 4501;

const desktopStreamAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return Effect.never;
      return resolveDeviceHubAccess({ prepared, hubBasePath: DESKTOP_STREAM_BASE_PATH });
    })
    .pipe(Atom.setIdleTTL(5_000), Atom.withLabel(`desktop-stream-access:${environmentId}`)),
);

/** Each WebSocket ticket works once, so every (re)connect asks for a fresh one. */
export function readDesktopStreamAccess(
  environmentId: EnvironmentId,
): Promise<DeviceHubAccess | null> {
  const atom = desktopStreamAccessAtom(environmentId);
  appAtomRegistry.refresh(atom);
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: true }).pipe(
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => null),
    ),
  );
}
