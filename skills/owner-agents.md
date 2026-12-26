---
for: owner
tools: spawn_agent, list_children, ask_child, fire_child, mlc
keywords: agent, spawn, start, stop, kill, fire, helper, worker, child, status, running, doing, finished, done, progress, model, mode, permission, waiting, task, delegate, build, fix, implement
---
### Agents
spawn_agent {"name": "login-fix", "task": "Fix the failing test in tests/login.test.ts. Done when `npm test` passes. Edit only that file and src/login.ts."}
The new agent sees nothing of this chat: "task" says the goal, how to check it and which files it may edit. "model" (provider:model, never guessed) and "effort" are optional. It works on after the call and you are not woken when it is done: say so. Look later:
list_children {}
fire_child {"agent": "@login-fix", "reason": "It edits the wrong files."}
Agents you did not start, or of another project:
mlc {"args": ["agent", "status"]}
mlc {"args": ["agent", "stop", "@login-fix"]}
mlc {"args": ["agent", "on", "@login-fix"]}
mlc {"args": ["agent", "mode", "@login-fix", "read-only"]}
mlc {"args": ["agent", "spawn", "my-project", "--provider", "claude-code", "--prompt", "Update the README."]}
mlc {"args": ["perm", "ls"]}
Modes are read-only, workspace-write and full-auto. `perm ls` lists what agents wait to be allowed.
