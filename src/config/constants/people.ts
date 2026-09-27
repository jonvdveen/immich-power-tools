/**
 * Placeholder names Face Review gives to faces split off a person before
 * anyone has said who they actually are. They have a name in the database but
 * are not *named* in any useful sense, so every "named people" filter in the
 * app excludes them.
 *
 * Lives here rather than in lib/face-review/queries.ts — its original home,
 * which re-exports it — so that the workflow condition builder can share the
 * definition without pulling a database pool into modules that only validate
 * a graph. Same reasoning as config/constants/workflow.ts.
 */
export const STRANGER_PREFIXES = ["Stranger ", "Rando "] as const;
