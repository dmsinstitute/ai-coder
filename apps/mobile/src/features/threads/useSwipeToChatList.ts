import { useRoute } from "@react-navigation/native";
import { useCallback, useMemo } from "react";
import { Platform } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import { runOnJS } from "react-native-reanimated";

import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSidebarToggle } from "../layout/useSidebarToggle";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";

// A deliberate rightward swipe: far enough, or quick enough, and mostly horizontal so the
// conversation still scrolls vertically.
const ACTIVATE_DISTANCE = 30;
const VERTICAL_TOLERANCE = 20;
const OPEN_DISTANCE = 90;
const OPEN_VELOCITY = 700;

/**
 * Swiping right on a thread opens the chat list: it goes back to the list on a phone, and shows
 * the hidden sidebar where the list sits beside the thread. The gesture is disabled where it has
 * nothing to open or iOS's native back swipe already covers it; it is never removed, since
 * swapping the detector out would remount the thread and its composer.
 */
export function useSwipeToChatList() {
  const routeName = useRoute().name;
  const sidebar = useSidebarToggle();
  const { layout, revealPrimarySidebar } = useAdaptiveWorkspaceLayout();
  const goBackToList = useWorkspaceBackNavigation();

  const openChatList = useCallback(() => {
    if (sidebar) {
      if (!sidebar.visible) revealPrimarySidebar();
      return;
    }
    if (layout.variant === "compact") goBackToList();
  }, [sidebar, revealPrimarySidebar, layout.variant, goBackToList]);

  const enabled = swipeEnabled({
    routeName,
    sidebarVisible: sidebar ? sidebar.visible : null,
    compact: layout.variant === "compact",
  });
  return useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan creates a native gesture.
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetX(ACTIVATE_DISTANCE)
        .failOffsetY([-VERTICAL_TOLERANCE, VERTICAL_TOLERANCE])
        .onEnd((event) => {
          if (event.translationX > OPEN_DISTANCE || event.velocityX > OPEN_VELOCITY) {
            runOnJS(openChatList)();
          }
        }),
    [enabled, openChatList],
  );
}

function swipeEnabled(input: {
  readonly routeName: string;
  /** Null where no sidebar sits beside the thread. */
  readonly sidebarVisible: boolean | null;
  readonly compact: boolean;
}) {
  // Only the Thread page itself; an embedded thread (beside a file) has its own navigation.
  if (input.routeName !== "Thread") return false;
  if (input.sidebarVisible !== null) return !input.sidebarVisible;
  // iOS pages already go back with the native full-width swipe (see the Thread route options).
  return input.compact && Platform.OS !== "ios";
}
