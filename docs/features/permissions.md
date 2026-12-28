# Who may do what

The bot answers only people its owner allows. Everyone else gets no response at all.

**The owner** is the Discord user in `DISCORD_OWNER_ID`, may do everything, and alone changes who else may do what.

**An entry** is for one person, or for everyone who has a role of a server. Its level is a set of permissions:

- **Chat**: ask questions and get answers. Every entry has it.
- **Web search**, **Files**, **Reminders**: have the bot look things up, look at files, remind you.
- **Knowledge**: change what the bot knows about the server.
- **Status**: see what the Malachite agents are doing (`/agents`, the agent channels).
- **Agents**: start agents and give them work (`/spawn`). The **Run** button also takes Status, so they come together.

`member` has the first four, `admin` has all. The shell, `/mlc`, `/push`, approvals, the personality and `/access` are the
owner's alone and cannot be given.

## For the owner

Every answer to these is seen by you alone.

- `/access add who:@sam level:member for:7 days questions:10` lets Sam in for a week with 10 questions a day. `who` is a
  person or a role. Without `for` and `questions` it is for always and without a limit. It takes the place of what they
  had, a block included.
- `/access edit who:@sam`, or **Apps > Manage access** in the menu of a person, opens their panel: what they may do, what
  they used today, until when, who set it and what decides. The menus and buttons under it change one thing each, at
  once. Permissions that differ from the level have small print. What you choose on a panel that is out of date, because
  you have blocked or removed them since, changes nothing: the panel says so and shows how things stand.
- `/access block who:@sam for:1 day`, or **Block** on the panel, keeps a person out whatever roles they have. **Unblock**
  removes the block and gives nothing: choose a level if they should use the bot without a role.
- `/access remove who:@sam` removes an entry or a block, and says whether a role still lets them in.
- `/access list` shows everyone, `/access check who:@sam` says why Sam may or may not do each thing, and `/access log`
  shows the record.
- `/usage` shows what everybody asked in the last 7 days, and the tokens it took.

## For everyone who may chat

`/usage` shows how many questions you asked today, your limit, when the count starts over and what you may do.

## How it is decided

- **A person's own entry decides alone.** Without one, the entries of their roles do: all their permissions together,
  and the most generous daily limit.
- **A role gives at most Chat, Web search, Files and Reminders**, never Malachite: whoever may hand out roles in Discord
  could otherwise reach the owner's computer or speak for the server. `@everyone` cannot have an entry.
- **A role that is deleted in Discord** loses its entry by itself, at the latest the next time the bot starts, and
  `/access log` names the bot as who removed it.
- **A block** beats every role: the person is treated like a stranger. Only people can be blocked.
- **An end**: from that moment the entry no longer counts. A block with an end is a time-out.
- **A daily limit** counts a person's questions to the bot per day in its time zone (`TIME_ZONE`). When it is used up, the
  bot says when it goes on. `/spawn` and messages in an agent's channel are not questions. The owner has no limit.
- **Another level** keeps what you added or took away, but for what the new level has or lacks by itself.
- With `REPLY_MODE=agent`, only the owner starts agents and gives them work, whatever an entry says.

**A change counts at once**, also for buttons on the screen and answers still being written: whoever may no longer use the
bot gets nothing more from it. Someone who loses a single permission still gets the answer that is being written, with what
was looked up for it while they had that permission.

`#lucy` is seen by everyone who may chat and not by blocked people, agent channels by those with Status. Changing who sees
a channel takes the Manage Roles permission, which the invite link asks for; without it the bot names the channels to
change by hand. It shuts out by name only people who are in the server: someone you block before they join can read
`#lucy` if a role lets them in, until the next change with `/access`, the next `/init` or a restart. The bot does not
answer them there either.

**The record** keeps who did what and when: every change of an entry and everything done on the owner's computer from
Discord (confirmed calls, shell commands, pushes, started agents, messages in agent channels, `/mlc`, answered approvals).
It says what was asked for, not how it ended. Texts are cut to 500 characters, in `/access log` to one line, and keys are
blanked out. What is older than a year is removed when the bot starts. It is the table `audit_events` in the database.
