# How the code fits together

For whoever changes the bot. What a function takes and gives stands where it is written; this is the way through it. The
rules of the code are in [CONTRIBUTING.md](../CONTRIBUTING.md).

## From a question to an answer

1. A message (`src/events/messageCreate.ts`), `/ask` or a button becomes an `Invocation` (`src/chat/invocation.ts`): who
   asks, where, the text, the files that came with it, and the hooks that are told of the answer while it is written.
   `files` are the asker's own. `repliedFiles` are those of the message they reply to, which can be somebody else's: the
   model may look at them, the owner's Malachite agent gets them only when the owner wrote that message too.
2. `answerQuestion(client, services, invocation)` counts it against the asker's daily limit. It hands it to the
   Malachite agent (`askAgent`) when the owner asks, `REPLY_MODE` is `agent` and the question is not `quick`, and to the
   model at the gateway (`askModel`) otherwise.
3. `askModel` gathers what the model is given, `buildContext` (`src/context/`) writes the prompt from it, and
   `runToolLoop` (`src/malachite/toolLoop.ts`) asks the model and runs the tools it calls.
4. The `Answer` (`src/answer.ts`) holds the messages to send and the emoji to put on the message that asked.

What holds for every answer:

- `onText` is told the whole text so far. That can be an empty text, and it starts over when the model goes on after a
  tool. `onStatus` is told in one line what is being done meanwhile.
- Once `signal` has fired, the answer is what was written by then, with `-# Stopped.` under it. A daily limit that is
  used up is an answer as well. The promise rejects for failures alone: `failureMessage(error, isOwner)` says what to
  tell whoever asked, and `isWorthAnotherTry(error)` whether asking the same again can help.
- There are reactions only when the invocation names the message that asked. There may be no messages then, because a
  reaction says it all.
- What the model wants changed waits for Run on a card. `gate.confirm` gives `{ result, resume }`, and
  `resume(result, actorOf(ctx), hooks)` goes on with what that person may read and use by then.
- After every wait, be it for the model, Discord, Malachite or a file, ask `access.can(actor, 'chat')` again before you
  write anything. Who may no longer use the bot hears nothing more.

## The services

`src/services.ts` builds them, `src/lifecycle.ts` starts and stops them, and `client.services` has them.

- `access` says who may do what. An actor is a person with the roles of that moment (`actorOf(ctx)`):
  `can(actor, permission)`, `refusal(actor, permission)` with the reason to show, `require`, `isOwner(userId)`,
  `requireOwner`.
- `usage`: `begin(actor)` counts a question or refuses it, `meter(userId, complete)` books the tokens of a model call.
- `audit`: `record({ actorId, action, subject, detail })` keeps what was allowed and what was done.
- `running` knows the answers that are being written. `begin(userId)` gives `{ id, signal, end }`, and `end` has to be
  called however the answer ends. `stop(id, userId)` gives `stopped`, `not-yours` or `gone`. When the bot ends, it stops
  every answer, also one that begins just then, and waits up to five seconds for each to call `end`.
- `timings`: `add` remembers how long an answer took, `summary` sums the latest up.
- `people`: `timeZoneOf(userId)` gives `{ zone, own }`; `setTimeZone`, `forget`.
- `knowledge`: `forPrompt(guildId, question, tokens)` gives what the bot was told about a server.
- `files.read(files, signal)` and `voice?.hear(file, signal)` look at what people send. `incomingFiles(attachments)`
  makes their input from Seyfert's attachments.
- `store`, `search` and `history` keep, find and load messages. Whose they may be shown to is decided by
  `readableChannelIds` (`src/discord/channels.ts`).
- `gate` is the one way to Malachite, its command line, the shell and pushing.

## Commands, menus, buttons, forms and events

Each is a file in `src/commands`, `src/components` or `src/events`, which Seyfert loads by its default export. The
`index.ts` beside them names each once more, for the tests. Every command, menu, button and form names the permission it
takes as a middleware (`src/discord/middlewares.ts`); a test goes through all of them.

Whoever changes an entry of the access list does it with `changeAndShow` (`src/discord/accessPanel.ts`): the change counts
first, the bot's private channels follow with it, and only then is shown what came of it. That can fail and undoes nothing.

## The model's own tools

`defineTool` (`src/tools/tool.ts`) makes a tool: Zod reads its arguments, and a `Refusal` it throws is told to the
model. `services.ownTools` has them by the permission they take. `ownToolsFor` gives a person those they may use and
asks for the permission again each time one runs, so a tool does not do that itself. What it knows of the question is in
its `ToolScope`: `readable` holds the channels the asker may read, `private` says that they alone see the answer, and
`refs` numbers the messages it shows, so that the model can cite them (`[[4]]` shows message 4, `[#4]` links it).

