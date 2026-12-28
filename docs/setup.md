# Setting up and running the bot

For whoever hosts it. The bot is private: each host runs one of their own, with a Discord application of their own, and
nobody else can add it to a server.

- [What you need](#what-you-need)
- [Set it up](#set-it-up)
- [The first five minutes](#the-first-five-minutes)
- [All settings](#all-settings)
- [Run it for good](#run-it-for-good)
- [Update it](#update-it)
- [Back it up](#back-it-up)
- [When something does not work](#when-something-does-not-work)

## What you need

- **A computer that stays on**, with macOS or Linux and [Node.js](https://nodejs.org/) 26 or newer (it brings `npm`), or
  with Docker. So far the bot has only run on a Mac.
- **git**, to get the code and its updates.
- **A Discord server** in which you have the permission **Manage Server**.
- **A Vercel account** with a key for the AI Gateway. The gateway runs the model and is paid by use: see
  [what it costs](#what-it-costs).

[Malachite](malachite.md) is optional. The bot opens no port, so nothing has to be let through a firewall or router.

## Set it up

### With the wizard

```sh
git clone <the address of this repository> lucy
cd lucy
npm install
npm run setup
```

It asks one thing at a time, checks each answer and says where to click. At the end it writes `.env` and prints the link
that adds the bot to your server. Then start the bot with `npm start`.
[Setting the bot up](features/setup-wizard.md) says what it asks and checks.

### By hand

1. **The Discord application.** In the [Developer Portal](https://discord.com/developers/applications), choose **New
   Application**. Then, in this order:
   - Under **Installation**, set **Install Link** to **None** and save. Discord refuses the next step otherwise.
   - Under **Bot**, turn off **Public Bot**. The bot does not start while its application is public.
   - Under **Bot**, turn on **Message Content Intent** (Privileged Gateway Intents) and save. Discord does not let the
     bot connect without it.
   - Under **Bot**, press **Reset Token** and copy the token.
   - Under **General Information**, leave **Interactions Endpoint URL** empty. Otherwise no command reaches the bot.
2. **The gateway key.** Sign in at [vercel.com](https://vercel.com), open **AI Gateway**, then **API Keys**, and make a
   key. Vercel shows it only once.
3. **Your Discord user id.** In Discord, turn on Developer Mode under Settings > Advanced. Then right-click your name
   and choose **Copy User ID**.
4. **The settings.**

   ```sh
   cp .env.example .env
   chmod 600 .env
   ```

   Fill in `DISCORD_API_KEY`, `AI_GATEWAY_API_KEY` and `DISCORD_OWNER_ID`. All others may stay empty.
5. **Check it**, if you like: `npm run setup -- --check` asks nothing, changes nothing and says what is wrong.
6. **Start it** with `npm start`. It prints the invite link.

### The invite link

Open it signed in to the Discord account that made the application: nobody else can add the bot. Leave every permission
ticked. The bot asks for View Channels, Read Message History, Send Messages, Send Messages in Threads, Embed Links,
Attach Files, Add Reactions, Connect (for the text chat of voice channels), Manage Channels, Manage Roles and Manage
Webhooks.

**Manage Roles** is there for the bot's private channels alone: Discord wants it of whoever changes who sees a channel.
With it, they follow each change of the access list by themselves. The bot gives nobody a role. If you would rather keep
it, untick it: the bot then names the channels in which you have to change that by hand, each time.

## The first five minutes

Run these in your server:

1. **`/init`** makes `#lucy`, a private channel in which nobody has to mention the bot.
2. **`/access add who:@Sam level:member`** lets Sam use it. Until you add people it answers only you.
3. **`/status`** shows whether everything is all right, and what to do if it is not.

Before you let people in, read [What happens to what you write](privacy.md) and tell them. More:
[First steps](features/first-steps.md), [Who may do what](features/permissions.md), [Is everything all
right?](features/status.md), [Personality](features/personality.md) and [How the bot looks](look.md).

About `#lucy`:

- Everybody who may use the bot sees it, and so do the administrators of the server, who see every channel.
- Every message an allowed person writes there is a question, and each answer costs tokens.
- Run `/init` again at any time. It keeps the channel it made, also under a new name, and makes a new one if that is
  gone. A channel you call `lucy` yourself is an ordinary channel.

Nothing typed in chat is a command. There are slash commands, menus and buttons only.

## All settings

They stand in `.env`. A setting in the environment counts more than the same one in `.env`. One that is left empty
counts as unset. Start the bot again after a change.

### Discord and the owner

| Setting | What it is | When empty |
| --- | --- | --- |
| `DISCORD_API_KEY` | The bot's token | The bot does not start |
| `DISCORD_OWNER_ID` | Your Discord user id. The owner may do everything and alone decides who else may use the bot | Nobody is the owner, so nobody can be allowed |
| `BOT_STATUS` | The line under the bot's name, at most 128 characters | `Ask me anything · /help` |
| `TIME_ZONE` | The zone people mean when they name a time, such as `Europe/Berlin` | The zone of the machine, or `UTC` when it names none |

### The model

| Setting | What it is | When empty |
| --- | --- | --- |
| `AI_GATEWAY_API_KEY` | The key for the Vercel AI Gateway. `VERCEL_AI_GATEWAY_API_KEY` works too | The bot does not start |
| `REPLY_MODE` | Who answers the owner: `gateway`, a model, or `agent`, [your Malachite agent](malachite.md). The model answers everybody else either way | `gateway` |
| `MODEL_ID` | The model that answers, as the gateway names it | `tencent/hy4.1-flash` |
| `MODEL_REASONING_EFFORT` | How long it may think: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. A model supports only some of them | `none` |
| `MODEL_TOOL_REASONING_EFFORT` | The same, after it has used a tool | `high` |
| `DEEP_MODEL_ID` | The model for questions that take thinking | The one of `MODEL_ID` |
| `MODEL_FALLBACKS` | Models that answer when the first one fails: ids separated by commas, or `off` | `anthropic/claude-haiku-5.5` |
| `DATA_POLICY` | What the providers of a model may do with what they are sent: `no-training`, `no-retention` or `any`. See [Privacy](privacy.md#what-data_policy-changes) | `no-training` |
| `TRANSCRIBE_MODEL_ID` | The model that turns voice messages into text, or `off` | `openai/gpt-transcribe`; off with `DATA_POLICY=no-retention` |
| `WEB_SEARCH` | Whether the model may search the web and read pages: `on` or `off` | `on` |

[The gateway's list](https://vercel.com/ai-gateway/models) has all models. One that is to look at pictures has to be
able to see them. `npm run setup -- --check` looks up each model you set.

### What it keeps

| Setting | What it is | When empty |
| --- | --- | --- |
| `DATABASE_PATH` | The database. The notes on people go into the folder `profiles` next to it | `data/chatbot.db` |
| `SOUL_PATH` | The personality. Its folder must exist | `SOUL.md` |
| `PROFILES` | Short notes on the people who write: `on` or `off`. Read [what Discord says about that](privacy.md#discords-rules-on-notes-about-people) before you leave it on | `on` |

### Your computer and Malachite

| Setting | What it is | When empty |
| --- | --- | --- |
| `BASH_PROFILE_PATH` | Your settings for [the bot's shell](malachite.md#the-shell). `bash_profile.example` shows what can stand there | `bash_profile`, if there is one |
| `MALACHITE_AGENT_ID` | The Malachite agent the bot acts as (`ag_…`) | No tools of Malachite |
| `MALACHITE_MLC_PATH` | The program `mlc` | `mlc` on the `PATH`, if it is there. With `MALACHITE_MCP_URL`: none |
| `MALACHITE_MCP_URL` | A Malachite MCP server at a URL, instead of `MALACHITE_AGENT_ID`. Setting both stops the start | No such server |
| `MALACHITE_MCP_TOKEN` | The token for that server. Required unless it is on the same machine | No token is sent |

Relative paths start at the bot's folder.

### What it costs

- **The model** is paid by use at the gateway: for each question, and for the notes on people while they are on.
- **Voice messages**: 0.0045 dollars a minute with the default model.
- **Web searches** are free until 31 January 2027 and cost 5 dollars per 1,000 after that. **Pages** it reads cost 0.75
  dollars per 1,000.

These are Vercel's prices of December 2026. `/usage` shows you who asked how much, and `/access add` takes a daily limit
(`questions:10`).

## Run it for good

`npm start` ends with its terminal. Run **one** bot for each application and database, so stop it before you set up one
of these.

### On a Mac

```sh
npm run build
mkdir -p data
cp deploy/discord-chatbot.plist ~/Library/LaunchAgents/
```

In the copy, replace `/PATH/TO/chatbot` with the bot's folder and `/PATH/TO/node` with what `command -v node` prints.
Then:

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/discord-chatbot.plist
```

- It writes its log to `data/bot.log` and is started again when it ends.
- After a reboot it starts once you are logged in. Turn on automatic login if nobody sits at that Mac, and keep it from
  sleeping.
- `launchctl bootout gui/$(id -u)/discord-chatbot` stops it.

### On Linux

Build it with `npm run build`. Copy `deploy/lucy.service` to `/etc/systemd/system/`. In the copy, replace
`/PATH/TO/chatbot`, `/PATH/TO/node` and `USER`, the account that owns the bot's folder. That should not be root. Then:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now lucy
journalctl -u lucy -f
```

### In a container

Fill in `.env` first, with the wizard or by hand: the wizard needs Node.js on this machine. Then:

```sh
docker compose up -d --build
docker compose logs -f
```

- The database, the notes, the personality and `bash_profile` are in the volume `data`. **`docker compose down -v`
  deletes them.**
- `compose.yaml` sets `REPLY_MODE`, `MALACHITE_AGENT_ID` and the three paths itself, whatever `.env` says.
- A Malachite on the same machine is out of reach, so `/mlc`, `/push` and `REPLY_MODE=agent` do not work there. A
  [server at a URL](malachite.md#a-server-at-a-url) can be reached.
- The bot's shell runs inside the container.
- Files you add to `skills/` or `souls/` are part of the image: build it again.

## Update it

1. [Back it up](#back-it-up).
2. Get the new version and start it:

   | You run it with | Commands |
   | --- | --- |
   | `npm start` | `git pull`, `npm install`, `npm start` |
   | launchd | `git pull`, `npm install`, `npm run build`, `launchctl kickstart -k gui/$(id -u)/discord-chatbot` |
   | systemd | `git pull`, `npm install`, `npm run build`, `sudo systemctl restart lucy` |
   | Docker | `git pull`, `docker compose up -d --build` |

3. Look at the log, then run `/status`.

**What happens to the database.** The bot brings it up to date by itself when it starts. Never do that with Prisma's own
commands.

- Before it changes an existing database, it copies it. The copy lies next to it and has the old version in its name,
  such as `chatbot.v0-backup.db`. A further one gets a number: `chatbot.v0-backup-2.db`.
- The database is changed completely or not at all. If that fails, the bot does not start, says why and names the copy.
- The copies are never removed, and they still hold messages that people delete later. Delete them once the new version
  runs well.

**Back to an older version.** An older bot refuses a database that a newer one has changed. Stop the bot, move
`chatbot.db`, `chatbot.db-wal` and `chatbot.db-shm` away, rename the copy to `chatbot.db`, and start the older version.
What came in after the update is not in the copy.

## Back it up

Stop the bot first. While it runs, a part of what is new is in `chatbot.db-wal` and not in `chatbot.db`. Then copy:

- the folder `data`, with the database and the folder `profiles`;
- `SOUL.md` and `SOUL.md.previous.json`, if they are there;
- `bash_profile`, if you have one, and what you added to `souls/` or `skills/`;
- `.env`, in a safe place: it holds your keys.

If you set `DATABASE_PATH`, `SOUL_PATH` or `BASH_PROFILE_PATH`, take the files from there. In Docker:

```sh
docker compose stop
docker compose cp bot:/app/data ./backup
docker compose start
```

A backup is not encrypted and holds what people wrote, so keep it as carefully as the original. To go back, stop the
bot, put everything in its place and start it.

## When something does not work

Start with these two:

- **`npm run setup -- --check`** in the bot's folder, also when the bot does not start. It prints `ok` or `fix` for each
  point, with what to do.
- **`/status`** in your server, when the bot runs.

In the container without Node.js on the machine:
`docker compose run --rm bot node dist/scripts/setup.js --check`

### It does not start

The last lines it printed say why.

| It says | What to do |
| --- | --- |
| `its Discord application is public` | Under **Installation** set **Install Link** to **None** and save. Then under **Bot** turn off **Public Bot** and save |
| `has an "Interactions Endpoint URL"` | Empty that field under **General Information** and save |
| `it could not reach Discord` | Check the internet connection. A service starts the bot again by itself |
| `Discord rejected the token` | Under **Bot**, press **Reset Token** and put the new token into `DISCORD_API_KEY`. The old one stops working |
| `Enable "Message Content Intent"` | Turn it on under **Bot** and save |
| `Discord did not say whether its application is public` | Discord did not answer as it should. Try again a little later |
| `… is not set` or `… must be …` | Correct that setting in `.env` |
| `Another program keeps the database … locked` | Another bot uses the same database. Stop it |
| `A newer version of the bot wrote the database` | Start the newer version again, or [go back to the copy](#update-it) |

### There are no commands

The log has a line for each server, shortly after `is connected to Discord`:

- **`Registered in server …`** or **`Already registered in server …`**: Discord has them. Reload the Discord app
  (Ctrl+R, or Cmd+R on a Mac). If somebody still lacks them, look under Server Settings > Integrations > your bot.
- **`Discord refused to register …`**: the bot was added without its commands. Open the link in that line, add it again
  and restart it.
- **`Discord rejected a command …`** or **`Could not register …`**: Discord's answer follows. The next start tries
  again.
- **`The bot is in no server …`**: open the invite link.

If there is none of these lines, the bot did not get that far. Read the last line it printed.

### It is silent

- **"The application did not respond"** after a command. The log says `Did not answer Discord user …`: that person is
  not allowed. If it is you, `DISCORD_OWNER_ID` is missing or not yours. Discord does not know who may use the bot, so
  everybody sees the commands in the menu.
- **No answer to a message.** Outside `#lucy` people have to mention the bot or reply to it. It says nothing at all to
  people who are not allowed: `/access check who:@Sam` says why.
- **It cannot see the channel.** `/status`, asked there, names the permissions it lacks.

### It answers, but …

- **… it cannot find an old message.** The first question in a channel makes the bot read that channel's history, the
  latest messages first and older ones in the background. Ask again a little later. Channels in which nobody has asked
  yet only have what was written while the bot was running.
- **… it says that something failed.** Check your credit at the gateway and the log. When the gateway is too busy, the
  bot asks up to three more times, and then the models of `MODEL_FALLBACKS` can help.
- **… it knows messages that were deleted.** It does not notice what is deleted while it is off.
