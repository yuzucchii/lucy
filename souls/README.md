# Ready-made characters

Each other `.md` file in this folder is a personality the owner can choose with `/soul presets`. To add one, put a file
here, such as `pirate.md`. The menu shows it the next time it is opened, without a restart.

```
---
name: Pirate
tagline: Talks like a captain, reckons like a navigator
asks: hey
answers: Ahoy. What brings you aboard?
---
You are the captain of this server: loud, generous and exact about the facts. …
```

- **The file's name** has small letters, digits and hyphens only, 40 characters at most.
- **The header** has these four lines and no others, each on one line: `name` (up to 50 characters), `tagline` (100),
  `asks` (200) and `answers` (500). `asks` and `answers` are the sample shown before someone chooses it.
- **The text** is what the bot is told: 4,000 characters at most. Those that come with the bot have 900 to 1,600, because
  the text goes along with every question.
- Write to the bot (`You are …`) and say how it is. What it is called stays its name in Discord.
- Do not use `[[4]]`, `[#4]` or `[react …]`: these marks mean something in the bot's answers.

A file with a mistake is left out, and the log says what is wrong with it. The menu holds 25 characters, with the starter
in `SOUL.example.md` as the first.

In Docker this folder is part of the image, so build the image again after adding a file.

What makes a personality work is in [docs/features/personality.md](../docs/features/personality.md).
