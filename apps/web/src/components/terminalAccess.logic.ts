import type { TerminalAccessRequest } from "@t3tools/contracts";

/** How the popup shows the text an agent will type: Enter and other keys made visible. */
export function visibleTerminalInput(input: string): string {
  return input
    .replace(/\r\n|\r|\n/g, "⏎\n")
    .replace(/\t/g, "⇥")
    .replace(/\u001b/g, "⎋")
    .replace(
      /[\u0000-\u0008\u000b-\u001f\u007f]/g,
      (char) => `^${String.fromCharCode(char.charCodeAt(0) + 64)}`,
    );
}

export function terminalAccessCopy(request: TerminalAccessRequest): {
  readonly title: string;
  readonly what: string;
  readonly keep: string;
} {
  const thread = request.threadTitle.trim() || "A thread";
  const terminal = request.terminalLabel.trim() || request.terminalId;
  return request.access === "write"
    ? {
        title: "Let the agent type in your terminal?",
        what: `The agent in “${thread}” wants to type this into “${terminal}”:`,
        keep: "Allow typing until this shell exits",
      }
    : {
        title: "Let the agent read your terminal?",
        what: `The agent in “${thread}” wants to read the recent output of “${terminal}”.`,
        keep: "Allow reading until this shell exits",
      };
}
