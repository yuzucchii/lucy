# What happens to what you write

The first part is for members and short enough to be posted in a server. The second is for whoever hosts the bot.

## For members

**What Lucy keeps.** The messages in the channels Lucy can see, also from people she does not answer: text, name, time,
and the names and links of files. They are on the computer of the person who runs Lucy, who can read them. They stay
until they are deleted. Delete a message in Discord while Lucy is running, and it is deleted there too.

**What Lucy notes about you.** Short notes on what you say about yourself, such as hobbies. Lucy is told to
leave out health, religion, politics, sexuality and money, but can make mistakes.

**See and delete it.** Everybody can, and only you see the answer:

- `/profile view` shows it, and how much you asked.
- `/profile delete` deletes the notes. No new ones are made.
- `/profile delete what:everything` also deletes your messages, reminders and time zone from Lucy's memory.

**What is sent out.** An AI model on the internet writes the answers and the notes. It gets the question, the messages
that may help, and files and voice messages sent to Lucy. A web search sends the search words, not the chat.

**Who sees answers.** Everybody who can read the channel. An answer to you can quote any channel you can read. Use
`/ask` with `private:True` to see it alone.

**What Lucy never does.** She does not search channels you cannot read, join calls, or listen to voice messages that are
not meant for her. She does not store the files you send.

## For the host

### What to tell the members

- Post the part above before you let people in, and pin it. Put your name in place of "the person who runs Lucy".
- Make it fit your settings. With `PROFILES=off`, take out the part on notes. With `REPLY_MODE=agent`, your own messages
  go to your Malachite agent and the provider of its model.
- Tell everybody in the server, not only those who may use the bot: it stores what all of them write in the channels it
  can see. To keep a channel out, take **View Channel** there away from the bot's role.
- Say how to reach you, and what you do with backups.

### What is stored, where and for how long

Nothing here is encrypted. Whoever can open the folder can read it. The paths are the defaults: `DATABASE_PATH` and
`SOUL_PATH` change them.

| File | What is in it | How long |
| --- | --- | --- |
| `data/chatbot.db`, with `-wal` and `-shm` beside it | See the next table | See the next table |
| `data/profiles/<user id>.md` | The notes on one person, at most 40, each with its server, channel, message and day | Until the message or channel is deleted, the message is edited, the person deletes them, or newer ones take their place |
| `data/chatbot.v…-backup….db` | A copy of the whole database from before an update | **Until you delete it.** It keeps what people delete later |
| `SOUL.md`, `SOUL.md.previous.json` | The personality, and the one before | Until you change it |
| `.env` | Your keys and settings | Until you change it |
| The log: `data/bot.log`, the system's journal or Docker's log | For each answer the start of the user id, times and tokens, not the question. The whole user id of people who tried and may not use the bot. Names of servers, and errors | The bot removes nothing from it |

In the database:

| What | How long |
| --- | --- |
| Messages of people and bots, with name, user id, channel, time, text, and names and addresses of files. The files themselves are not stored | Until the message or its channel is deleted in Discord while the bot runs, or the person uses `/profile delete what:everything` |
| Ids of deleted messages, so that they do not come back | No end |
| Reminders | Until they are done or removed |
| Time zones people have set | Until they delete them |
| Questions and tokens of each person for each day | No end, until the person deletes them |
| Who may do what, and who is blocked | Until you remove it |
| The record of what was allowed and done (`/access log`) | One year; older ones go when the bot starts |
| Server notes | Until somebody removes them |
| Who wants no notes | No end |

- **What people write to the bot directly** is not stored and goes to no model. Whoever may use it is told where to ask.
- **While the bot is off** it does not notice what is deleted in Discord. That stays in the history.
- **When the bot leaves a server**, that server's messages stay in the database.
- To delete everything, stop the bot and delete these files and your backups.

### What leaves your computer

