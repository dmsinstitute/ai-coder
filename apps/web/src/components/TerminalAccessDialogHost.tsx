import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  type TerminalAccessDecision,
} from "@t3tools/contracts";
import { useState } from "react";

import { useEnvironments } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { terminalEnvironment } from "../state/terminal";
import { useAtomCommand } from "../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { terminalAccessCopy, visibleTerminalInput } from "./terminalAccess.logic";

/**
 * Private fork: an agent asked to read or type in a terminal the user opened in its thread.
 * Nothing happens until the user picks an answer here; closing the popup declines.
 */
export function TerminalAccessDialogHost() {
  const { environments } = useEnvironments();
  return environments.map((environment) =>
    environment.connection.phase === "connected" &&
    environment.serverConfig?.settings.enableAgentTerminalAccess !== false ? (
      <EnvironmentTerminalAccess
        key={environment.environmentId}
        environmentId={environment.environmentId}
      />
    ) : null,
  );
}

function EnvironmentTerminalAccess(props: { readonly environmentId: EnvironmentId }) {
  const canAnswer = useEnvironmentScope(props.environmentId, AuthTerminalOperateScope);
  return canAnswer ? <TerminalAccessDialog environmentId={props.environmentId} /> : null;
}

function TerminalAccessDialog({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const query = useEnvironmentQuery(
    terminalEnvironment.accessRequests({ environmentId, input: {} }),
  );
  const answer = useAtomCommand(terminalEnvironment.answerAccess);
  // Requests answered here stay hidden until the server drops them from the list.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const request = query.data?.requests.find((entry) => !answered.has(entry.requestId)) ?? null;

  const respond = (decision: TerminalAccessDecision) => {
    if (request === null) return;
    const requestId = request.requestId;
    setAnswered((current) => new Set(current).add(requestId));
    void answer({ environmentId, input: { requestId, decision } });
  };

  const copy = request === null ? null : terminalAccessCopy(request);
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) respond("deny");
      }}
    >
      <AlertDialogPopup>
        {request !== null && copy !== null ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{copy.title}</AlertDialogTitle>
              <AlertDialogDescription>{copy.what}</AlertDialogDescription>
            </AlertDialogHeader>
            {request.input === undefined ? null : (
              <pre className="mx-6 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted px-3 py-2 font-mono text-xs text-foreground">
                {visibleTerminalInput(request.input)}
              </pre>
            )}
            {request.reason.trim() ? (
              <p className="mx-6 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Why: </span>
                {request.reason}
              </p>
            ) : null}
            <AlertDialogFooter>
              <Button variant="outline" onClick={() => respond("deny")}>
                Deny
              </Button>
              <Button variant="outline" onClick={() => respond("terminal")}>
                {copy.keep}
              </Button>
              <Button onClick={() => respond("once")}>Allow once</Button>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogPopup>
    </AlertDialog>
  );
}
