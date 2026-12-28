# How the bot looks, and how to tell others about it

The bot is called what its Discord application is called, and it looks the way you dress it there. How it talks is
another matter: see [Personality](features/personality.md).

## Dress it in the Developer Portal

Open the [Developer Portal](https://discord.com/developers/applications) and choose your application.

| What | Where | What to put there |
| --- | --- | --- |
| Name | **Bot**, Username | The name people mention, such as `Lucy` |
| Picture | **Bot**, Icon | `assets/avatar.png` (512 × 512) |
| Banner | **Bot**, Banner | `assets/banner.png` (1280 × 400). Discord may cut it: look at the preview |
| About me | **General Information**, Description | The text below |
| The application's own name and picture | **General Information** | The same name and `assets/avatar.png` |

Save on each page. Discord can take a while to show the change everywhere. Leave **Install Link** on **None** and
**Public Bot** off.

### About me

At most 400 characters. It has no name in it, so it also fits a bot you call something else:

```text
A small light in this server. I read along, find what was said, sum up what you missed and remind you in time.

Mention me, reply to me or use /ask. /help shows the rest.

I answer only people who were let in. /profile view shows what I keep about you, and /profile delete deletes it.
```

### The line under the name

`BOT_STATUS` in `.env` sets it, with at most 128 characters. Left empty it is `Ask me anything · /help`. Another one:

```text
BOT_STATUS=Somebody said it. I find it. · /help
```

It changes when the bot is started again.

## Tell others about it

Nobody can add your bot to their server, so do not promise that. Whoever wants one runs their own.

### A post in your server

Change the name if yours has another one. Post the [part for members](privacy.md#for-members) with it.

```text
**This is Lucy.** She knows what was said in the channels you can read, and she helps you find it again.

- "What was the wifi password again?"
- `/catchup` sums up what you missed. Only you see it.
- "Remind me on Friday at 17:00 to bring the chairs."
- Right-click a message, then Apps: ask about it, translate it, be reminded of it.

Write in #lucy, or mention her anywhere. She answers only people I have let in: tell me if you want to be one of them. What she keeps about you, and how to delete that, is in the next message.
```

### A description for the repository

At most 350 characters, as GitHub takes it:

```text
A private Discord bot you host yourself. It finds what was said in your server, sums up what you missed, sets reminders, reads pictures and files, and looks things up on the web. It answers only the people you let in. TypeScript, SQLite, any model at the Vercel AI Gateway.
```

### A post for a forum

```text
Lucy: a Discord bot that knows what was said, and lives on your own computer

In a server that has been around for a while, everything has been said once and nobody finds it again. Lucy reads along and answers from that: ask in your own words, typos and all, and she shows you the message itself, with a link.

She also sums up what you missed, reminds you, looks at pictures and text files, listens to voice messages, searches the web, and learns facts about your server that you teach her.

What makes her different: you run your own. There is no shared Lucy to invite. She answers only the people and roles you let in, for as long and as often as you say. She searches only channels that the person asking can read. The history lies in a database on your computer.

What you should know before: the answers come from a model at the Vercel AI Gateway, so the question and the messages that may help are sent there, and you pay for that by use. She keeps short notes on people, which everybody can read and delete and which you can switch off. Discord's rules restrict such notes, so read the page on privacy first. So far she has only run on a Mac.

You need Node.js 26 or Docker, a Discord application and a key for the gateway. A wizard leads you through the setup.
```

## The picture for links

`assets/social.png` (1280 × 640) is the picture that shows when somebody posts a link.

- **For the repository:** on GitHub, open **Settings**, find **Social preview**, choose **Edit**, then **Upload an
  image**. GitHub takes up to 1 MB. The file is smaller.
- **For the landing page:** there is nothing to do. The page names it, and publishing copies it along.

## Publish the landing page

`site/index.html` is one file without scripts. Open it in a browser to look at it. `.github/workflows/site.yml`
publishes it with GitHub Pages, **only when you start it by hand**.

1. Once: in the repository, open **Settings**, then **Pages**, and choose **GitHub Actions** as the source.
2. Open **Actions**, choose **Site**, then **Run workflow**.
3. When it is done, the address stands in the run, at the step **Publish**.

Good to know:

- The published page names the address of the repository, and with it your account. Its links lead to the files there,
  so others can only follow them if the repository is public.
- A change to the page shows only after you run it again.
- The run stops when a link in the page has a form it does not know. Links to files of the project have to begin with
  `href="../`.
- To take the page down, open **Settings**, then **Pages**, and unpublish it.
