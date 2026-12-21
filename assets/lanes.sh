#!/bin/sh
# The `lanes` command for this project, pinned to bmad-lanes __LANES_VERSION__.
#
# Written by `npx bmad-lanes install`; `bmad-lanes update` rewrites it, so change it there.
# Run it as `.lanes/lanes <verb>`. Plain `npx lanes` would fetch a different npm package,
# named `lanes`, so always go through this file.
here=$(dirname "$0")
if grep -Eq '"name"[[:space:]]*:[[:space:]]*"bmad-lanes"' "$here/../package.json" 2>/dev/null; then
  # bmad-lanes' own repository. When its version is the one pinned here, npx counts the checkout as
  # the installed package and finds no `lanes` in it, so npx is pointed at a folder that is no
  # package. Other projects don't get this: it would hide their .npmrc from npx.
  exec npx --yes --prefix "$here" --package="bmad-lanes@__LANES_VERSION__" -- lanes "$@"
fi
exec npx --yes --package="bmad-lanes@__LANES_VERSION__" -- lanes "$@"