## Tests with the fake Discord

`setup` in `tests/fakeDiscord.ts` starts the real bot, with a fake model and a new database, on a server that exists in
memory. `await world.close()` belongs at the end of each test.

```ts
const world = await setup();
world.model.state.answer = 'It is on the fridge.';
await world.post('Where is the wifi password?', { mention: true });
expect(world.shown(world.general.id).at(-1)?.content).toBe('It is on the fridge.');
await world.close();
```

- **What people do.** `world.post(text, { author, channelId, roles, mention, attachments, flags, replyTo, at, id })`
  writes a message; without `roles` its author has none for it. `world.file({ name, data, contentType, seconds })`
  uploads a file the bot can fetch. `world.as(user, { roles, channelId })` can `run('access add', options)`,
  `press('Run')` (by the label or the custom id), `choose`, `send` a form, `use` a menu on a message or a person,
  `complete` an option, and `sees()` the channel as that person does. `{ forged: true }` sends what nobody could press.
- **What stands there.** `world.shown(channelId)`, `world.direct(userId)`, `world.sent()` (each message after its last
  edit, without those taken away) and `world.reactions(messageId)`. What was written in between:
  `world.bot.restCalls(Routes.createMessage)` and `(Routes.editMessage)`.
- **The model.** `world.model.state` has `answer`, `turns` (tool calls), `usage`, `webAnswer`, `wanted` and `note`.
  `world.model.hold(text)` keeps an answer half written: await `reached`, then call `release`. `world.model.requests` is
  what it was asked, and `world.malachiteTools(request)` which of Malachite's tools it was offered.
- **What changes meanwhile.** `world.server.join`, `leave`, `setRoles`, `closeDirect`;
  `world.restart(async () => { … })` stops the bot, does something and starts it again; `world.start()` does what the bot
  does once it is connected; `world.bot.rest.fail(Routes.createMessage, { status, code, message })` has Discord refuse.
- **What `setup` takes.** Among others `now`, `timeZone`, `fetch`, `transcribe`, `webSearch`, `allowed`,
  `botPermissions`, `replyAgent`, `malachite`, `cli`, `secrets` and `presetsPath`.

## Tests with the real program

Those above build the services in the test itself. `tests/program/` compiles the bot and starts `dist/main.js` in a folder
of its own below `.scratch/`, as its owner does, against a Discord and a model gateway on this machine. They are for what
only shows there: the start, the connection, the loaded folders, signals and a restart. All else is quicker to test above.

```ts
const { post, model, shown, discord, program, until } = await startWorld({ settings: { WEB_SEARCH: 'off' } });
model.answer = () => 'It is on the fridge.';
await post('Where is the wifi password?', { author: OWNER, mention: true });
await until(() => shown(discord.server.general.id).find(({ content }) => content === 'It is on the fridge.'));
expect(await program.stop('SIGTERM')).toEqual({ code: 0, signal: null });
```

- The program works on its own time, so a test looks with `until` until something is so. That something does not happen is
  sure only once the program has ended, or `isGone()` says that Discord takes no answer to a command any more.
- `heldAnswer()` is an answer the test writes itself, with `write` and `end`. `edits(messageId)` has all that a message
  has said, and `program.restart()` starts the program again on the same database.
- The program and both servers end with the test, however it went. `preload.mts` refuses every other connection, and a
  request the stand-ins do not know fails the test and is named. A route that is new to them goes into `routes.ts`.

## Running them

`npm run check` writes the Prisma client anew, so do not run it beside the tests. The whole suite is quickest in two
halves at the same time: `npx vitest run --shard=1/2 --maxWorkers=2` and `--shard=2/2`.

## What surprises

- What the bot waits for only so long (`inTime` in `src/inTime.ts`) it waits for without end in tests, unless they use fake
  timers (`tests/patientWaits.ts`). A busy computer would otherwise decide what a test shows.
- `member.roles.keys` holds the id of the server as well: everyone has that role.
- A message's `messageReference` has `messageId` at runtime, though Seyfert's type says `message_id`.
- `client.members.fetch(guildId, userId, true)` asks Discord; without `true` the cache may answer.
- An edited message notifies nobody. An interaction must be answered within three seconds and can be written to for
  fifteen minutes.
- Do not call `world.bot.reset()` in a test: besides the recorded traffic it clears what the fake server answers itself,
  such as whether someone takes direct messages.
- A temporary folder with commands or components has to lie inside the project, such as in `.scratch/`, or they cannot
  import Seyfert.
