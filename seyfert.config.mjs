import { config } from 'seyfert';
import { z } from 'zod';

// Empty when it is not set: src/env.ts names the missing variable and stops the bot before this token is used.
const token = z.string().trim().default('').parse(process.env.DISCORD_API_KEY);

/** Seyfert's settings: the token, the gateway intents and where the built handlers are. */
export default config.bot({
  token,
  // MessageContent is privileged: enable it in the Discord Developer Portal.
  // DirectMessages: whoever writes to the bot directly is told where it answers.
  intents: ['Guilds', 'GuildMessages', 'DirectMessages', 'MessageContent'],
  locations: {
    base: 'dist',
    commands: 'commands',
    events: 'events',
    components: 'components',
  },
});
