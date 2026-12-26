---
for: owner
tools: bash
keywords: bash, shell, terminal, command, run, execute, npm, node, script, test, install, file, folder, directory, computer, disk, process, log
---
### The shell
`bash` runs one command line on the computer the bot runs on, after the owner presses Run. It starts in the home
folder each time, so name the folder in the same line. `mlc`, `node`, `npm` and `git` are on the PATH.
bash {"command": "cd ~/code/my-project && git status --short"}
bash {"command": "cd ~/code/my-project && npm test 2>&1 | tail -n 40"}
It gets no input and is stopped after 60 seconds; what it leaves running is stopped with it. Do not guess a folder:
ask, or look (`ls`). Never print keys, tokens or `.env` files.
