import { assert, it } from "@effect/vitest";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts";

import { WITHHELD_HEADING } from "../provider/felResponse.ts";
import { MAX_FEL_RETRIES, makeState, observe } from "./FelRetryWorker.ts";

const withheld = `${WITHHELD_HEADING}\n\n- line 1: FEL_NO_PARSE: no reading\n\nReply as written:\n\n> Sure`;

const message = (fields: { id: string; role: string; text: string; runId?: string | null }) =>
  ({
    type: "message.updated",
    payload: { threadId: "t1", streaming: false, runId: "r1", ...fields },
  }) as unknown as OrchestrationV2DomainEvent;

const run = (id: string, status: string) =>
  ({
    type: "run.updated",
    payload: { id, threadId: "t1", status },
  }) as unknown as OrchestrationV2DomainEvent;

it("asks again with the problems once a run with a withheld reply completes", () => {
  const state = makeState();
  assert.isNull(observe(state, message({ id: "a1", role: "assistant", text: withheld })));
  assert.isNull(observe(state, run("r1", "running")));
  const retry = observe(state, run("r1", "completed"));
  assert.equal(retry?.runId, "r1");
  assert.include(retry?.text ?? "", "line 1: FEL_NO_PARSE: no reading");
  assert.include(retry?.text ?? "", `retry 1 of ${MAX_FEL_RETRIES}`);
});

it("does not retry a reply that passed, a stopped run, or past the limit until the user writes", () => {
  const state = makeState();
  observe(state, message({ id: "a1", role: "assistant", text: withheld }));
  observe(state, message({ id: "a1", role: "assistant", text: "Every cat is an animal." }));
  assert.isNull(observe(state, run("r1", "completed")));

  observe(state, message({ id: "a2", role: "assistant", text: withheld, runId: "r2" }));
  assert.isNull(observe(state, run("r2", "interrupted")));

  for (let n = 1; n <= MAX_FEL_RETRIES; n++) {
    observe(state, message({ id: `b${n}`, role: "assistant", text: withheld, runId: `s${n}` }));
    // The server's own retry message does not reset the count.
    observe(state, message({ id: `fel-retry:s${n}`, role: "user", text: "retry" }));
    assert.isNotNull(observe(state, run(`s${n}`, "completed")));
  }
  observe(state, message({ id: "c1", role: "assistant", text: withheld, runId: "s9" }));
  assert.isNull(observe(state, run("s9", "completed")));

  observe(state, message({ id: "u1", role: "user", text: "Try again" }));
  observe(state, message({ id: "c2", role: "assistant", text: withheld, runId: "s10" }));
  assert.isNotNull(observe(state, run("s10", "completed")));
});
