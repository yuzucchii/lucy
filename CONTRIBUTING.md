# Contributing

## Set up

You need Node.js 26 or newer and git. Discord and the model are faked in the tests, so you need no token and no key.

```sh
npm ci
npm run check   # types and lint
npm test        # all tests
npm run build   # compiles to dist/
```

`npm test -- tests/soul.test.ts` runs one file. To try the bot in Discord, follow [docs/setup.md](docs/setup.md) with an
application and a server of your own.

Two more, for work on the database and the search:

```sh
npm run seed    # makes data/seed.db with example rows in every table; "npm run seed -- other.db" for another file
npm run bench   # fills a throwaway database and times searches; "npm run bench -- 1000000" for a million messages
```

The seed only makes new files and refuses the bot's own database.

Every push and pull request runs the check, the tests (in three parts) and the build on GitHub. All of them must pass.

[docs/development.md](docs/development.md) says how a question becomes an answer, what each service does and what the
fake Discord of the tests can do.

## The code rules

- No `any`, no type assertions except `as const`, no `!`, no `@ts-ignore`, no comments that switch the lint off.
- Zod reads everything that comes from outside: command options, form fields, custom ids, the model's replies, HTTP
  answers, files and database rows.
- Everything exported has JSDoc, with `@param` and `@returns`. Other comments say why, not what the next line does.
- An error whose text people may see is a `Refusal` (`src/refusal.ts`). All others go to the log.
- Every command, menu, button and form checks what the person may do at that moment, from their Discord user id and
  roles. A name, a custom id or anything written in chat or by the model allows nothing.
- Every message the bot sends sets `allowed_mentions` (`NO_MENTIONS` in `src/discord/reply.ts`).
- Show, quote or search a message only for people who can read its channel (`readableChannelIds` in
  `src/discord/channels.ts`).
- With `REPLY_MODE=agent`, only what the owner wrote may reach the Malachite agent.
- Limits, such as the tokens of a prompt, stand in `src/config.ts`.
- Fix the cause of a problem. Do not weaken or delete a test to make it pass.
- No keys, tokens, real user ids or personal paths in any file, tests included.

### What a test holds

These fail `npm test`, so you need not remember them:

- `tests/structure.test.ts`: each folder of `src` has an `index.ts` that names everything beside it, and no file of
  `src` has more than 450 lines. The files on its list of longer ones may not grow, and nothing is added to that list.
- `tests/packaging.test.ts`: the container has every file the bot reads and none that is private, and the npm scripts
  named in this file, `SECURITY.md` and others exist.
- `tests/env.test.ts`: `.env.example` holds nobody's values, and the bot accepts it once the two keys are filled in.
- `tests/docs.test.ts`: every link in the documents leads somewhere, every page stands in `docs/README.md`, and they name
  only commands and options that exist. `docs/setup.md` has every setting with its default.
- `tests/site.test.ts`: the same for the landing page.
- `tests/commandPayload.test.ts`: all commands keep to the limits Discord sets for them.
- `tests/skills.test.ts`: the guides in `skills/` show only calls that the tools take.

## Tests with the fake Discord

