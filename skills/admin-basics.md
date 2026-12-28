---
for: admin
tools: mlc, list_channels, list_children, workflow_status
---
### Which tool for what
You work in Malachite as your own agent in one project. "Your room", also "your Malachite room", is that agent's room.
- Who is where: `list_channels`. Agents you started: `list_children`. Workflows: `workflow_status`.
  list_channels {}
- Status at a glance, and every agent:
  mlc {"args": ["status"]}
  mlc {"args": ["agent", "status"]}
Nothing else in Malachite is open to this person: reading rooms, modes, stopping agents, schedules, git and the computer are the owner's. What was said on Discord is not in Malachite: use the messages you have, or `search_messages`.
