import type { MenuAction } from "@react-native-menu/menu";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useCallback, useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * The thread menu's "FEL replies" choice: Required makes every assistant reply in the thread
 * well-formed FEL in the server's FEL world model, checked by the server before it is shown.
 */
export function useThreadFelReplies(thread: {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
}) {
  const settings = useEnvironmentServerConfig(thread.environmentId)?.settings;
  const policies = settings?.threadFelResponsePolicies;
  // Servers without strict FEL replies send no policies; the menu then leaves the choice out.
  const required = policies === undefined ? undefined : (policies[thread.id] ?? null) !== null;
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "FEL replies update",
    reportFailure: false,
  });

  const menuItems = useMemo<MenuAction[]>(
    () =>
      required === undefined
        ? []
        : [
            {
              id: "fel-replies",
              title: "FEL replies",
              image: "checkmark.seal",
              subactions: [
                { id: "fel-replies:off", title: "Off", state: required ? "off" : "on" },
                { id: "fel-replies:on", title: "Required", state: required ? "on" : "off" },
              ],
            },
          ],
    [required],
  );

  const handleMenuEvent = useCallback(
    (event: string) => {
      if (event !== "fel-replies:on" && event !== "fel-replies:off") return false;
      const on = event === "fel-replies:on";
      const worldModelPath = settings?.felWorldModelPath.trim() ?? "";
      if (on && worldModelPath === "") {
        Dialog.alert(
          "Set the FEL world model first",
          "On the web app, open Settings → Threads and set FEL world model to a world model folder, for example /home/you/World_Model/GWM.",
        );
        return true;
      }
      void updateSettings({
        environmentId: thread.environmentId,
        input: {
          patch: { threadFelResponsePolicies: { [thread.id]: on ? { worldModelPath } : null } },
        },
      }).then((result) => {
        if (result._tag !== "Failure") return;
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          "Could not update FEL replies",
          error instanceof Error ? error.message : String(error),
        );
      });
      return true;
    },
    [settings?.felWorldModelPath, thread.environmentId, thread.id, updateSettings],
  );

  return { menuItems, handleMenuEvent };
}