| When | What is sent | To whom |
| --- | --- | --- |
| Somebody asks | The question and the name of who asks, the personality, latest and matching messages with their writers' names and channels, server notes, notes on people, the time zone, and the pictures and texts sent along | The AI Gateway, and the provider of the model |
| Somebody uses `/catchup` or the menu of a message | The messages it is about, with the names | The same |
| Notes on people are made | New messages with the user ids of their writers, and what is already noted from that channel: after 20 new messages, or with the next message once the oldest has waited 6 hours | The same |
| A voice message is meant for the bot | The recording | The AI Gateway, and the provider of `TRANSCRIBE_MODEL_ID` |
| The model searches the web | The search words, which the model writes | The gateway, the provider of the model, and Parallel, the search engine |
| The model reads a page | Its address, and the question about it | The gateway and the provider of the model; DeepSeek, which fetches the page, gets the address |
| You use tools or the shell | What they returned | The AI Gateway, and the provider of the model |
| You write with `REPLY_MODE=agent` | What you write, the personality, and the addresses of your files | Your Malachite agent, and the provider of its model |

The model chooses the search words. It is told to put nothing private into them, but only Discord mentions and ids are
refused for sure. [Looking things up on the web](features/web.md) and [Pictures, files and voice
messages](features/pictures-files-voice.md) say more.

### What DATA_POLICY changes

The bot tells the gateway with each request which providers it may use:

| `DATA_POLICY` | Providers | Voice messages | The web |
| --- | --- | --- | --- |
| `no-training` (the default) | Only those that promise not to train on it. They may keep it for a while | On | On. Vercel does not say that the promise covers the search engine and the page reader too |
| `no-retention` | Only those that also keep nothing. The gateway asks for purchased credit | Off, unless you name a model in `TRANSCRIBE_MODEL_ID` | A search or a page is refused when its maker does not promise the same |
| `any` | All | On | On |

- These are promises of the providers and of Vercel. The bot asks for them and cannot check them.
- A model without a fitting provider does not answer. `npm run setup -- --check` says for each model you set whether one
  of its providers fits.
- It does not count for your Malachite agent. What you chose in Malachite counts there.

To send less: `WEB_SEARCH=off`, `TRANSCRIBE_MODEL_ID=off` and `PROFILES=off`.

### The notes on people

- Only typed messages are read, only those that came in while the bot was running, and none of bots.
- A note is a role, an interest, a preference, a skill or a project, and only what somebody said about themselves.
- The model is told to note nothing about health, sexuality, religion, politics, finances and credentials. A list of
  words drops what touches these subjects. **The list knows English only, and no list catches every way of saying
  something.**
- A note stays as visible as the channel it was said in. It is used in an answer only if whoever asks can read that
  channel and nobody who cannot will read the answer.
- `PROFILES=off` stops it: nothing is noted, and no answer uses a note. Notes that exist stay until they are deleted.
  `/profile view` and `/profile delete` go on working. When you switch it on again, only what is written from then on is
  read for notes.

### Discord's rules on notes about people

The [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) has
said not to use data from Discord's API to "profile Discord users, their identities, or relationships with other users".
Notes on people appear to fall under that, whatever care is taken with them. Discord can restrict or end an application
that breaks its rules.

- **Read the current policy before you leave `PROFILES` on.** The safe choice is `PROFILES=off`.
- The Developer Terms also ask for a privacy policy and for deleting a person's data when they ask. The part for members
  is a start for the first, and `/profile delete what:everything` helps with the second. Think of your backups and the
  copies from before updates too.

### When somebody asks you to delete their data

1. They run `/profile delete what:everything` themselves. It works in every server the bot shares with them, also for
   people who may not use the bot. [What the bot keeps about you](features/your-data.md) says what stays.
2. You delete the copies `data/chatbot.v…-backup….db` and old backups.
3. If they had an entry, `/access remove` takes it away. The record keeps for a year that it existed.
4. What the providers have kept is up to them.
