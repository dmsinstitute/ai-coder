import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  AuthTerminalOperateScope,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { CLOUD_CONNECT_SUBJECT, effectiveSessionScopes } from "./EnvironmentAuth.ts";

// Private fork: T3 Connect sessions can never manage access (approve devices, change approval).
describe("effectiveSessionScopes", () => {
  it("drops access:write from T3 Connect sessions only", () => {
    const connect = effectiveSessionScopes(CLOUD_CONNECT_SUBJECT, AuthStandardClientScopes);
    expect(connect).not.toContain(AuthAccessWriteScope);
    expect(connect).toContain(AuthTerminalOperateScope);
    expect(effectiveSessionScopes("one-time-token", AuthStandardClientScopes)).toContain(
      AuthAccessWriteScope,
    );
  });
});
