# Changelog

The form of this file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow
[Semantic Versioning](https://semver.org/).

## [2.0.0] - Unreleased

### Added

For everyone who may use the bot:

- `/catchup` sums up what you missed. The menu of a message has **Ask about this**, **Summarize from here**, **Translate**,
  **Remind me** and **Save as note**.
- Reminders by asking, with `/remind`, or from a message. What was due while the bot was off comes when it is back.
- The bot looks at pictures and text files, and answers voice messages in `#lucy` and in replies to it.
- It searches the web and links its sources, and answers from server notes (`/know`).
- **Stop** ends an answer, **Try again** repeats one that failed, and `/ask` has the options `file`, `think` and `quick`.
- `/help` shows what you may use, `/usage` your questions of today, and `/profile delete what:everything` also
  deletes your messages and reminders. Whoever writes to the bot directly is told where to ask.

For the owner:

- Permissions one by one, for people and for roles, with an end and a daily limit. New are `/access edit`, `block`, `check`
  and `log`, and **Manage access** in the menu of a person.
- Six characters to choose from with `/soul presets`, and `/soul undo`.
- `/status` shows whether everything is all right, and a direct message after the invite says what to do first.
- With `REPLY_MODE=agent` you see the agent's last lines while it works, can stop it, and can send it files.

For the host:

- `npm run setup` asks for what `.env` needs and checks it. `npm run setup -- --check` finds mistakes later.
- A container (`compose.yaml`) and a service for Linux (`deploy/lucy.service`).
- New settings: `DATA_POLICY`, `DEEP_MODEL_ID`, `MODEL_FALLBACKS`, `TRANSCRIBE_MODEL_ID`, `WEB_SEARCH`, `TIME_ZONE` and
  `BOT_STATUS`.

### Changed

- `/access add` takes `who:` in the place of `user:`, because it can be a role now.
- Everyone who was allowed keeps their level. Members can now also search the web, send files and set reminders.
- What you write in `#lucy` while an answer is being written is answered together, as one question.
- Only providers that promise not to train on what they are sent are used, unless `DATA_POLICY` says otherwise.

### Updating from 1.0.0

- The bot now asks for the permission Manage Roles too: with it, `#lucy` and the agent channels follow each change of
  `/access` by themselves. Give it to the role the bot has in your server.
- At the first start the database is copied next to itself, as `chatbot.v0-backup.db` for `chatbot.db`, and then upgraded.
  To go back to 1.0.0, stop the bot and put the copy in its place. `/profile delete` does not reach the copy, so delete it
  yourself once all is well.
- `npm run setup -- --check` says whether your models have a provider that keeps to `DATA_POLICY`, and `/status` which
  permissions the bot lacks in Discord.
- New and switched on: web search, voice messages, and a second model for when the first fails. `WEB_SEARCH=off`,
  `TRANSCRIBE_MODEL_ID=off` and `MODEL_FALLBACKS=off` switch them off.

## [1.0.0]

The first version: a private Discord bot that stores a server's messages in SQLite, finds them by typo-tolerant search
and answers from them through the Vercel AI Gateway, for the people its owner allows. It answers mentions, replies,
`/ask` and everything written in its own channel `#lucy`, has a personality the owner can edit, and keeps short profiles
that can be read, deleted or switched off. With Malachite on the same Mac the owner can also run `mlc` commands, start
agents and talk to them in channels of their own, push projects, and have a Malachite agent write the replies to them.
