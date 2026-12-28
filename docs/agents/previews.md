# Vercel previews

Vercel deploys `main`, plus branches named `preview/...`; other branches and their PRs get no preview (`apps/frontend/vercel.json`). To preview the current commit:

```sh
commit=$(git commit-tree 'HEAD^{tree}' -p HEAD -m preview) &&
  git push -f origin "${commit}:refs/heads/preview/<slug>"
```

This pushes an empty commit on top of `HEAD` without touching your branch. Name the slug after your branch, because `-f` replaces whatever is on that preview branch. Keep the `&&`: with an empty `commit`, the push would delete the preview branch. A plain `HEAD:preview/<slug>` gets no preview if that commit was already pushed to another branch, because Vercel skips commits it has seen.

Each push there uses one of the 100 deployments a day that production shares, so make one only when the user or a ticket asks for it. Delete the remote branch when done.
