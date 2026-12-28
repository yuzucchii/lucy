# Catching up, explaining and translating

For when you were away, or do not get what somebody wrote. Only you see these answers, and **Stop** ends them.

## /catchup

Sums up what you missed: first what needs you, then the topics, each with a link to where it starts.

- **`/catchup`** sums up this channel since you last wrote something in it: at least the last hour, at most 7 days.
- **`/catchup since:3h`** goes back as far as you say. `yesterday`, `monday` and `2026-12-24 18:30` work as well, in your time
  zone (`/remind zone`).
- **`/catchup` with `channel:`** sums up another channel. Pick it from the list, which has those you can read.
- **`/catchup channel:everywhere`** sums up all channels that both you and the bot can read, those with most news for you
  first. Without `since` it starts at the last message you wrote anywhere on the server.

Fewer than five messages are not summed up: you get a link to each, with how it begins. What you wrote yourself is no news
to you, so it does not count. When there is more than the bot can read at once, it takes the latest and says from when on.

## In the menu of a message

Right-click a message, or hold it on the phone, then choose **Apps**:

- **Ask about this** opens a form for one question. Leave it empty and the bot explains the message. It looks at what was
  said around it (ten messages before and ten after), at what it replies to, and at its files if you may use files.
- **Summarize from here** sums up from that message to now, with what you wrote yourself.
- **Translate** gives you the message in your Discord language, or in that of the server when it is in yours already.

## Good to know

- You only get what you can read yourself at that moment. Of other channels the bot does not even say the name.
- Each answer counts as a question of your daily limit. Links, "nothing new" and refusals do not.
- The bot first loads what it missed. If that fails or takes too long, it says that messages may be missing.
- If the bot cannot read the channel you name, it says so and what helps.

## For the owner

- Everyone who may chat can use these. The model at the gateway always writes the answer, for you too with
  `REPLY_MODE=agent`: messages of other people never reach your Malachite agent this way. The model gets no tools here.
- A summary reads up to about 40,000 tokens. `everywhere` loads at most ten channels at a time, the latest ones first.
- The bot needs **View Channel** and **Read Message History** in a channel, and **Connect** too in a voice channel.
