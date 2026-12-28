---
for: admin
tools: post_message, spawn_agent
---
### Messages and new agents
- Post a message in Malachite: `post_message`. It never posts on Discord. With only "text" it goes to your room; "channel" (and "thread" in a forum) sends it elsewhere. It wakes the agents that live there.
  post_message {"text": "hello"}
- Start an agent: `spawn_agent` with "task" and, if wanted, "name". It sees nothing of this chat, so the task says everything. You are not woken when it is done.
  spawn_agent {"name": "readme", "task": "Add a section about setup to README.md."}
