# Looking things up on the web

The bot can search the web and read a page you name. It decides by itself when an answer needs that; you can also ask.

- "What is the latest version of Node?" makes it search: news, prices, versions, facts it is not sure of.
- "What does https://example.com/offer say about refunds?" makes it read that page.
- Meanwhile it says `searching the web for “…”` or `reading example.com`. The answer names its sources with links.
- It says so when it found nothing, when a page cannot be read, or when too many searches are being made.
- It reads public pages only, and refuses addresses of a private network or machine (`localhost`, `192.168.1.1`,
  `printer.local`), names under `nip.io` and `sslip.io`, which lead to any address one writes into them, addresses with
  a password in them, and links to messages and files in Discord.

## What leaves the server

Each search and each page is a request of its own, without the chat: no page can ask it for your messages.

- **The search engine** (Parallel) gets the query, and maybe search words the model makes from that query alone.
- **The page reader** (DeepSeek) is given the address of the page, whole as it is written.
- **Your model's provider**, through Vercel's AI Gateway, gets the query, or the address and the question about the page,
  and what was found.

The model writes the query, the address and the question. It is told to put nothing private into them, but only Discord
mentions and ids are always refused, in a query and in a question.

`DATA_POLICY` counts here as for every answer:

- `no-training` (the default): the model's provider is one that promises not to train on it. Vercel does not say that
  this covers the search engine or the page reader as well.
- `no-retention`: the model's provider also keeps nothing of it. The gateway then refuses a search or a page reader
  whose maker does not promise the same, and the bot says that its privacy rules do not allow it.
- `any`: every provider.

By Vercel's word, Parallel neither keeps free searches nor trains on them. That promise is about free searches only: what
holds for paid ones, from 1 February 2027 on, has to be looked up then.

## What it costs

- **Searches** are free until 31 January 2027. From 1 February 2027 they cost 5 dollars per 1,000. Free ones share a
  limit with everyone who uses them, so one can fail; it is not made again as a paid one.
- **Pages** cost 0.75 dollars per 1,000, now and later.
- The model's tokens come on top and count for whoever asked. These are Vercel's prices of December 2026.

## Turning it off

- For everyone: `WEB_SEARCH=off` in `.env`, then restart the bot.
- For one person or role: take the permission **Web search** from their entry with `/access`. It counts at once.
- With `REPLY_MODE=agent` the owner is answered by the Malachite agent, which does not use these two tools. A question the
  owner asks with the option `quick` of `/ask` is answered by the model, which has both.
