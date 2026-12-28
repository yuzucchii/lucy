# Finding messages

Ask for what was said in the server in your own words. The bot looks through the messages it has stored, looks again with
other words or filters when the first look was not enough, and reads what was said around a message to understand it.

- "What was the wifi password again?"
- "What did Bob say about the offsite last week?"
- "Show me what Carol wrote in #random since yesterday."
- "What did we decide after that message about the lighthouse?"
- "Go further back in #general, before the 24th of December."

**Words** may have typos. Messages with a phrase you put in "double quotes" come before all others. Emoji alone cannot be
searched for.

**People** go by the name shown in front of their messages, now or earlier, in any capitals; a part of it such as "smith"
or a mention works too. If two people have the same name, the bot sees that and can ask you which one you mean. Someone's
user name works only if they have no other display name, because only the name shown is stored.

**Channels and threads** go by their name or a mention.

**Times** are read in your time zone:

- `2026-12-24`, `24 december`, `24.12.`, with or without a time such as `18:30`. Without a year it is the latest one.
- `today`, `yesterday`, `last monday`, `last week` (the day seven days ago), `last night` (from 17:00 on)
- `3h`, `2 weeks ago`, `3 days ago at 18:00`

A day counts from its first minute: "since yesterday" is from midnight on, and "before yesterday" ends there. A date such
as `03/04/2026` can be read in two ways, so the bot asks for another way to write it.

## Whose messages are never found

- Those in a channel or thread you cannot read yourself. For you such a channel does not exist, and neither does someone
  who only wrote there: the bot says the same as for a name nobody has.
- Those of other servers.
- Deleted ones, and those the bot has never seen: it reads a channel's history from the first question asked in it.
- The question you are just asking.

At most 25 messages are found and 40 read at a time, fewer when they are long. The bot is told when there are more and can
go on from there. A very long message is cut in its middle; reading it alone shows more of it.
