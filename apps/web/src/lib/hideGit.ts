// Private fork: "Hide Git" drops the pull request surfaces from the add-panel menus.
const GIT_SURFACE_LABELS: ReadonlySet<string> = new Set(["Pull request", "Linked pull requests"]);

export function withoutGitSurfaces<T extends { readonly label: string }>(
  actions: ReadonlyArray<T>,
  hideGit: boolean,
): ReadonlyArray<T> {
  return hideGit ? actions.filter((action) => !GIT_SURFACE_LABELS.has(action.label)) : actions;
}
