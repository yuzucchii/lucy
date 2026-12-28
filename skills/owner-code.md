---
for: owner
tools: grep, search_symbols, repo_map, outline, memory_search, memory_get, mlc
keywords: code, file, function, class, symbol, bug, search, find, grep, source, implement, where, how does, test, repo, memory, decision, decided, remember, why
---
### Code and decisions
These look through code and the memory of agents. What people said on Discord is found with `search_messages` alone. In your project:
repo_map {"focus": "login"}
search_symbols {"query": "createClient"}
grep {"pattern": "TODO", "limit": 50}
outline {"path": "src/chat.ts"}
memory_search {"queries": ["database choice", "deployment"]}
A hit of `memory_search` in full: `memory_get` with its "id" (mem_…).
In another project, by its name:
mlc {"args": ["map", "my-project", "--focus", "login"]}
mlc {"args": ["search", "my-project", "createClient"]}
mlc {"args": ["grep", "my-project", "TODO"]}
mlc {"args": ["memory", "search", "my-project", "database"]}
