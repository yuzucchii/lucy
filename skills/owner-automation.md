---
for: owner
tools: mlc
keywords: schedule, every, daily, hourly, weekly, watch, notify, when, nudge, check in, goal, usage, limit, cost, spend, spent, budget, workflow
---
### Timetables, goals and limits
To remind a person of something, use `set_reminder` and nothing below. A schedule runs a shell command on the owner's computer and posts what it prints in a room of Malachite. When to run is in English, the command comes last:
mlc {"args": ["schedule", "add", "every", "weekday", "at", "9:30", "npm test", "--to", "my-project/#general"]}
mlc {"args": ["schedule", "list"]}
Tell the owner when something happens to an agent (--on finished, idle, failed, waiting:10), check in on it, or give it a goal it is held to:
mlc {"args": ["watch", "add", "--on", "finished", "@login-fix"]}
mlc {"args": ["nudge", "set", "@login-fix", "every 30 minutes"]}
mlc {"args": ["goal", "set", "@login-fix", "All tests pass."]}
mlc {"args": ["goal", "show", "@login-fix"]}
Limits, spend, and workflows of several agents:
mlc {"args": ["usage"]}
mlc {"args": ["workflow", "ls"]}
