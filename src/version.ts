export interface BuildInfo {
  readonly version: string;
  readonly commit: string;
  /** ISO 8601 */
  readonly commitDate: string;
  /** Whether there were uncommitted changes. */
  readonly modified: boolean;
}

/** `vite.config.ts` fills this in. */
declare const __BUILD_INFO__: BuildInfo;

const REPO_URL = "https://github.com/kkysen/menu-images-app";

/** Fills in the version in the corner, which opens to show the commit it was built from. */
export function showVersion(details: HTMLDetailsElement) {
  const { version, commit, commitDate, modified } = __BUILD_INFO__;

  const summary = document.createElement("summary");
  summary.textContent = `v${version}${modified ? " (modified)" : ""}`;

  const link = document.createElement("a");
  link.href = `${REPO_URL}/commit/${commit}`;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = commit.slice(0, 7);
  const commitLine = document.createElement("div");
  commitLine.append("Commit ", link);

  const time = document.createElement("time");
  time.dateTime = commitDate;
  // In the user's own locale and time zone.
  time.textContent = new Date(commitDate).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });

  details.replaceChildren(summary, commitLine, time);
}
