---
for: owner
tools: git_push, vcs_status, vcs_diff, mlc
keywords: commit, merge, branch, diff, change, push, publish, export, git, github, version, main, conflict, undo, history
---
### Versions and publishing
Malachite's version control is not git. `vcs_status` and `vcs_diff` show only your own uncommitted changes. A project's history, and what is not on main yet:
mlc {"args": ["vcs", "log", "my-project", "-n", "10"]}
mlc {"args": ["vcs", "branches", "my-project"]}
mlc {"args": ["vcs", "diff", "my-project", "main", "--stat"]}
mlc {"args": ["merge", "--project", "my-project"]}
Put a branch on main, or take main's last change back:
mlc {"args": ["merge", "agent/login-fix", "--project", "my-project"]}
mlc {"args": ["vcs", "undo", "my-project"]}
To publish to GitHub, use `git_push`: it exports and pushes in one step. `mlc vcs export` alone only writes a git commit on malachite/main in the project's repository.
git_push {"project": "my-project"}
