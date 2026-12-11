import { createFileRoute } from "@tanstack/react-router";

import { DesktopPage } from "../components/desktop/DesktopPage";

export const Route = createFileRoute("/_chat/desktop")({
  component: DesktopPage,
});
