# Setting the bot up

`npm run setup` leads you from a fresh clone to a `.env` the bot can start with. It asks one thing at a time, checks
each answer at once and says where to click when something is missing.

```sh
npm install
npm run setup
```

It asks for:

1. **The bot token.** It shows the name of the application the token belongs to. Then it checks that the application is
   private, has no Interactions Endpoint URL and has the Message Content Intent on. For each point that is open you get
   the page and the switch. Change it, press Enter, and it looks again.
2. **The owner.** It proposes the owner of the application by name. For a team you pick yourself from its members. Any
   other Discord user id works too.
3. **The AI Gateway key.** It says when the balance is 0.
4. **The time zone.** It proposes the one of your machine.
5. **Malachite**, only when its program `mlc` is on this machine: the id of the bot's agent, and who answers you
   (`gateway` or `agent`).

It ends with the link that adds the bot to your server. After that: `npm start`, then `/init` in your server.

- Keys do not show while you paste them, are never printed, and go only to Discord and to the gateway.
- Nothing is written before the last question is answered. Ctrl+C stops, and your `.env` is as it was.
- Run it again at any time. It asks before it replaces a value, and changes only the lines of what you answered:
  comments, order and all other settings stay. Afterwards only your user can read the file.
- Without a network it says what it could not check and goes on.
- It needs a terminal. Without one, copy `.env.example` to `.env` and fill it in.

## What is wrong with my setup?

`npm run setup -- --check` asks nothing and changes nothing. It prints one line for each point, `ok` or `fix` with what
to do:

```
ok   Discord token: it belongs to the application "Lucy".
fix  Discord application: The "Message Content Intent" is off, and Discord does not let the bot connect without it. Open …
ok   Gateway key: The gateway accepts the key, and there is credit left.
fix  Model tencent/hy4.1-flahs (MODEL_ID): the gateway has no such model. https://vercel.com/ai-gateway/models has them all.
```

It also looks up every model you set, and says when none of a model's providers keeps to your `DATA_POLICY`. The exit
code is 0 when every line is `ok`, and 1 otherwise, also when something could not be checked because Discord or the
gateway did not answer. Settings in the environment count more than those in `.env`, as they do for the bot.