Tests go through the fake Discord (`setup` in `tests/fakeDiscord.ts`) where someone in Discord would notice the change:
write a message, press a button, then look at what stands in the channel. Their titles are sentences that say what is
true. [docs/development.md](docs/development.md#tests-with-the-fake-discord) shows how.

- Also test it as somebody who may not do it, and as somebody who loses the permission while it runs.
- No sleeps. `world.model.hold` keeps an answer half written until you let it go on, and `now` sets the clock.
- Never call the real Discord, a model or Malachite. Say so when something was only tried with stand-ins.

## Add a slash command

1. Make `src/commands/<name>.ts` with the command class as its default export, for example by reading
   `src/commands/agents.ts`. Seyfert loads every file of that folder, so there is no list to keep.
2. Export it from `src/commands/index.ts`, like its neighbours.
3. Name the permission it takes as a middleware from `src/discord/middlewares.ts`, such as `@Middlewares(['needsChat'])`
   or `@Middlewares(['ownerOnly'])`: a test finds every command, menu, button and form without one. People who may not
   use the bot get no response at all, because `membersOnly` runs before everything. The only exceptions are
   `/profile view` and `/profile delete` (`OPEN_COMMANDS` in the same file), with which anyone reads and deletes what is
   kept about themselves.
4. Read the options with Zod, and answer errors with `explain()`.
5. Put it into its topic in `src/help/topics.ts`, so that `/help` shows it.
6. Test it through the fake Discord, also for someone who may not use it.

The bot registers its commands in each server when it starts there and when it joins one, and only if they have changed
or Discord no longer has them. None are registered globally. Nothing typed in chat may run a command.

## The database

The bot reads and writes SQLite through [Prisma 7](https://www.prisma.io/docs/orm/v7) with the better-sqlite3 adapter.
Each table has its own folder in `src/models/`: domain type, input types, Zod schema, mappers both ways, repository,
service and errors. `npm run build`, `check` and `test` write the Prisma client into `src/generated/`.

The bot makes the database itself, from `src/database/schema.ts`, because Prisma cannot express the search tables (FTS5)
and their triggers. **Never run `prisma migrate`, `prisma db push` or `prisma migrate reset` on a database.**
`prisma/schema.prisma` only describes what `schema.ts` makes. It was read from a database with `prisma db pull` and then
corrected by hand (64-bit ids, the columns of the search tables). Pulling again would undo the corrections.

The models `*_fts_config`, `*_fts_data`, `*_fts_docsize` and `*_fts_idx` are inner tables of the search index. Their
code only reads them: writing to them breaks the search.

### Add a table

1. Add its `CREATE TABLE IF NOT EXISTS` to `src/database/schema.ts`. The bot runs these statements at every start, and
   they leave a table that exists as it is. To change one that people have already, add a migration at the end of
   `src/database/migrations.ts` as well; one that was released is never edited.
2. Describe the same table in `prisma/schema.prisma` and run `npm run generate`.
3. Make `src/models/<name>/` with the same files as `src/models/spawnedAgent/`, and export it from
   `src/models/index.ts`. Models share no helpers.
4. Add a factory in `tests/factories/`, and tests in `tests/models/<name>/` for each exported function, with the
   function's name in the title.
5. Give it example rows and a count in `src/scripts/seed.ts`.
6. If it keeps something about people, say so in [docs/privacy.md](docs/privacy.md), and have
   `/profile delete what:everything` delete it (`src/people/ownData.ts`) or say why it stays.

## Add a setting

1. Read and check it in `src/env.ts`; its default goes in `src/config.ts`. An empty variable counts as unset, and an
   error names the variable, never its value.
2. Add it to `.env.example`, empty, with a comment that says what it does and what empty means.
3. Add it to the tables in [docs/setup.md](docs/setup.md#all-settings), and test it in `tests/env.test.ts`.
4. If it is the path of a file, its default is a constant named `DEFAULT_<VARIABLE>`. Set the variable to a place in
   `/app/data` in the `Dockerfile` and in `compose.yaml`: only that folder outlives the container.

A file or folder that comes with the project and is read while the bot runs has to be copied by the `Dockerfile`. Its
constant in `src/config.ts` ends in `_FILE` or `_FOLDER`, and `tests/packaging.test.ts` then checks the copy.

## What the gateway does that surprises

- It sometimes returns the model's tool calls as a part of its text, in tags such as `<tool_calls:…>`.
  `src/llm/textToolCalls.ts` reads them like any other call, with the same permissions and buttons. A reply it cannot
  read is asked for again. In what people and tools wrote, the `<` of such a tag reaches the model as `‹`, so that
  nobody can have a call quoted back.
- After an answer with 429, 502, 503 or 504 a request is made again, three times at most, after the wait that
  `Retry-After` names. One of more than 30 seconds is not waited for. After any other failure it is not made again: the
  model may have done its work.

## Write for people

Documents and the bot's own lines use plain words and short sentences, without advertising. The pages in
`docs/features/` say what a feature does. When you change what people see, change the page too. The bot never names
itself in a text of the program, because owners give it a name of their own.
