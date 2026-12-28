# Is everything all right?

`/status` tells the owner in one look. Only the owner can use it, and only they see the answer.

**Green** means that nothing is to be done. **Amber** means that something is, and it stands at the top: one line for
each problem, with what mends it. For example:

- "I lack Embed Links. Switch that on for my role in Server Settings, under Roles."
- "Malachite's command line and tools do not answer. Start Malachite; if it runs already, `npm run malachite:check` shows
  what is wrong."

Below that:

- **The title and the first lines**: the bot's name and version, and since when it runs.
- **Answers**: who answers whom (`REPLY_MODE`), the model and what stands in when it fails, and how long answers take. The
  typical answer is the one in the middle of the latest 200. The times start over when the bot does.
- **Today**: questions, people and tokens of all servers, by the day in the bot's time zone. `/usage` has the last 7 days.
- **Switched on**: web search, voice messages, notes about people, and what `DATA_POLICY` allows the providers of the
  models.
- **Malachite**: whether its command line and its tools answer at this moment. It is left out when `MALACHITE_AGENT_ID` and
  `MALACHITE_MCP_URL` are empty and there is no program `mlc`.
- **What I keep**: messages, channels, notes and open reminders of all servers, and the size of the database.
- **This server**: whether it can read and write in the channel you ask in, and whether the right people see `#lucy` and
  the agent channels. The permissions the bot lacks stand below that, with what it needs them for.

Good to know:

- It looks and changes nothing.
- Each part has two seconds. One that fails or takes longer says "could not be read", and the bot's log says why.
- It shows no key, no path and no address.

## The line under the bot's name

`BOT_STATUS` in `.env` sets the line Discord shows under the bot's name, with at most 128 characters. Empty means
"Ask me anything · /help". It changes when the bot is started again.
