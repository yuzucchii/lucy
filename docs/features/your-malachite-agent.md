# Your Malachite agent in Discord

With `REPLY_MODE=agent` a Malachite agent answers what you, the owner, write to the bot. Everyone else is answered by the
model at the gateway, and nothing they write reaches your agent.

**While it works** there is one silent message that keeps itself up to date:

```
⚙ Step 3: Bash · Run the tests · 2 min
Two tests fail, both in the parser. I am looking at
[Stop]
```

- The step it is on, how long it has been at it, and the last lines of what it is writing (up to 900 characters). An
  answer that comes within three seconds has no status.
- The words under the step are a preview. The last one shows up once it is written to its end, so that a key which
  arrives in pieces is never shown in part. For the same reason a stopped answer ends with `…` where a word was cut.
- When it is done, that message shrinks to `⚙ 12 steps · 3 min`. The answer comes as a message of its own and notifies
  you.

**Stop** ends what the agent is doing for the message it stands under, and for no other; only you can press it. What it
had written by then is the answer, with `Stopped.` under it. What it has done stays done. Messages of yours that waited
have their turn next. If Malachite cannot stop it, you are told so and the agent goes on.

**Approving.** When it needs your approval, a message notifies you and shows the whole request with **Allow once** and
**Deny**. If you stop the agent instead, that request can no longer be answered from Discord.

**Files.** Files you send with a message are named to the agent with name, type, size and address. It fetches them
itself; Discord's addresses work for about a day. A message that is only a file is fine too.

**What is not passed on:** messages, names and files of anyone else, also when you reply to a message of theirs. Somebody
you mention reaches the agent as their Discord id: people choose their names themselves. Outside
`#lucy` the agent gets your own latest messages of the channel as background, but not the files in them.

**When the bot is stopped or restarted**, your agent goes on working. The bot says so in small print, and the answer is
then in the agent's room in Malachite. A message that was still waiting was not passed on: send it again. If the bot
cannot tell whether the agent has your message, it says that too.

**`/ask`** shows the same in its response and waits 14 minutes at most, because Discord takes an answer to a command for
15. Write in a channel for anything longer.

**How it is done.** The bot runs `mlc send --wait --json`, `mlc tail --json`, `mlc perm` and `mlc agent stop`. This is
tested with a stand-in made from Malachite's source and help texts, not yet with a running Malachite. If `mlc` prints
something else than expected, the preview lacks it; the answer always comes from the agent's room.
