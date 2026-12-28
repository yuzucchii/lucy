# Server notes

Teach the bot a fact about your server once, and it answers everyone from it: the wifi password of the clubhouse, how to
join the game server, when the meeting is, who to ask for what.

- `/know add` opens a form with a title and a text. The title is what people will ask about, such as `Wifi password`.
- `/know list` shows all titles, with a menu to read one. `/know show title:Parking` shows a note, who saved it last and
  when. Only you see the answer; `share:True` shows it to everyone in the channel.
- `/know edit title:Parking` opens the form filled in, `/know remove title:Parking` asks once and removes the note.
- **Save as note** in the menu of a message (Apps) opens the form with the text of that message and its first words as the
  title. Change both as you like before you send it.

Then ask as always: "@bot what's the wifi pasword?" The bot is given the notes that fit your words best, as many as fit,
and the titles of the others. Words of a title count more than words of a text, one typo in a word of five letters or
more does not matter, and "where can I park?" finds the note `Parking`: a word with `s`, `es`, `ed`, `er` or `ing` at its
end counts nearly as much as the word itself. "Smoke" does not find `Smoking`, because more than the end is different.
Words that nearly every question has, such as "what" and "the", do not count. So put the words people use into the title.

## Who may do what

- Everyone who may use the bot can list and read all notes, and learn them from its answers. **Put nothing in a note that
  not all of them may know.**
- Adding, changing and removing takes the permission **Knowledge**. Admins and the owner have it.
- **The model cannot write notes.** It reads what people write in the chat, and somebody could write something there that
  makes it save a false fact for everyone. Only a person can save a note, with a command or the menu.

## When the bot asks first

- **The title is taken**: it shows what is there now and asks whether to replace it. Capitals make no difference.
- **Somebody changed or removed the note** while you had its form open: it says so, and asks whether to save yours.
- **The message comes from a channel that not every member can read**: it says that everyone who may use the bot will be
  able to learn it, and asks once more.

Only you can answer, for 15 minutes and until the bot restarts. After that the button says that it is too late: start
again with `/know` or the menu. If the question still stands there after you have pressed a button, because Discord did
not take the bot's answer, press again within 15 minutes: you see what came of it, and nothing is saved twice.

## Limits

A title has up to 80 characters, a text up to 1,500, and a server up to 100 notes. Each server has its own notes, which
never show in another. They are in the bot's database, in the table `knowledge_notes`. With `REPLY_MODE=agent` the owner is
answered by the Malachite agent, which is not given the notes.
