# What the bot keeps about you

Everyone can see it and have it deleted, also somebody who may no longer use the bot. Only you see the answers.

## See it

`/profile view` lists what there is:

- **What is noted about you**, such as "(interest) plays the cello", each with the channel and the day you said it. What
  you said in another server, or in a channel you cannot read now, is counted but not shown.
- **Your time zone**, if you set one.
- **Your open reminders**, how many there are. `/remind list` shows them.
- **What you asked**, how many questions since which day, and how much was read and written to answer them.
- **What you wrote**, how many messages from this server and from others. Whoever may use the bot and can read a channel can
  find what is written in it, as they can in Discord.

## Delete it

| You type                          | What goes                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/profile delete`                 | The notes about you. None are made again.                                                            |
| `/profile delete what:everything` | The notes, your reminders, your time zone, the counts before today and your messages, in every server. |

**Everything** cannot be undone. With many messages it takes a while. When it is cut short, what is deleted stays deleted:
run it again, and the bot goes on with the rest.

## What stays

- What was counted for you today. A daily limit would start over otherwise. The answer says from when you can delete that
  too.
- What belongs to the owner and the server: your entry in the access list, the record of what was done on the owner's
  computer, and the [server's notes](server-notes.md).
- Copies that were made before, such as the owner's backups and the one the bot makes before an update. Only the owner can
  delete those.
- What others and the bot wrote, also where it quotes you.
- Your messages in Discord. Only you can delete those, there.

## Good to know

- Deleted messages do not come back: the bot leaves them out when it reads a channel again.
- What you write afterwards is kept, and so are older messages the bot had not read yet. It could not follow a conversation
  without them. A message you delete in Discord while the bot runs goes from its history as well.
- The bot's own data lies on the computer it runs on. To answer, it sends the messages a question needs to the provider of
  the model. `DATA_POLICY` in `.env` says what the providers may do with them.
