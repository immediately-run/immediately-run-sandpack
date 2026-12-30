import type { SandpackFS } from "@immediately-run/sandpack-client";

/** Not the name of one place: empty, or with an empty, `.` or `..` segment. */
const UNCLEAR_PATH = /^\/?$|\/\.{0,2}(\/|$)/;

const isAtOrBelow = (file: string, paths: Set<string>): boolean => {
  for (let end = file.length; end > 0; end = file.lastIndexOf("/", end - 1)) {
    if (paths.has(file.slice(0, end))) return true;
  }
  return false;
};

/**
 * Bring a file list up to date after changes at `paths`, which may be files or
 * folders, new, changed or gone. Reads only what is at those paths. Falls back
 * to listing the whole tree when a path is unclear or can't be read.
 *
 * Always returns a new array: consumers take that as "something changed".
 */
export const updateFileList = async (
  fs: Pick<SandpackFS, "list">,
  files: string[],
  paths: string[],
): Promise<string[]> => {
  if (paths.some((path) => UNCLEAR_PATH.test(path))) return fs.list();

  let found: string[] = [];
  try {
    for (const path of paths) found = found.concat(await fs.list(path));
  } catch {
    return fs.list();
  }

  const changed = new Set(paths);
  const others = files.filter((file) => !isAtOrBelow(file, changed));
  return Array.from(new Set(others.concat(found))).sort();
};
