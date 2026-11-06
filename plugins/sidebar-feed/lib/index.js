/**
 * Host half of dsh-claude-sidebar-feed.
 *
 * Deliberately empty: every effect this plugin has is a browser-side
 * presentation concern (the `sidebar.workspaces` slot occupant plus scoped
 * chrome CSS). There is no host state, no RPC surface, and no persistence.
 *
 * The module exists because the DSH plugin contract resolves both halves
 * from the package entry points, and `main` must resolve to something
 * loadable.
 */

export const name = "dsh-claude-sidebar-feed";

/** No host services are needed; the client half declares its own. */
export const inject = [];

export function apply() {
  // Intentionally empty — see the module doc.
}
