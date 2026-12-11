import { useClientSettings } from "./useSettings";

/** Private fork: the user's choice to hide branches, worktrees, git actions and pull requests. */
export function useHideGit(): boolean {
  return useClientSettings((settings) => settings.hideGit);
}
