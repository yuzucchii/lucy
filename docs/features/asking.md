# Asking the bot

Everyone who may chat can ask, in any of these ways:

- **Mention it** (`@Lucy when is the meeting?`), or **reply to one of its messages** without a mention.
- **Write in `#lucy`**, where every message is for the bot.
- **Send a voice message** in `#lucy`, or as a reply to one of the bot's messages. What you say in it is the question.
- **`/ask question:when is the meeting?`**, also when the answer is for your eyes only.

Files you send with a question go along with it, and so do those of the message you reply to. More about files and voice
messages: [Pictures, files and voice messages](pictures-files-voice.md).

In a direct message the bot answers no questions. It says where in the server you can ask.

## Several messages in a row

In `#lucy` nobody waits for anybody else, only for the answer to their own last question. Write on in the meantime:

- What you write waits, marked with ⏳. Once the answer before it is done, all that waits is answered as **one question**:
  the texts line by line and the files together, as a reply to your last message. It counts once for your daily limit.
- Delete a waiting message, and it is left out.

Elsewhere nothing waits: each question gets its answer at once.

## While the answer is written

The bot shows at once that it is typing, and the message grows about once a second. A small line such as `thinking it
through` says what it does when that takes a while. A long answer goes on in further messages; only the first notifies you.

- **Stop** ends an answer that is being written, for whoever asked and for the owner of the bot. What was written by then
  stays, with `Stopped.` under it. Answers end in the same way when the bot itself is stopped or restarted.
- **Try again** stands under a failure that may be over in a moment, such as a model that is too busy. Only whoever asked
  can press it. The bot reads the message as it is by then, listens to a voice message anew, and writes the answer over
  the failure. Each try counts as a question of your daily limit. `/ask` has no such button: run it again.
- Sometimes a **reaction** on your message says it all. If the bot may not react there, it sends the emoji.

## The options of /ask

- `question`: what you want to know. The only one you have to give.
- `file`: a picture or a document the question is about.
- `think`: takes longer and thinks the question through. Good for plans, sums and tricky questions.
- `private`: only you see the answer, with everything that belongs to it.
- `quick`: answers from the chat history at once, without Malachite. It makes a difference for the owner, above all with
  `REPLY_MODE=agent`, and for admins.

Discord takes an answer to a command or a button for 15 minutes, so one that is not done after 14 is ended and says so.

## For the owner

- Ask for something on the computer the bot runs on ("how full is the disk?"), and the bot writes the command. A card
  shows it to you, and it runs when you press **Run**. This works without Malachite too, but not with `quick`. Nobody
  else can use it, whatever you allow them.
- After **Run** on a card the bot goes on below it, live as well, and as private as the card.
- What a Malachite agent answers (`REPLY_MODE=agent`) comes in one piece as a new message, so that it notifies you. If the
  bot is stopped before that, the agent goes on, and its answer is in its room in Malachite.
- That agent gets each of your messages by itself and in order, also in `#lucy`; ⏳ marks those that wait for it.
- Whoever loses their access while an answer is written gets no more of it, and what stood there is taken away. What they
  have waiting in `#lucy` is not answered.
- When Discord refuses a finished answer, the bot tries three times in all. If that fails too, the log says so.
