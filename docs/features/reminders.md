# Reminders

Tell the bot what to remind you of and when. It pings you then, even if it was switched off in between.

- **Just ask**: "remind me tomorrow at 9 to call mum". It also lists and cancels your reminders when you ask for that.
- **`/remind me`** `when:tomorrow 9:00 what:call mum`. While you type `when`, it shows how it understands you.
  - `repeat:` every day, every weekday, every week or every month, always at the same time of day.
  - `private:True` reminds you in a direct message instead of in the channel.
- **On a message**: open its menu, then Apps, then **Remind me**. Say when, add a note if you like. The reminder links to it.
- **`/remind list`** shows your reminders, soonest first, and removes those you pick.
- **`/remind zone`** `zone:Munich` tells the bot where you live: a larger city, a country, or a zone such as `UTC+2`. Until
  then it takes its own time zone and says so.

Times are in English: `20m`, `in 2 hours`, `tomorrow 9:00`, `friday 18:30`, `2026-12-31 23:00`. A day without a time means
9:00. When it cannot read a time, it says what works.

## When it comes

Under a reminder are **Done**, **In 10 minutes**, **In 1 hour** and **Tomorrow** (9:00 in your time zone). They work for you
alone. Putting off a repeating one brings it once more; the series goes on as before.

- It comes in the channel you set it in and pings only you. Everyone in the channel can read it, so use `private:True` for
  what is not for them.
- One you ask for with `/ask` and `private:True` comes as a direct message.
- It comes as a direct message as well if the channel is gone, or if you or the bot cannot use it any more.
- If you take no direct messages from the bot either, the reminder is removed, and the bot's log says so.
- More than five at once in one place share one message. If their texts are too long for it, a file has them in full, and
  they cannot be put off with a button.
- You can have 50 open reminders, with up to 500 characters each, up to two years ahead.
- What the bot answers in a channel, others can read. So it does not say there what your private reminders are about.

## While the bot is off

Nothing is lost. When it is back, it sends what was due meanwhile, the oldest first, and says that it was offline if that is
more than five minutes late. A repeating one that was missed several times comes once and goes on at its next time.

If Discord does not take a message, the bot tries again, after 30 seconds at first and up to an hour later on. After a day
it gives up; a repeating one then waits for its next time.

## For the owner

- Reminders take the permission **Reminders**, which members have. It is asked for again when a reminder is due: whoever has
  lost it or has left the server gets nothing, and their reminder is removed.
- The bot looks every 10 seconds for what is due. Reminders are in its database, in the table `reminders`.
- If the bot is cut off at the very moment it sends a reminder, that one can come twice.
- So can one that was put off while Discord did not take the change of its message, if the bot is restarted before the next
  press.
