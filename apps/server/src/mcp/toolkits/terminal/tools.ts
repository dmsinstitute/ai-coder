// Private fork: agents can use the terminals the user opened in their thread, after a popup.
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as AgentTerminalAccess from "../../../terminal/AgentTerminalAccess.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as ServerSettings from "../../../serverSettings.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    TerminalManager.TerminalManager,
    AgentTerminalAccess.AgentTerminalAccess,
    ServerSettings.ServerSettingsService,
  ],
};

const TerminalId = Schema.String.annotate({
  description: "From `t3_terminal_list`. Optional when the thread has one terminal.",
});

const Reason = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)).annotate({
  description: "Why you need it, shown to the user in the approval popup.",
});

export const TerminalSummary = Schema.Struct({
  terminalId: Schema.String,
  label: Schema.String,
  cwd: Schema.String,
  status: Schema.String,
  hasRunningCommand: Schema.Boolean,
});

const TerminalListTool = Tool.make("t3_terminal_list", {
  ...shared,
  description:
    "List the terminals the user opened in this thread's terminal panel. Reading or typing in one needs the user's approval in a popup each time it is asked.",
  success: Schema.Struct({ terminals: Schema.Array(TerminalSummary) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalReadTool = Tool.make("t3_terminal_read", {
  ...shared,
  description:
    "Read recent output of a terminal the user opened in this thread. Asks the user in a popup first; waits up to 3 minutes. Refused when declined.",
  parameters: Schema.Struct({
    terminalId: Schema.optional(TerminalId),
    reason: Reason,
    lines: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2000 })).annotate({
        description: "Last lines to return. Default 200.",
      }),
    ),
  }),
  success: Schema.Struct({
    terminalId: Schema.String,
    output: Schema.String,
    truncated: Schema.Boolean,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TerminalWriteTool = Tool.make("t3_terminal_write", {
  ...shared,
  description:
    "Type into a terminal the user opened in this thread, as if the user typed it. The popup shows the user the exact text first; waits up to 3 minutes. Set `enter` to press Enter after. Read the output afterwards with `t3_terminal_read`.",
  parameters: Schema.Struct({
    terminalId: Schema.optional(TerminalId),
    reason: Reason,
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)),
    enter: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({ terminalId: Schema.String, written: Schema.Boolean }),
})
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TerminalToolkit = Toolkit.make(TerminalListTool, TerminalReadTool, TerminalWriteTool);
