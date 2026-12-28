# Security

## Report a problem

Report it privately on GitHub: in this repository open **Security**, then **Report a vulnerability**. If that button is
not there, open an issue that says only that you have found a security problem and want to report it privately. Put
nothing about the problem itself into a public issue or pull request.

Say what someone could do with the problem, the steps that show it, and which version you have (`/status` names it).
Leave out real tokens, keys, user ids and other people's messages. Try it only on a bot and a server of your own.

Fixes are made for the latest version only.

If the repository is yours: the button is there once you switch on **Private vulnerability reporting** in its settings,
under **Advanced Security**. GitHub offers that for public repositories.

## What counts as a hole

Any way in which

- somebody who is not the owner runs something on the owner's computer, or answers, changes or presses something that is
  the owner's;
- something that a person other than the owner wrote reaches the Malachite agent that answers the owner;
- a message, a file, a web page, a name or the model's own words allow something, run something without its button, or
  ping somebody;
- a card or a request shows something else than what then runs;
- somebody learns what stands in a channel they cannot read, or that the channel exists;
- somebody who is not allowed, or is blocked, gets a response, apart from `/profile view` and `/profile delete`;
- those two show or delete something about anybody but the person who runs them;
- somebody gives themselves or others more than the owner gave them, or gets around a daily limit;
- what a person had deleted comes back;
- a key or token of the bot gets into a message, the log, a file or a request it does not belong in;
- the bot runs while its Discord application is public.

These are known and not holes, though ideas for making them better are welcome:

- The model can be wrong, and a message can talk it into a wrong answer. It must not get past a button or a permission.
- An answer in a channel can quote another channel that the person asking can read, and everybody in the channel sees
  it. `/ask` with `private:True` is for that.
- What a command prints can hold a secret that has no known shape. Only the bot's own keys and what looks like one are
  blanked out.
- Whoever has the owner's Discord account, or the account of the computer the bot runs on, can do what the owner can do.
- The administrators of a Discord server see every channel in it, the bot's private ones included.

## What the bot can reach

- **Discord**, as the bot's application: the channels its role can see. It asks for the message content intent.
- **The Vercel AI Gateway**: questions, the messages chosen for them, notes, files and tool results are sent there and
  on to the provider of the model. [docs/privacy.md](docs/privacy.md#what-leaves-your-computer) has the whole list.
- **The web**, through the gateway: search words and addresses that the model writes. The bot itself loads files from
  Discord's own file servers only.
- **Its data**: every message it sees, in a SQLite file, and short notes on the people who write, as text files. Neither
  is encrypted. Whoever can read the data folder can read all of it.
- **Its settings**: the Discord token and the gateway key, from `.env` or the environment.
- **The machine it runs on**, for the owner only: a shell command proposed by the gateway model runs after the owner
  pressed **Run** on exactly that command. It is not sandboxed and has the rights of the bot's user, so it can read
  `.env`. In the container it is confined to the container, but can still read the bot's keys and data.
- **Malachite**, when it is set up: the owner's agents and projects, which means running code on that machine.
- **A Malachite agent that writes the replies**, with `REPLY_MODE=agent`: what the owner writes goes to an agent with a
  shell and file tools of its own on that machine. The **Run** button does not govern them. The agent's permission mode
  in Malachite decides what it runs without asking anyone.

It opens no network port.

## What protects it

- The owner is whoever `DISCORD_OWNER_ID` names. That cannot be granted, stored or changed from a chat.
- Only people and roles the owner let in get an answer, and each permission is asked for again when it is used. A role
  gives nothing that reaches the owner's computer or changes what the bot knows.
- The bot does not start while its Discord application is public.
- Two commands are open to everyone in its servers: `/profile view` and `/profile delete` show and delete what the bot
  keeps about the person who runs them, and nothing about anyone else.
- A search covers only channels that the person asking can read.
- Nothing typed in chat is a command.
- What people, web pages, files or the model write allows nothing. When the gateway model proposes an action in
  Malachite or on the computer that changes something, it waits for a button that only the person who asked can press.
- With `REPLY_MODE=agent` only what the owner writes reaches the agent. Everyone else is answered by the gateway model.
  What the agent asks approval for can be allowed in Discord by the owner alone. Malachite groups requests of the same
  kind, so one approval can cover a second command of that kind that was never shown (see
  [Approve from Discord](docs/malachite.md#approve-from-discord)).
- Keys the bot holds are blanked out of what commands print. An encoded key is not recognized.
- `/access log` shows for a year what was allowed and what was done on the owner's computer from Discord.

## If you host it

- Turn on two-factor sign-in for the owner's Discord account. Whoever gets into it can run commands on the machine.
- Before you set `REPLY_MODE=agent`, choose the agent's permission mode in Malachite: whatever it allows happens without
  a question in Discord.
- Run the bot as a user that is not root, keep `.env` readable by that user alone (`chmod 600 .env`), and give the bot's
  role no more permissions in Discord than it needs.
- Keep backups, and the copies the bot makes before an update, as carefully as the data itself.
- If a key may have leaked, replace it: the Discord token in the Developer Portal (Bot, Reset Token), the gateway key in
  your Vercel account.
