import { memo } from "react";

import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

/** The group's sidebar tree row; its thread rows name it as their parent. */
export function sidebarChatGroupRowId(name: string) {
  return `chat-group:${name}`;
}

/** A chat group header in the sidebar: the group name, its count, and a chevron to fold it. */
export const SidebarChatGroupHeader = memo(function SidebarChatGroupHeader(props: {
  name: string;
  count: number;
  collapsed: boolean;
  onToggle: (name: string) => void;
}) {
  return (
    <li
      data-testid="sidebar-chat-group"
      data-thread-selection-safe
      className="relative mx-0.5 mt-2 h-9 list-none border-t border-sidebar-border pt-1 first:mt-0"
    >
      <CollapsibleSectionHeader
        data-sidebar-row={sidebarChatGroupRowId(props.name)}
        onClick={() => props.onToggle(props.name)}
        expanded={!props.collapsed}
        tone="emphasized"
        accessory={<span className="font-normal tabular-nums">{props.count}</span>}
      >
        {props.name}
      </CollapsibleSectionHeader>
    </li>
  );
});
