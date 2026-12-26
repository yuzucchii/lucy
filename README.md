# Discord chatbot

A [Seyfert](https://seyfert.dev/) bot that answers from your server's chat history. It stores messages in a
SQLite database, finds them by typo-tolerant search and answers with `tencent/hy4.1-flash` through the
Vercel AI Gateway.

It is a private bot: only the people its owner allows get answers ([who may use it](#who-may-use-it)), and it does
not start while its Discord application is public. It keeps [short profiles](#profiles) of the people who write;
read what Discord's rules say about that before you run it.

## What you need, and where it runs

| You want | The bot runs on | Also needed |
| --- | --- | --- |
| Chat from the server's history | any machine with Node.js 26 (only tried on macOS) | a Discord application, a Vercel AI Gateway key |
| Projects, agents, commits and pushes from Discord | **a Mac**, next to Malachite | Malachite, git |

**Malachite does not run headless on Linux today.** Its process supervisor (`sub-zero`) does not build there, and
almost every `mlc` command refuses to work without it, among them creating a project and storing a provider key.
So a full setup needs a Mac as the server, for example a Mac mini or a rented Mac. There is no Dockerfile: a
container could not reach the Mac's Malachite.

## Set up from zero

You need [Node.js](https://nodejs.org/) 26 or newer (it brings `npm`), git, and a Discord server where you have the
**Manage Server** permission.

1. **Discord application.** In the [Developer Portal](https://discord.com/developers/applications) make an
   application. Under Bot, copy the token (Reset Token) and turn on **Message Content Intent** (Privileged Gateway
   Intents); without it Discord refuses the connection. Then make it private, or the bot will not start: under
   Installation set **Install Link** to **None** and save, then under Bot turn off **Public Bot** and save.
2. **AI Gateway key.** Make one in your Vercel account.
3. **Your Discord user id**: in Discord, Settings > Advanced > Developer Mode, then right-click your own name >
   Copy User ID.
4. **The bot.** On the machine that will run it:

   ```sh
   git clone <the address of this repository> chatbot
   cd chatbot
   npm install
   cp .env.example .env
   chmod 600 .env
   ```

   Fill in `.env`: at least `DISCORD_API_KEY`, `AI_GATEWAY_API_KEY` and `DISCORD_OWNER_ID`.
5. **Start it** with `npm start`. It prints the link that invites it to your server. Open the link signed in to the
   account that made the application: the application is private, so nobody else can add the bot.
6. **Allow people** with `/access add`. Until then only you get answers.

That is all for chat. For Malachite, go on below.

## Settings

Everything is set in `.env` (see [`.env.example`](.env.example)) or in the environment, which wins. Empty counts
as unset.

| Variable | What | Default |
| --- | --- | --- |
| `DISCORD_API_KEY` | The bot token | required |
| `AI_GATEWAY_API_KEY` or `VERCEL_AI_GATEWAY_API_KEY` | Vercel AI Gateway key | required |
| `DISCORD_OWNER_ID` | The bot's owner, who decides who else may use it | none: nobody has that level |
| `MODEL_ID` | The model, as the gateway names it | `tencent/hy4.1-flash` |
| `MODEL_REASONING_EFFORT`, `MODEL_TOOL_REASONING_EFFORT` | How long it may think: in chat, and after a tool call | `none`, `high` |
| `DATABASE_PATH` | The history | `data/chatbot.db` |
| `SOUL_PATH` | The personality; its folder must exist | `SOUL.md` |
| `PROFILES` | [Profiles](#profiles) of the people who write: `on` or `off` | `on` |
| `MALACHITE_AGENT_ID` | The Malachite agent the bot acts as over MCP | no MCP |
| `MALACHITE_MLC_PATH` | The `mlc` program | `mlc` on the `PATH` |
| `MALACHITE_MCP_URL`, `MALACHITE_MCP_TOKEN` | A Malachite MCP server at a URL instead, see below | none |

The bot keeps no other state that matters: back up the database, the personality and the `profiles` folder next to
the database (`data/profiles` unless `DATABASE_PATH` says otherwise).

## Who may use it

| Level | Given by | May |
| --- | --- | --- |
| owner | `DISCORD_OWNER_ID` | everything: `/access`, `/init`, `/soul`, `/mlc`, pushes, and any Malachite command or tool |
| admin | `/access add` by the owner | chat, `/agents` and Malachite's status, `/spawn` and messaging agents, each with their own button, and writing in the [agent channels](#agent-channels) |
| member | `/access add` by the owner | chat: mentions, replies, `/ask` and [`#lucy`](#the-lucy-channel) |
| anyone else | | nothing, except `/profile` about themselves |

- `/access add user:… level:…`, `/access remove user:…` and `/access list` are the owner's. Nobody else can change a
  level, their own included, and nothing written in chat, said by the model or noted in a profile counts.
- Someone who is not allowed gets no response at all. Their messages are still stored and can be found by others.
- A change counts at once: buttons that person was still waiting to press no longer work.
- The list is kept in the database. Without `DISCORD_OWNER_ID` nobody can change it.
- Discord does not know these levels, so everyone sees every command in the menu; for people who are not allowed it
  answers "The application did not respond".

## Profiles

For each person the bot keeps a short markdown file, `profiles/<user id>.md` next to the database: their role,
interests, preferences, skills and projects, as they said them themselves. The database indexes the files.

**Switching them off.** `PROFILES=off` stops all of it: nothing is noted and no answer uses a profile. Files that
exist stay until you or their subject delete them (`/profile view` and `/profile delete` keep working). Switched on
again, only messages written from then on are noted.

- **When.** After 20 new messages in a channel, or 6 hours after the oldest one waiting (checked when the next
  message arrives), the model reads them in one request. Only messages that arrived while the bot was running, only
  typed text, nothing from bots, and only what the author says about themselves. At most 40 details per person.
- **Never noted:** health, sexuality, religion, politics, finances and credentials. The model is told so, only the
  five categories above exist, and a word list drops what touches these subjects. **The word list knows English
  only, and no filter catches every way of saying something.**
- **Used** in answers about the person asking, people they name and people whose messages the answer draws on.
- **Visibility.** A detail stays as visible as the channel it was said in. It reaches an answer only if the person
  asking can read that channel and the answer is private, or posted in that channel or a thread of it, or every
  member of the server can read that channel.
- **Forgetting.** Deleting or editing a message, or deleting a channel, removes what was noted from it.
- **`/profile view`** shows you, and only you, what is noted about you. **`/profile delete`** deletes the file and
  its row and keeps a record of your id so that none is built again. Anyone may use both. Neither removes your
  messages from the stored history.

**Discord's rules.** The [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy)
has said not to use data from Discord's API to "profile Discord users, their identities, or relationships with other
users". Profiles appear to fall under that, whatever care is taken with them, and Discord can restrict or end an
application that breaks it. Read the current policy before you run the bot; the Developer Terms also ask for a
privacy policy and for deleting a user's data when they ask.

## Malachite on the server

These steps are for the Mac the bot runs on. The bot half is covered by tests with stand-ins; the Malachite steps
follow its source and help texts and **have not been tried on a headless Mac**.

1. **Install Malachite**, a separate program that this repository does not include, as its own README says (it is
   built with `cargo`). Put `mlc` on your `PATH`, and start
   it with `mlc daemon`. It runs as a LaunchAgent, so the user has to be logged in: turn on automatic login, and
   keep the Mac from sleeping.
2. **Sign in to a model provider**, over SSH:
   - an API key: `mlc keys set <provider> -`, which reads the key from the terminal's input;
   - a ChatGPT subscription: connect with `ssh -L 1455:127.0.0.1:1455 …`, run `mlc login openai --no-browser`
     and open the printed address on your own computer;
   - Claude Code: install `claude` and sign in with it.
3. **Set up git credentials** for the user the bot runs as, so that `git push` works without a question: for
   example an SSH deploy key that may write to that one repository. The bot never reads or shows them; it does not
   pass variables named like a token or key on to `git`.
4. **Make the project's folder** as a git repository with your remote as `origin`: `git clone <address>
   ~/projects/demo`. Malachite has no command that creates the folder, so this is done on the server.
5. **Create the project and the bot's agent:**

   ```sh
   mlc cat new demo ~/projects/demo
   mlc agent spawn demo -p <provider> --name discord-bot --mode read-only
   ```

   Put the id the second prints (`ag_…`) in `.env` as `MALACHITE_AGENT_ID`, and set `MALACHITE_MLC_PATH` to the
   full path of `mlc` (`command -v mlc`). Later projects can be made from Discord:
   `/mlc command:cat new <name> <full path of a folder>`.
6. **Check** with `npm run malachite:check`. It starts nothing and prints the version of `mlc`, the tools the agent
   is offered and which of them run without asking.

## Run it as a service

`npm start` ends with its terminal. To keep the bot running, build it once and give it to `launchd`:

```sh
npm run build
mkdir -p data
cp deploy/discord-chatbot.plist ~/Library/LaunchAgents/
```

In the copy, replace `/PATH/TO/chatbot` with the bot's folder and `/PATH/TO/node` with the output of
`command -v node`. Then:

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/discord-chatbot.plist
```

It logs to `data/bot.log`, is restarted when it ends, and starts again after a reboot once you are logged in.
`launchctl bootout gui/$(id -u)/discord-chatbot` stops it. After an update run `npm install && npm run build`,
then `launchctl kickstart -k gui/$(id -u)/discord-chatbot`.

## From project to push, in Discord

1. `/mlc command:agent spawn demo -p <provider> --prompt "add a health check"`, or `/spawn task:…` in the project
   of the bot's agent.
2. `/mlc command:agent ls demo` shows how it is doing. Agents commit their own work on a branch.
3. `/mlc command:vcs merge demo <branch>` brings that branch into the project's `main`.
4. `/push project:demo branch:main` exports the project, shows what would be pushed and a **Run** button. You can
   also ask the bot to publish it. Without `branch`, it goes to the branch `malachite/main`.

**A push adds one commit.** It holds exactly the files of the project's `main` and goes on top of the branch's
current head on `origin`, or has no parent when the branch does not exist. Malachite's own history is not published.

- The commit is authored and committed with the git identity of the project's folder (`git config user.name` and
  `user.email`); without one, nothing is pushed.
- **The branch ends up holding the export's files and no others.** Files added only on the remote, such as a
  `LICENSE` made on the website, are deleted by the commit; the card lists them before you press **Run**.
- Nothing is forced: if the branch moved on in the meantime, the push is rejected and you run `/push` again.
- The folder's branches, index and uncommitted files stay as they are. A separate push address
  (`remote.origin.pushurl`) is not supported.

## A server at a URL

`MALACHITE_MCP_URL` connects to a Malachite MCP server over Streamable HTTP instead of running `mlc mcp`. It must
be `https` unless it is on the same machine, and needs `MALACHITE_MCP_TOKEN` then, sent as a bearer token.
**Malachite itself has no such server** (`mlc mcp` speaks only over stdio), so this needs a bridge of your own,
which must ask for the token: never put an MCP endpoint or Malachite's socket on a network without that.
The bot refuses a server that does not call itself `malachite`. With a URL there is no `/mlc` and no `/push`,
because both need `mlc` on the bot's machine; if the server is that same machine, set `MALACHITE_MLC_PATH` too.

## Use

- Mention the bot, or reply to one of its messages.
- `/ask question:…`, with `private:True` to see the answer alone.
- Write in [`#lucy`](#the-lucy-channel), where no mention is needed.

The bot has no text commands: nothing typed in chat (`!soul reset` and the like) runs anything or changes a
setting. Commands are slash commands only.

Ask for a message ("find what someone said about the wfi pasword") and it is shown word for word, with author,
time and jump link: the bot inserts the stored text itself, the model only picks which message.

Slash commands are registered in each server the bot is in, so Discord shows them at once: when the bot starts and
when it joins a server. A server gets them again only when they changed, the bot joined it anew, or Discord no
longer has them all. None are registered globally, and global ones from an earlier version are removed at start. A
failed registration is tried again at the next start.

### No commands?

`npm start` prints one of these for each server, shortly after `is connected to Discord`:

- `Registered in server "…": /access /agents …` or `Already registered in server "…": …`: Discord has them. Reload
  the Discord app (Ctrl+R, or Cmd+R on a Mac). If they are still missing for someone, look under Server Settings >
  Integrations > your bot.
- `Discord refused to register …`: the bot was added without the `applications.commands` scope. Open the invite link
  in that line, add it again and restart it.
- `Discord rejected a command …` or `Could not register …`: Discord's answer follows.
- `The bot is in no server …`: open the invite link.

A command that shows but answers "The application did not respond" for you prints `Did not answer Discord user …`:
`DISCORD_OWNER_ID` is missing or not your id. If none of these lines appear at all, the bot did not get as far as
registering: read the last line it printed, and check that the code is up to date.

## The lucy channel

`/init` (owner only) makes a text channel `lucy` in which the bot answers every message of an allowed user, without a
mention, one answer at a time. What each level may do is the same as elsewhere. It answers nobody else, nothing from
bots or webhooks, and in no other channel without a mention.

- Run it again at any time: the channel made before is used again, also under a new name, and a deleted one is made
  anew. A channel you named `lucy` yourself is an ordinary channel.
- **Who sees it:** the owner, the people on the `/access` list who are in the server, the bot, and the server's own
  administrators, who see every channel.
- **Permissions:** the bot needs **Manage Channels**. Changing who sees the channel later also takes **Manage
  Roles**, which the invite link does not ask for. Without it, after `/access add` or `remove` the bot says which
  channel to change by hand.
- Everything written there goes to the model, so each message costs a request.

## Personality (owner only)

`SOUL.md` (or the file in `SOUL_PATH`) describes who the bot is and how it talks. Only the owner
(`DISCORD_OWNER_ID`) can use `/soul`, and only they see its answers.

- `/soul view` shows the personality in use.
- `/soul edit` opens a form with the current text; saving it writes `SOUL.md`.
- `/soul reset` deletes `SOUL.md`.

Until there is a `SOUL.md`, the short starter in `SOUL.example.md` is used. The file is read for every answer, so
editing it by hand works without a restart. It may hold 4,000 characters; of a longer file only the start is
used. It is added to the bot's instructions, after its fixed rules. What the bot may read and whom it can ping is
enforced in code, so no personality changes that. `SOUL.md` is gitignored: it stays on your machine.

## Malachite

The bot is Malachite's command line in Discord: it runs the real `mlc` on the same Mac, and can also use Malachite's
MCP tools. The owner can do all of it. An [admin](#who-may-use-it) can only look at status, and start or message
agents. For members the model is given no tools and the commands are refused.

An admin's agent is started by the bot's agent and has that agent's rights (see below), so make someone an admin only
if you would let them give that agent a task.

**Know what you hand out.** The owner can start agents and change projects on the server, so whoever gets into that
Discord account can run code there. Protect it with two-factor sign-in.

**`/mlc command:…`** runs what you would type after `mlc`, as typed and without a further button: `agent status`,
`cat rm demo --yes`. Only you see the output, unless you set `private:False`. There is no shell: quotes and
backslashes group words, and `;`, `|`, `>`, `$` and `*` are ordinary characters. Commands run in the bot's
directory.

**Talking to it.** Mention the bot, reply to it or use `/ask`: "what are the agents doing?", "tell the reviewer
to look at the login fix". The model picks the `mlc` commands itself, reads their `--help`, and uses the MCP tools
for what the command line lacks, up to 8 turns and 16 calls for one request.

What it chooses is sorted like this (`src/malachite/cliCommands.ts` and `cliPolicy.ts` for `mlc`,
`toolPolicy.ts` for MCP):

| | Commands |
| --- | --- |
| Run at once: they only read | `status`, `version`, `auth`, `models`, `capabilities`, `ls`, `tail`, `search`, `grep`, `map`, `index`, `merge` (the overview), `setting <key>`; `ls`, `status` and `show` of agents, projects, channels, posts, providers, workflows, goals, nudges, watches, schedules, permissions, skills, storage, processes and releases; `memory search/get/review`; `vcs log/branches/diff/status/deleted/conflicts/show`; any `--help` |
| Wait for a **Run** button showing the exact command | everything else: `send`, `agent spawn/stop/mode/set/…`, `perm allow/deny`, `policy …`, `cat new/rm`, `vcs commit/merge/undo`, `merge <branch>`, `update …`, `keys rm/use/test`; also any command or flag the bot does not know, and `--socket` |
| Never run, from the model or `/mlc` | credentials: `keys ls/set/import`, `login`, `mcp-servers add` with `--env`, `--header` or `--bearer-env`, `setting` of a key or token; interactive or long-running: `daemon`, `subzero install/uninstall`, `adk install`, `chat`, `mcp`, `tail -f`, `send --wait`, `agent spawn --chat`, any `-` that reads typed input |

- Only whoever asked can press a button, once, within 5 minutes; exactly that call runs. Then the model goes on.
  Restarting the bot forgets cards that were not pressed.
- `mlc` gets no input, never starts the daemon, is stopped after 60 seconds, and gets none of the variables whose
  names say they hold a key, token, secret or password. Those values, and text shaped like a credential, are blanked
  out of what it prints. Blanking by shape cannot know every kind of secret.
- MCP tools that only read run at once; every other one shows its arguments with a **Run** button. `read_file`, the
  web tools and the `code_*` tools are among those: they can open any file on the Mac, send text to the internet or
  run the project's build. **A file you let it read is shown in Discord and sent to the model's provider.**

**Commands.**

- `/spawn task:…` shows you the exact task with a **Spawn** button. Nothing starts before that. Discord keeps a
  command's text on one line.
- `/agents` lists the agents started from Discord; `/agents name:…` shows one with its result.

The model thinks before the turns that follow a tool call (the gateway offers this model only `none` and `high`);
plain chat is answered without. When tools are on offer, 6,000 of the 12,000 prompt tokens are kept for their
results, so the owner's answers see less chat history. The tool descriptions come on top.

**The bot's agent.** For its MCP tools the bot acts as one Malachite agent, through `mlc mcp` (set up above).
What that agent is decides what its MCP calls and the agents of `/spawn` may do. `mlc` commands are not bound by
it: they act as you.

- **Rights:** its permission mode decides what its calls may do, and the agents it starts get the same one. In
  `read-only`, Malachite refuses `merge_branch` into main, `convert_media` and `remove_background`, and asks you in
  its own app before `delete_file`, `stage_ui_build` and usually before `run_code` runs a program. To allow more:
  `mlc agent mode <id> workspace-write`.
- **Approvals:** a call that Malachite itself asks you about waits there for two minutes, then tells the bot that
  it is held.
- **Model:** they run on its model (`mlc agent set <id> --model claude-code:sonnet`).
- **Code:** they start from its branch, not from `main`. Have it merge `main` when they should see newer work.
- It is woken by each finished agent's summary, which uses its model. If it is offline, its tools are refused
  (`mlc agent on <id>`).

Malachite documents `mlc mcp` for its own agents, not for outside programs, so an update of Malachite can break
this.

## Agent channels

`/spawned` (owner only) makes a category `spawned` with one channel for each agent that the bot started (`/spawn`, or
`spawn_agent` through the model) and that Malachite still has. Agents started in any other way are left out. Run it
again after starting agents: it adds what is missing and makes nothing twice. It needs `MALACHITE_AGENT_ID` or
`MALACHITE_MCP_URL`.

- **Talking:** write in an agent's channel; no mention is needed. What the owner or an admin writes goes to that agent
  as typed (text only), with no button. Nothing anyone else writes is passed on, nor anything from a bot or webhook.
  The chatbot itself does not answer there.
- **Replies:** the agent's messages are posted through a webhook under its name, about ten seconds after each is
  finished, also those written while the bot was off. They ping nobody. The first time, only its latest one is shown.
  Malachite cuts a message at 4,000 bytes; the rest is in its app.
- **Who sees them:** the owner, the admins and the bot (and the server's own administrators, who see every channel).
  If anyone else is let into one of these channels, the bot holds its replies back until that is put right.
- **Permissions:** the bot needs **Manage Channels** and **Manage Webhooks**. The invite link it logs at start asks for
  both; for a bot that is in your server already, open that link again or add them to its role. Without **Manage
  Roles**, which the link does not ask for, it cannot change who sees a channel once made: after `/access add` or
  `remove` it says which channels to change by hand. Give it that permission if it should do this itself.
- The bot never deletes a channel or a webhook. An agent that is gone leaves its channel behind for you to delete.
- Each message to an agent also wakes the bot's own Malachite agent when the agent finishes, which uses its model.

## What is stored and searched

- Every message the bot sees is stored as it arrives; edits and deletions are applied.
- The first question in a channel reads its history: the newest 1,000 messages before answering, the rest in
  the background. It remembers how far it got and does not read the same stretch twice. Other channels only
  hold what arrived while the bot was running, until someone asks something there.
- Edits and deletions made **while the bot was not running** are not noticed.
- Nothing is pruned. [Profiles](#profiles) are kept beside the history.

## Who sees what

A search only covers channels and threads of the same server whose history the **person asking** can read.
The answer is posted where they asked: if someone with access to a private channel asks in a public one, the
answer can quote the private channel to everyone there. Use `/ask private:True` for such questions. Profile details
are held to a stricter rule, see [Profiles](#profiles).

The same goes for Malachite: what the model reads there for the owner, and the cards with a command or a call's
arguments, are seen by whoever can read the channel, unless asked with `/ask private:True`. `/mlc` is private unless
you say otherwise. The owner's prompt holds other
people's messages. They cannot get a change past the button, but they can try to talk the model into reading
something and putting it in its answer.

The questions, the chat excerpts chosen for them and what Malachite's commands and tools return to the model are sent to the AI Gateway and on
to the model's provider.
The gateway lists no zero-data-retention or no-training guarantee for this model.

## Development

```sh
npm run check   # type check, and no `any`, `@ts-ignore` or type assertions other than `as const`
npm test        # tests, with Discord and the model faked
npm run build   # compiles to dist/
npm run seed    # makes data/seed.db with example rows in every table; "npm run seed -- other.db" for another file
npm run bench   # seeds a throwaway database and times searches; "npm run bench -- 1000000" for a million
```

The seed only makes new files and refuses the bot's database. Limits such as the prompt token budget are in
`src/config.ts`.

## Database code

The bot reads and writes SQLite through [Prisma 7](https://www.prisma.io/docs/orm/v7) with the better-sqlite3
adapter. Each table has its own folder in `src/models/`: domain type, input types, Zod schema, mappers both ways,
repository, service and errors. `npm run build`, `check` and `test` generate the Prisma client into
`src/generated/`.

The bot creates the database itself, from `src/database/schema.ts`, because Prisma cannot express the FTS5 search
tables and triggers. **Never run `prisma migrate`, `prisma db push` or `prisma migrate reset` on the database.**
`prisma/schema.prisma` only describes what `schema.ts` makes. It was introspected with `prisma db pull` and then
corrected by hand (64-bit ids, the search tables' columns); pulling again would undo the corrections.

The `*_fts_config`, `*_fts_data`, `*_fts_docsize` and `*_fts_idx` models are the search index's internal tables.
Their code only reads them; writing to them corrupts search.
