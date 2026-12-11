import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as AnalyticsService from "./AnalyticsService.ts";

// Private fork: analytics are removed. The layer is provided with no HTTP client, config or
// policy, so it has no way to send anything; recording must still succeed for its callers.
it.effect("drops events without needing an HTTP client", () =>
  Effect.gen(function* () {
    const analytics = yield* AnalyticsService.AnalyticsService;
    yield* analytics.record("thread.created", { provider: "claudeAgent" });
    yield* analytics.recordOwners([{ source: "claude", ownerId: "owner" }], "server");
    yield* analytics.flush;
    assert.ok(true);
  }).pipe(Effect.provide(AnalyticsService.layer)),
);
