import { useEffect, useId, useState } from "react";
import { create } from "zustand";

import { normalizeChatGroupName } from "./sidebar/chatGroups";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

type Request = { readonly resolve: (name: string | null) => void };
const useRequest = create<{ request: Request | null }>(() => ({ request: null }));

/** Asks for a new chat group's name; null when the user cancels. */
export function requestChatGroupName(): Promise<string | null> {
  useRequest.getState().request?.resolve(null);
  return new Promise((resolve) => useRequest.setState({ request: { resolve } }));
}

function finish(name: string | null) {
  const request = useRequest.getState().request;
  useRequest.setState({ request: null });
  request?.resolve(name);
}

export function ChatGroupNameDialogHost() {
  const request = useRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves any pending group name request with null when the dialog host unmounts
  useEffect(() => () => finish(null), []);
  return request ? <ChatGroupNameDialog /> : null;
}

function ChatGroupNameDialog() {
  const id = useId();
  const [value, setValue] = useState("");
  const name = normalizeChatGroupName(value);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish(null);
      }}
    >
      <DialogPopup className="sm:max-w-sm">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (name !== null) finish(name);
          }}
        >
          <DialogHeader>
            <DialogTitle>New group</DialogTitle>
            <DialogDescription>The chat moves into this group in the sidebar.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Label htmlFor={`${id}-name`} className="flex flex-col items-stretch gap-2">
              Group name
              <Input
                id={`${id}-name`}
                autoFocus
                value={value}
                maxLength={58}
                onChange={(event) => setValue(event.target.value)}
              />
            </Label>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={name === null}>
              Create group
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
