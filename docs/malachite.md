# The bot and Malachite

For an owner who works with [Malachite](#set-up-malachite), an app for coding agents. Everything here is optional, and
the bot never installs or starts Malachite. The [shell](#the-shell) works without it.

> **Whoever gets into your Discord account can run commands on your computer.** Turn on two-factor sign-in there. If you
> lose a device, change your Discord password: that signs it out.

The bot's side of this is tested with stand-ins made from Malachite's source and help texts, **not yet with a running
Malachite**.

- [Two ways to be answered](#two-ways-to-be-answered)
- [Set up Malachite](#set-up-malachite)
- [Approve from Discord](#approve-from-discord)
- [What the model can do for you](#what-the-model-can-do-for-you)
- [The shell](#the-shell)
- [The commands](#the-commands)
- [Agent channels](#agent-channels)
- [A server at a URL](#a-server-at-a-url)
- [What only the owner can do](#what-only-the-owner-can-do)

## Two ways to be answered

`REPLY_MODE` in `.env` says who answers **you**. Everybody else is answered by the model at the gateway either way.

| | `gateway` (the default) | `agent` |
| --- | --- | --- |
| Who answers you | A model, paid at the AI Gateway | Your Malachite agent, on the model you gave it there |
| What it can do | Tools of Malachite, `mlc` and a shell. What changes something waits for **Run** | What its permission mode in Malachite allows, with its own shell and files. **Run** does not govern it |
| What it knows | The server's history, server notes and notes on people | Only what you write. Nothing of what others wrote |
| Admins | May start agents and give them work, if you let them | May only look: `/agents` and the status |

With `agent` you give up some things in your own answers: finding messages, links to them, reminders by asking, server
notes and notes on people. `/ask` with `quick:True` asks the model instead, which has them.

[Your Malachite agent in Discord](features/your-malachite-agent.md) describes what you see while the agent works,
**Stop**, files and what happens after a restart.

### Set up `gateway`

1. [Set up Malachite](#set-up-malachite).
2. Put the agent's id into `MALACHITE_AGENT_ID`. Leave `REPLY_MODE` empty.
3. Start the bot again.

### Set up `agent`

1. [Set up Malachite](#set-up-malachite) on the machine the bot runs on. A server at a URL does not do.
2. In Malachite, choose the agent's model. With Claude Code it answers on your Claude subscription. The bot holds no
   Claude login.
3. Choose the agent's permission mode. **Whatever that mode allows happens without a question in Discord.**
4. In `.env`, set `REPLY_MODE=agent` and `MALACHITE_AGENT_ID`. `DISCORD_OWNER_ID` and `AI_GATEWAY_API_KEY` are needed
   too: the model still answers everybody else.
5. Start the bot again, run `/init` and write in `#lucy`.

Good to know:

- **Everybody you let in can read `#lucy`**, so also your talk with the agent and what it asks to run. Nobody else can
  press the buttons. Write in a channel only you can see if that matters.
- The agent takes one message at a time. The bot waits up to 24 hours for an answer, `/ask` 14 minutes.
- Outside `#lucy` it gets up to ten of your own latest messages of the channel as background, each up to 500 characters.
- What you paste or quote yourself counts as yours, and the agent reads it.
- An agent that is off is turned on. What it says when no message of yours waits stays in Malachite.
- A message with `@name` in it still goes to this agent alone.

## Set up Malachite

Malachite is a program of its own, which this repository does not have. It has to run on the same machine as the bot.
**It does not run without a screen on Linux today**, so this takes a Mac. The steps follow Malachite's source and help
texts and **have not been tried on a Mac without a screen**.

1. **Install it** as its own README says. Put `mlc` on your `PATH` and start it with `mlc daemon`. It runs only while
   you are logged in: turn on automatic login, and keep the Mac from sleeping.
2. **Sign in to a provider of models:**
   - with an API key: `mlc keys set <provider> -` reads it from the terminal;
   - with a ChatGPT subscription from another computer: connect with `ssh -L 1455:127.0.0.1:1455 …`, run
     `mlc login openai --no-browser` and open the address it prints on your own computer;
   - with Claude Code: install `claude` and sign in with it.
3. **Make a project and the bot's agent.** The project's folder has to be there already. For `/push` it has to be a git
   repository with your remote as `origin`.

   ```sh
   git clone <address> ~/projects/demo
   mlc cat new demo ~/projects/demo
   mlc agent spawn demo -p <provider> --name discord-bot --mode read-only
   ```

   The last command prints the agent's id (`ag_…`). `mlc agent ls` shows it again.
4. **Fill in `.env`**: `MALACHITE_AGENT_ID`, and `MALACHITE_MLC_PATH` with what `command -v mlc` prints, if the bot does
   not find `mlc` on its `PATH`. A bot run by `launchd` often does not. `npm run setup` asks for the agent too.
5. **Check it** with `npm run malachite:check`. It starts no agent. It prints the version of `mlc`, the tools the agent
   has, and which of them run without asking.

### What the bot's agent decides

For Malachite's tools the bot acts as this one agent. Commands of `mlc` are not bound by it: they act as you.

- **Rights.** Its permission mode says what the tools may do, and agents it starts get the same mode. With `read-only`,
  Malachite refuses some of them and asks you in its own app before others. To allow more:
  `mlc agent mode <id> workspace-write`.
- **Model.** Agents it starts run on its model: `mlc agent set <id> --model claude-code:sonnet`.
- **Code.** They start from its branch, not from `main`. Have it merge `main` when they should see newer work.
- **Cost.** The summary of each finished agent wakes it, which uses its model.
- **Off.** Its tools are refused then. `mlc agent on <id>` turns it on.

Malachite makes `mlc mcp` for its own agents, not for other programs. An update of Malachite can break this.

## Approve from Discord

With `REPLY_MODE=agent` the bot shows you what your agent asks approval for, with **Allow once** and **Deny**.

- **Only you** can press them. That is checked at every press.
- A press answers this one request, once. There is no "always allow". A request that is answered already, is gone or
  belongs to another agent does nothing.
- **There are buttons only when the message shows the whole request.** Answer it in Malachite when it is too long, has
  ` ``` ` in it, or has a key that the bot blanked out. The same goes for requests shown before the bot was restarted.
- **One answer can cover more than you saw.** Malachite puts requests of the same kind together, such as two with `rm
  -rf`. If a second one comes while the first waits, one answer counts for both, and only the first is shown.
- **After two minutes** Malachite lets the agent go on without your answer. The buttons still work, and the agent is
  told. After such a late **Allow once**, the next command of that kind runs without asking, even with other file names.
- To have the agent wait for you instead: `mlc setting approvals.detach_after never`. That counts for all your agents.

Plans and questions of the agent are shown too, but answered in Malachite.

## What the model can do for you

With `REPLY_MODE=gateway`, just ask: "what are the agents doing?", "tell the reviewer to look at the login fix". The
model picks the tools by itself, up to 8 rounds and 16 calls for one request.

**What only reads runs at once. Everything else waits for Run**, on a card that shows exactly what would run. Only
whoever asked can press it, once, within 5 minutes. Then the model goes on. A restart forgets cards that nobody pressed.

| | Commands of `mlc` |
| --- | --- |
| Run at once | What only looks: `status`, `version`, `auth`, `models`, `usage`, `ls`, `tail`, `search`, `grep`, `map`, `merge` without a branch, `setting <key>`; the lists and states of agents, projects, channels, workflows, goals, watches, schedules, permissions, skills and storage; `memory search`, `memory get`, `memory review`; `vcs log`, `branches`, `diff`, `status`, `deleted`, `conflicts`, `show`; any `--help` |
| Wait for **Run** | Everything else, such as `send`, `agent spawn`, `agent stop`, `agent mode`, `perm allow`, `cat new`, `cat rm`, `vcs merge`, `update apply`, `keys rm`; also commands and options the bot does not know |
| Never run, neither by the model nor with `/mlc` | What takes or shows a key: `login`, `keys ls`, `keys set`, `keys import`, `setting` of a key or token, `mcp-servers add` with `--env`, `--header` or `--bearer-env`. What asks questions or does not end: `daemon`, `subzero install`, `subzero uninstall`, `adk install`, `chat`, `mcp`, `tail -f`, `send --wait`, `agent spawn --chat`, and any `-` that waits for typed input |

`src/malachite/cliCommands.ts` has the whole list.

- **Malachite's own tools** follow the same rule. These run at once: `grep`, `list_channels`, `list_children`,
  `memory_get`, `memory_search`, `merge_conflicts`, `outline`, `read_channel`, `repo_map`, `search_symbols`,
  `show_version`, `skill_list`, `vcs_diff`, `vcs_status` and `workflow_status`. All others wait, `read_file` and the web
  tools too: they can open any file or send text to the internet.
- **What the model reads there is shown to others.** It goes to the provider of the model, and whoever can read the
  channel sees the answer and the cards. Use `/ask` with `private:True` for what is not for everybody.
- **Other people's messages are part of what the model reads.** They cannot get a change past the button. They can try
  to talk the model into reading something and telling it. Look at what you are asked to run.
- A command gets no input and is stopped after 60 seconds. It never starts Malachite's daemon. It is not given variables
  of the bot that are named like a key, token, secret or password. Their values, and what looks like a key, are blanked
  out of what it prints. **That does not catch every secret.**
- A command that `mlc` does not have gets no card: the model is told so and tries again.
- When the model fails after tools have run, the reply lists what ran. It is not run again.

**Guides for the model.** The files in `skills/` tell it which tool does what, with examples. The header of each says
for whom it is (`owner` or `admin`), about which tools, and which words of a request call for it. A guide is only text:
it allows nothing and skips no button. They are read when the bot starts, and a broken header stops the start.

## The shell

You alone can have the model run a command line on the computer the bot runs on: "how full is the disk?" **Every command
waits for Run**, on a card that shows it word for word. This needs no Malachite. There is no shell on a computer without
`/bin/bash`, and none with `quick:True`.

- **It is not in a sandbox.** A command has the rights of the user the bot runs as. It can change, delete and read their
  files, `.env` included. Read a command before you press **Run**.
- It starts in your home folder, gets no input, is stopped after 60 seconds and leaves nothing running. If one part of a
  pipeline fails, the whole counts as failed.
- It gets none of the bot's keys, and it reads no file of your own shell. Known keys and what looks like one are blanked
  out of what it prints. A key in another form, such as base64, is not recognized.
- For more folders on the `PATH` or another place to start, copy `bash_profile.example` to `bash_profile`. Put no keys
  there.
- In a container it runs inside the container.

## The commands

Everything done with these is kept in the record that `/access log` shows.

### /mlc

`/mlc command:agent status` runs what you would type after `mlc`, **as typed and without a further button**, also `cat
rm demo --yes`. Only you can use it, and only you see the output, unless you say `private:False`. There is no shell in
between: quotes group words, and `;`, `|`, `>`, `$` and `*` are ordinary characters. It works in the bot's folder.

### /spawn and /agents

- `/spawn task:Fix the login test in the shop project` shows you the exact task with a **Spawn** button. Nothing starts
  before you press it. The agent works in the project of the bot's agent. For another project, use
  `/mlc command:agent spawn <project> -p <provider> --prompt "…"`.
- `/agents` lists the latest ten agents started from Discord. `/agents name:shop-login` shows one with its result.

### /push

`/push project:demo branch:main` publishes a project to its git remote `origin`. It shows the command, and which files
it would delete, with a **Run** button. Without `branch` it goes to `malachite/main`.

- **It adds one commit**, with exactly the files of the project's `main` in Malachite, on top of what the branch has.
  Malachite's own history is not published. Merge finished work first: `/mlc command:vcs merge demo <branch>`.
- **The branch then has these files and no others.** What was added only on the remote, such as a file made on the
  website, is deleted by the commit. The card lists those files.
- The commit carries the git name and address of the project's folder (`git config user.name` and `user.email`). Without
  them nothing is pushed.
- Nothing is forced. If the branch has moved on, the push is refused: run `/push` again.
- The folder's own branches and files stay as they are, but for the branch `malachite/main`, which the export writes.
- `git push` has to work without a question for the user the bot runs as, for example with an SSH deploy key for that
  one repository. The bot never reads or shows it.
- A separate push address (`remote.origin.pushurl`) is not supported.

### From an idea to a push

1. `/spawn task:Add a health check`
2. `/agents` shows how it is doing. Agents commit to a branch of their own.
3. `/mlc command:vcs merge demo <branch>` brings that branch into `main`.
4. `/push project:demo branch:main`

## Agent channels

`/spawned` makes the category `spawned` with a channel for each agent that was started from Discord and that Malachite
still has. Run it again after starting more: it adds what is missing. It needs `MALACHITE_AGENT_ID` or
`MALACHITE_MCP_URL`.

- **Talk:** write in the channel, without a mention. What you write goes to the agent as typed, text only, with no
  button. The same goes for people with the permission **Agents**. With `REPLY_MODE=agent` only what you write is passed
  on.
- **Replies** come under the agent's name, about ten seconds after each is finished, also those from while the bot was
  off. They ping nobody. The first time, only the latest one is shown. Malachite cuts a message at 4,000 bytes; its app
  has the rest.
- **Who sees them:** you, people with the permission **Status**, the bot, and the server's administrators, who see every
  channel. If somebody else can see one, the bot holds the replies back until that is put right.
- It takes the permissions **Manage Channels** and **Manage Webhooks**, which the invite link asks for.
- The bot never deletes a channel. When an agent is gone, delete its channel yourself.

## A server at a URL

`MALACHITE_MCP_URL` connects to a Malachite MCP server over Streamable HTTP, instead of `mlc` on this machine. It takes
the place of `MALACHITE_AGENT_ID`: set one of them.

- **Malachite has no such server itself.** `mlc mcp` only talks to programs on the same machine, so this takes a bridge
  of your own, which has to ask for a token. Never put Malachite on a network without one.
- The address has to begin with `https`, and `MALACHITE_MCP_TOKEN` is required, unless the server is on the same
  machine. Put no name or password into the address.
- The bot refuses a server that does not call itself `malachite`.
- There is no `/mlc` and no `/push` then: both need `mlc` on the bot's machine. If the server is this same machine, set
  `MALACHITE_MLC_PATH` too.
- `REPLY_MODE=agent` does not work with it.

## What only the owner can do

The owner is whoever `DISCORD_OWNER_ID` names. No command, no permission and nothing written in chat changes that.
Nobody else can ever:

- run a command in the shell, use `/mlc`, or push;
- answer what your agent asks approval for, or stop it;
- have anything they write reach the agent that answers you;
- make agent channels, change the personality, or change who may do what.

You can give two permissions that reach Malachite, to a person and never to a role: **Status**, to see what agents are
doing, and **Agents**, to start them and give them work, each with a button of their own. An agent started like that has
the rights of the bot's agent, so give this only to people whom you would let give that agent a task. [Who may do
what](features/permissions.md) has the details.
