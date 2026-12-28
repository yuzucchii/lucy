# What an answer is made from

For each question the bot looks at the chat again. It uses only messages from channels that you can read yourself.

- **The latest 30 messages** of the channel you ask in.
- **Up to 40 messages that match your question**, from the whole server. The best three come with the message right before
  and right after them.
- **What you reply to.** Reply to a message and ask `What does this mean?`. The bot also reads what that message replied to,
  and so on, up to six messages back or until one is gone.
- Also the files you send, what is noted about the people in it, your time zone and what the bot was told about the
  server. When reading your files takes longer than half a second, it says so.

**All of this is read at the same time**, and but for your files, Discord is waited for no longer than 1.5 seconds in all:

- The first question in a long channel is answered from what is there by then. The rest loads in the background, and the
  bot knows that messages may be missing. If it does not find an old one, ask again a little later.
- After the bot was off, it reads the latest messages first and what was written before them after that. Nothing is
  skipped, also when it is stopped in between.
- Whether you are in a private thread is remembered for a minute. Someone put out of a thread can still get answers from
  it for that long, and someone who was let in may have to wait as long.
- In a channel that the bot does not know yet, it finds out what the channel is within the same time. If that takes longer,
  the first answer comes without the messages of that channel.

**The tools of Malachite**, for those who may use them, are waited for no longer than 5 seconds: its command line and its
other tools each by itself, so one that hangs does not cost the other. The bot is told what is missing. The tools go on
loading, and the next question has them.

**When something cannot be read, the answer comes without it.** The bot is told what is missing where that matters, and the
log has a line such as `Could not read the files sent with a question, so an answer goes without it`. What Discord or
Malachite fails to give is in the log also when that shows only after the answer was sent or stopped.

**For the owner:** the log has one line for each answer.

```
Answered 8000… in 2.3 s (context 0.2 s, first words 0.9 s, 2 tool calls, 3120 + 240 tokens).
```

- `8000…` is the start of the user id of whoever asked.
- `context` is the time it took to gather all of the above, and `first words` the time until something could be read.
- The tokens are those that went to the model and those it wrote. What nobody measured is left out.
- `stopped` stands first in the brackets when the answer was stopped.
- What follows after somebody pressed **Run** has a line of its own.
- An answer that failed has no such line, but one that says why.
