import { describe, expect, it } from "vite-plus/test";

import { terminalAccessCopy, visibleTerminalInput } from "./terminalAccess.logic";

const request = {
  requestId: "r1",
  threadId: "t1",
  threadTitle: "Fix the build",
  terminalId: "default",
  terminalLabel: "Terminal 1",
  access: "write" as const,
  reason: "Rerun the failing test",
  input: "npm test\r",
  requestedAt: "2026-11-25T00:00:00.000Z",
};

// Private fork: the terminal access popup must show exactly what the agent will do.
describe("terminal access popup", () => {
  it("shows Enter, tabs and control keys the agent would type", () => {
    expect(visibleTerminalInput("ls\t-la\r")).toBe("ls⇥-la⏎\n");
    expect(visibleTerminalInput("\u0003\u001b[A")).toBe("^C⎋[A");
  });

  it("names the thread, the terminal and what the agent wants", () => {
    expect(terminalAccessCopy(request).what).toContain("“Fix the build”");
    expect(terminalAccessCopy(request).title).toMatch(/type/);
    const read = terminalAccessCopy({ ...request, access: "read", threadTitle: " " });
    expect(read.title).toMatch(/read/);
    expect(read.what).toContain("A thread");
  });
});
