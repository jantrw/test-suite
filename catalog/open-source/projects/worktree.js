// Inputs are normalized absolute POSIX paths, except the two metadata links.
// .git contains "gitdir: <path>". Its destination may contain a commondir
// file pointing to a shared directory. Each relative link belongs to the file
// declaring it. info/exclude is an optional list of exact worktree-relative
// paths. Entries are already relative to root. Keep them in their input order.
function visible(cwd, root, files, entries) {
  function resolve(base, path) {
    const parts = path.startsWith("/") ? [] : base.split("/").filter(Boolean);
    for (const part of path.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return "/" + parts.join("/");
  }
  const link = files[resolve(root, ".git")];
  const repo = link ? resolve(cwd, link.slice(8).trim()) : resolve(root, ".git");
  const shared = files[resolve(repo, "commondir")];
  const dir = shared ? resolve(cwd, shared.trim()) : repo;
  const ignored = files[resolve(dir, "info/exclude")] ?? [];
  return entries.filter(path => !ignored.includes(path));
}
