# Pictures, files and voice messages

Send a file along with your question and the bot looks at it: "What is wrong in this screenshot?", "Sum up this log."

## What it can read

- **Pictures**: PNG, JPEG, WebP and GIF, up to 8 MB each and four at most per question. Discord makes one of more than
  2 MB smaller first, so very small print can get lost.
- **Text files**: notes, logs, CSV, JSON, YAML, web pages, source code and any other plain text in UTF-8 or UTF-16, up
  to 1 MB each. Of a text of more than 40,000 characters it reads the start and the end.
- **Voice messages** recorded in Discord, up to 10 minutes and 5 MB. Other sound files are not listened to.

What a file is, its content decides, not its name. Anything else, such as a PDF, a Word file, an archive or a video, is
not read. Neither is a file that is too big or did not arrive within 15 seconds. The model is told which file it did not
get and why, and still gets the others.

## Asking by voice

Send a voice message in `#lucy`, or as a reply to one of the bot's messages. It is answered like a typed question, and
what the bot understood stands above the answer: `🎙 “When is the lighthouse open?”`

- While the bot listens it says `listening`, and **Stop** ends that too.
- If it cannot listen, it says why and answers nothing: the message is too long, there were no words in it, you lack the
  permission **Files**, or listening is switched off.
- A voice message anywhere else is not for the bot. It is never turned into text.
- With `REPLY_MODE=agent` the owner's Malachite agent gets the words, not the recording.

## Who gets to see it

The bot loads files from Discord's own file servers and from nowhere else, and does not store them.

- Pictures and texts go with your question to the AI Gateway and from there to the provider of the model that answers.
- Voice messages go to the AI Gateway and from there to the provider of the model in `TRANSCRIBE_MODEL_ID`. The text
  that comes back is then treated like a typed question.

`DATA_POLICY` counts for both:

- `no-training` (the default): only providers that promise not to train on it. They may keep it for a while.
- `no-retention`: only providers that also keep nothing of it. Voice messages are then off, unless you name a model in
  `TRANSCRIBE_MODEL_ID` that has such a provider.
- `any`: every provider.

## What it costs

A picture and the text of a file count as part of the question: the longer the text and the more pictures, the more the
answer costs. Listening is paid for by the length of the recording, on top of the answer. The prices are those of the
models at the AI Gateway. The model that answers has to be one that can see pictures.

## Switching it off

- Voice messages, for everyone: `TRANSCRIBE_MODEL_ID=off` in `.env`, then start the bot again.
- Files and voice messages, for one person: take the permission **Files** away from them with `/access`. The bot still
  answers what they type, and the model is told that files came along which it may not look at.

When the model that listens fails, the owner is told what to do about `TRANSCRIBE_MODEL_ID`, and everybody else to write
instead. The log has the reason.
