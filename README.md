![Lucy](assets/banner.png)

# Lucy

**Lucy is a private Discord bot that you host yourself, for your own server and the people you let in.** She reads
along, remembers what was said, and answers when somebody asks.

[What she does](#what-she-does-for-people) · [Get her running](#get-her-running) · [What it costs](#what-it-costs) ·
[Privacy](#privacy) · [All pages](docs/README.md)

## What she does for people

The conversations here are made up. What happens in them is what the bot does.

**She finds what was said, even when you forgot the words.** You get the message itself, word for word, with a link to
it.

> **Noor:** @Lucy where did ben say we can leave the bikes??
>
> **Lucy:** Behind the bakery. He even thought of the gate:
>
> **Ben** in #summer-trip · 3 June 2026, 18:12 · *link to the message*\
> bikes go behind the bakery, the gate sticks so lift it a bit

**She catches you up.** `/catchup` sums up a channel since you last wrote in it: first what needs you, then the topics,
each with a link to where it starts. `/catchup channel:everywhere since:monday` does that for all the channels you can
read. Only you see it.

**She reminds you**, once or every day, weekday, week or month. If she was switched off at the time, the reminder comes
when she is back.

> **Ben:** @Lucy remind me tomorrow at 9 to call the campsite
>
> *The next day at 9:00*
>
> **Lucy:** ⏰ @Ben call the campsite\
> `Done` `In 10 minutes` `In 1 hour` `Tomorrow`

**She knows your server.** Save a fact once with `/know add`, and she answers from it whenever somebody asks.

> **Kim:** @Lucy how do i join the game server
>
> **Lucy:** The address is play.example.com, and you need version 1.21. Say hello to the chickens, they were here first.

**She looks at what you send**: screenshots, photos, logs, code and other text files. "What is wrong in this
screenshot?" is a whole question. PDF and Word files and videos she cannot read.

**She listens.** Record a voice message in her channel `#lucy`, or as a reply to her, and what you say is your question.

**She looks things up on the web** when the answer is not in the chat, reads a page you name, and links her sources.

**She helps with a single message.** Right-click it, or hold it on the phone, and choose **Apps**: *Ask about this*,
*Translate*, *Summarize from here* or *Remind me*. Those who may teach her also have use for *Save as note*.

**You watch the answer being written**, and **Stop** ends it when you have read enough.

To ask, mention her, reply to her, use `/ask`, or just write in `#lucy`. Nothing else that people write makes her
answer, and nothing typed in the chat runs a command. `/help` shows everyone what they can do.

## A character of her own

Lucy comes with six characters, and `/soul presets` shows you how each one sounds before you choose. This is how three
of them answer "hey":

| Character | "hey" |
| --- | --- |
| Starter | Hey, good timing. I was running out of things to be curious about. What's new? |
| Butler | Good day. Nothing is on fire, as far as I have been told. What may I attend to? |
| Senior engineer | Hey. What's broken? |

Coach, Night owl and Plain are the others. Or [write your own](docs/features/personality.md) with `/soul edit`. A
character changes how she talks, never what anyone may do. Her name and picture are those you give her in Discord.

## Who may do what

At first she answers one person: you. Everyone else gets no answer at all until you let them in.

```
/access add who:@Sam level:member for:7 days questions:10
```

- **People or roles**, for good or for a while, with or without a number of questions a day.
- **Permission by permission.** A `member` can chat, search the web, send files and set reminders. An `admin` can also
  change what she knows about the server and work with Malachite agents. You can add and take away permissions for each
  entry. A role gives at most what a member has.
- **Out means out.** `/access block` beats every role, and a change counts at once.
- **On record.** `/access log` shows who was given what, and what was done on your computer from Discord.

The program checks this, not the model, so nobody can talk her into more. More: [Who may do
what](docs/features/permissions.md).

## Get her running

You need:

- a computer that stays on, with [Node.js](https://nodejs.org/) 26 or newer and git. So far she has only been tried on
  macOS.
- a Discord server where you have the **Manage Server** permission
- an application of your own in the [Discord Developer Portal](https://discord.com/developers/applications): the account
  she speaks with
- a key for the AI Gateway, from an account at [Vercel](https://vercel.com/): it runs the model

1. Get the code and answer the questions. The setup checks each answer, tells you where to click, and ends with the link
   that adds her to your server. Open it signed in to the account that made the application; it works for nobody else.

   ```sh
   git clone <address of this repository> lucy
   cd lucy
   npm install
   npm run setup
   ```

2. Start her:

   ```sh
   npm start
   ```

3. In your server, make her channel `#lucy` and let somebody in:

   ```
   /init
   /access add who:@Sam level:member
   ```

She is private by design: she does not start while her Discord application is public, and everybody who wants a Lucy
hosts their own.

- The first minutes, and what to do when something does not come: [First steps](docs/features/first-steps.md)
- Something is wrong: `npm run setup -- --check` in the terminal, or `/status` in Discord
- As a service, in a container, all settings, updating: [Setting up](docs/setup.md)

## What it costs

The bot is free of charge. The model that answers is paid by use, from your own account at the Vercel AI Gateway.

| What | Price |
| --- | --- |
| Answers, summaries and the notes about people | by the text the model reads and writes; pictures and long files add to it |
| Voice messages | 0.0045 dollars a minute |
| Web searches | free until 31 January 2027, then 5 dollars per 1,000 |
| Web pages she reads | 0.75 dollars per 1,000 |

The prices for voice, searches and pages are Vercel's of December 2026, and the model's answer comes on top. To keep it in
check, give people or roles a daily limit (`questions:10`). `/usage` shows you who asked how much in the last seven
days.

## Privacy

- **On your computer:** every message she sees, also from people she does not answer, in a file that is not encrypted.
- **To the model's provider, through the AI Gateway:** each question with the messages, notes and files that help to
  answer it. By default only providers that promise not to train on it get them; `DATA_POLICY` makes that stricter or
  looser. Web searches and page addresses also go to a search engine and a page reader, for which [that promise may not
  hold](docs/features/web.md).
- **Who sees what:** she searches only the channels that the person asking can read. An answer in a channel can be read
  by everybody there, so there is `/ask` with `private:True`.
- **Notes about people:** she notes what people say about themselves, such as a hobby, and new messages go to the model
  for that. [Discord's Developer
  Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) restricts profiling
  its users: read it before you leave this on. `PROFILES=off` ends it.
- **Your data is yours:** `/profile view` shows everyone what is kept about them, also people you never let in.
  `/profile delete` deletes the notes about them, and with `what:everything` their messages and reminders too. More:
  [What the bot keeps about you](docs/features/your-data.md).

The whole picture, for hosts and for members: [Privacy](docs/privacy.md). How she is protected: [Security](SECURITY.md).

## If you use Malachite

Malachite is a separate app for coding agents. When it runs on the same Mac, Lucy is its remote control: start an agent
with `/spawn`, follow it with `/agents`, push a project with `/push`, or have your own agent answer you and approve its
commands from your phone. Only you can approve, and nothing that others write reaches the agent that answers you. This
part was tested with stand-ins, not yet with a running Malachite. More: [Lucy and Malachite](docs/malachite.md).

## Read on, or change her

- [All pages](docs/README.md), sorted by who needs them
- [Picture, banner and About me](docs/look.md) for her profile in Discord
- [What changed](CHANGELOG.md) from version to version
- [Contributing](CONTRIBUTING.md) and [How the code fits together](docs/development.md), if you want to change the bot.
  The tests need no token and no key.
