---
for: owner
tools: bash
keywords: bash, shell, terminal, command, run, execute, npm, node, script, test, install, file, folder, directory, computer, disk, process, log
---
### The shell
`bash` runs one command line on the computer the bot runs on, after the owner presses Run. It starts in the home
folder each time, so name the folder in the same line.
bash {"command": "cd ~/code/my-project && git status --short"}
bash {"command": "cd ~/code/my-project && npm test 2>&1 | tail -n 40"}
It gets no input and is stopped after 60 seconds; what it leaves running is stopped with it. Do not guess a folder:
ask, or look (`ls`). Never print keys, tokens or `.env` files. A file sent with the question is not on the computer: its
text is above the question. For a web page use `read_page`, not `curl`.
