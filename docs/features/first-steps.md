# First steps

From the invite to the first answer. The bot itself has to run by then: [Setting the bot up](setup-wizard.md).

## For the owner

1. **Invite it.** Open the link the bot logs at start, signed in to the account that made its application, and pick your
   server. Nobody else can add the bot.
2. **Read its direct message.** Once it is in the server and its commands are there, the bot writes to the owner
   (`DISCORD_OWNER_ID`), whoever added it: the three steps below and, if you left some out, the permissions it lacks and
   what it needs each one for.
3. **`/init`** makes `#lucy`, a private channel where nobody has to mention the bot. It begins with an introduction.
4. **`/access add who:@sam level:member`** lets Sam use the bot. Until you add people, it answers only you.
   More: [Who may do what](permissions.md).
5. **`/know add`** teaches it a fact about the server, such as the wifi password. More: [Server notes](server-notes.md).

Run the commands in the server, not in the direct message.

## For everyone who was let in

`#lucy` shows up in your list of channels. Its first message says what the bot is called and gives four examples of what
people ask. Write yours below it, and the answer comes as a reply:

> Remind me tomorrow at 9 to call mum

Elsewhere in the server, mention the bot or use `/ask`. More: [Asking the bot](asking.md). `/help` shows everything else,
and `/profile view` what the bot has noted about you.

## When something does not come

- **No direct message.** The bot sends one for each server, once. If you take no direct messages from it, or
  `DISCORD_OWNER_ID` is not set, its log says the same. A server it was in before this version was installed gets none, and
  one that you remove it from and add it to again gets a new one.
- **No commands in the server.** The log says why. The direct message comes once they are there.
- **No introduction.** `/init` says so when Discord did not take it, and the log says why. The channel works without it.
  The introduction is only for a channel `/init` has just made, never for one that was there before.
- **`/init` says that a permission is missing.** Switch it on for the bot's role in the server settings, or open the
  invite link again and leave everything ticked.
- **Somebody you let in does not see `#lucy`.** The bot lacks Manage Roles, and `/access` said so. Switch it on for the
  bot's role, then run `/init` again.
- **Web search or voice messages are not among the examples.** They are switched off: see
  [Looking things up on the web](web.md) and [Pictures, files and voice messages](pictures-files-voice.md).
