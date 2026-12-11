import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

/** Chat groups are thread tags with this prefix, so they sync like any other tag. */
const CHAT_GROUP_TAG_PREFIX = "group:";
const CHAT_GROUP_NAME_MAX_LENGTH = 64 - CHAT_GROUP_TAG_PREFIX.length;

function chatGroupTag(name: string): string {
  return `${CHAT_GROUP_TAG_PREFIX}${name}`;
}

/** A group name the user typed, or null when nothing usable is left after trimming. */
export function normalizeChatGroupName(input: string): string | null {
  const name = input
    .replace(/[\p{Cc}]/gu, " ")
    .trim()
    .slice(0, CHAT_GROUP_NAME_MAX_LENGTH)
    .trim();
  return name === "" ? null : name;
}

/** Every group tag on the thread; the first one names the group it shows under. */
function chatGroupTagsOf(thread: EnvironmentThreadShell): string[] {
  return (thread.source.tags ?? []).filter(
    (tag) => tag.startsWith(CHAT_GROUP_TAG_PREFIX) && tag.length > CHAT_GROUP_TAG_PREFIX.length,
  );
}

export function chatGroupOf(thread: EnvironmentThreadShell): string | null {
  const tag = chatGroupTagsOf(thread)[0];
  return tag === undefined ? null : tag.slice(CHAT_GROUP_TAG_PREFIX.length);
}

/** Group names in use by any of the threads, sorted for menus and the sidebar. */
export function chatGroupNames(threads: readonly EnvironmentThreadShell[]): string[] {
  const names = new Set<string>();
  for (const thread of threads) {
    const name = chatGroupOf(thread);
    if (name !== null) names.add(name);
  }
  return [...names].toSorted((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export interface ChatGroup {
  readonly name: string;
  readonly threads: readonly EnvironmentThreadShell[];
}

/** Splits threads into ungrouped ones and named groups, keeping each list's order. */
export function groupThreadsByChatGroup(threads: readonly EnvironmentThreadShell[]): {
  readonly ungrouped: readonly EnvironmentThreadShell[];
  readonly groups: readonly ChatGroup[];
} {
  const ungrouped: EnvironmentThreadShell[] = [];
  const byName = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const name = chatGroupOf(thread);
    if (name === null) {
      ungrouped.push(thread);
      continue;
    }
    const list = byName.get(name);
    if (list === undefined) byName.set(name, [thread]);
    else list.push(thread);
  }
  return {
    ungrouped,
    groups: chatGroupNames(threads).map((name) => ({ name, threads: byName.get(name)! })),
  };
}

/** The tag changes that move a thread into `group`, or out of every group when it is null. */
export function chatGroupTagChanges(
  thread: EnvironmentThreadShell,
  group: string | null,
): Array<{ readonly tag: string; readonly tagged: boolean }> {
  const target = group === null ? null : chatGroupTag(group);
  const changes = chatGroupTagsOf(thread)
    .filter((tag) => tag !== target)
    .map((tag) => ({ tag, tagged: false }));
  if (target !== null && !chatGroupTagsOf(thread).includes(target)) {
    changes.push({ tag: target, tagged: true });
  }
  return changes;
}
