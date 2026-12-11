import { ClientSettingsSchema } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { withoutGitSurfaces } from "./hideGit";

// Private fork: "Hide Git" is on unless switched off, and drops only the pull request surfaces.
describe("Hide Git", () => {
  it("drops the pull request surfaces only when on", () => {
    const actions = [
      { label: "Terminal" },
      { label: "Diff" },
      { label: "Pull request" },
      { label: "Linked pull requests" },
    ];
    expect(withoutGitSurfaces(actions, false)).toEqual(actions);
    expect(withoutGitSurfaces(actions, true).map((action) => action.label)).toEqual([
      "Terminal",
      "Diff",
    ]);
  });

  it("is on for existing settings", () => {
    expect(Schema.decodeSync(ClientSettingsSchema)({}).hideGit).toBe(true);
  });
});
