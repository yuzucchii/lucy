# The bot's personality

The personality says how the bot talks. It never changes what is true, what anyone may do, or how the bot is called.
Only the owner can see and change it, with `/soul`, and only the owner sees the answers.

## Choosing one

`/soul presets` opens a menu of characters. Choosing one shows how it sounds and its whole text; nothing changes until
you press **Use this**. **Back** returns to the menu.

- **Starter**: the one the bot comes with. Curious, quick, dry and kind.
- **Butler**: impeccably polite, very dry, never surprised.
- **Coach**: cheerful, breaks everything into steps you can do.
- **Senior engineer**: the fix first, then why.
- **Night owl**: calm, few words.
- **Plain**: no character, just clear answers.

- `/soul view` shows the text in use, and the character's name when it is exactly one of these.
- `/soul edit` opens the text in a form, also to change a character you chose.
- `/soul reset` goes back to the starter.
- `/soul undo`, or the **Undo** button under a change, brings back what was there before the last change. Undoing again
  brings the newer one back. One step is kept. Each button belongs to its own change: once another one followed, it
  changes nothing and says so. When what it would bring back is in use already, there is nothing to undo.

A change counts from the next answer on. It is for the whole bot: every server and everyone it answers.

## Writing one that works

1. **Write someone, not a list of adjectives.** "You are friendly and funny" changes little. "You greet like a friend who
   looks up from a book" does. Write to the bot: `You are …`.
2. **Give four or five example exchanges**, with a greeting, a bad day and a real task among them. They shape a small model
   more than rules do: `"hey" → "Hey. What's broken?"`
3. **Keep it to 900 to 1,600 characters.** It goes along with every question. 4,000 is the most: of a longer file only the
   start is used, and the log says so.

To offer a character of your own in the menu, see [souls/README.md](../../souls/README.md). A file with a mistake is left
out, and the log names it with the reason, once until the bot is started again or something else is wrong with it.

## Where it is kept

- In `SOUL.md` in the project folder, or the file that `SOUL_PATH` names. Without that file the starter in
  `SOUL.example.md` is used. It is read for every answer, so you can also edit it by hand.
- What was there before the last change is next to it in `SOUL.md.previous.json`. An edit by hand is not a change that
  undo knows, but the next `/soul` change keeps the text you wrote.
- When a change cannot be written, both files stay as they were.
- Git ignores both files. In Docker both are in the `data` volume.

With `REPLY_MODE=agent` your Malachite agent is given the same personality with each of your messages.
