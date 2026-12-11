import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import {
  chatGroupNames,
  chatGroupOf,
  chatGroupTagChanges,
  groupThreadsByChatGroup,
  normalizeChatGroupName,
} from "./chatGroups";

// The helpers only read the thread's id and tags.
const thread = (id: string, tags: string[] = []) =>
  ({ id, source: { tags } }) as unknown as EnvironmentThreadShell;

describe("chat groups", () => {
  it("reads the first group tag and ignores other tags", () => {
    expect(chatGroupOf(thread("a", ["private", "group:Work", "group:Home"]))).toBe("Work");
    expect(chatGroupOf(thread("b", ["private", "group:"]))).toBeNull();
    expect(chatGroupOf(thread("c"))).toBeNull();
  });

  it("splits threads into ungrouped and sorted groups, keeping their order", () => {
    const threads = [
      thread("1", ["group:work"]),
      thread("2"),
      thread("3", ["group:Alpha"]),
      thread("4", ["group:work"]),
    ];
    const { ungrouped, groups } = groupThreadsByChatGroup(threads);
    expect(ungrouped.map((entry) => entry.id)).toEqual(["2"]);
    expect(groups.map((group) => [group.name, group.threads.map((entry) => entry.id)])).toEqual([
      ["Alpha", ["3"]],
      ["work", ["1", "4"]],
    ]);
    expect(chatGroupNames(threads)).toEqual(["Alpha", "work"]);
  });

  it("moves a thread by removing its other group tags", () => {
    const grouped = thread("a", ["private", "group:Work", "group:Old"]);
    expect(chatGroupTagChanges(grouped, "Home")).toEqual([
      { tag: "group:Work", tagged: false },
      { tag: "group:Old", tagged: false },
      { tag: "group:Home", tagged: true },
    ]);
    expect(chatGroupTagChanges(grouped, "Work")).toEqual([{ tag: "group:Old", tagged: false }]);
    expect(chatGroupTagChanges(grouped, null)).toEqual([
      { tag: "group:Work", tagged: false },
      { tag: "group:Old", tagged: false },
    ]);
    expect(chatGroupTagChanges(thread("b"), null)).toEqual([]);
  });

  it("normalizes typed group names to fit a tag", () => {
    expect(normalizeChatGroupName("  Side\nprojects ")).toBe("Side projects");
    expect(normalizeChatGroupName("   ")).toBeNull();
    expect(normalizeChatGroupName("x".repeat(100))).toHaveLength(58);
  });
});
