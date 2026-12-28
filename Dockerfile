# With REPLY_MODE=gateway only. A Malachite on the same machine is out of reach: the bot talks to it through the program
# mlc, which is not in a container. So /mlc, /push and REPLY_MODE=agent do not work in this image.
#
# A Malachite MCP server named with MALACHITE_MCP_URL can be reached, and then the tools it offers work here too. It
# needs https and MALACHITE_MCP_TOKEN: "localhost" would be the container itself.
#
# compose.yaml runs it with the right settings. With plain `docker run --env-file .env`, delete the lines DATABASE_PATH,
# SOUL_PATH and BASH_PROFILE_PATH from .env first: an empty line there replaces the paths set below, and the
# personality would then be written outside the volume.
#
# There is no HEALTHCHECK: the bot opens no port and writes no file at regular times, so nothing here could tell a
# connected bot from a stuck one. A bot that ends is restarted by compose.yaml.

FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The personalities to choose from. The folder is made when a version has none, so that the copy below always works.
RUN mkdir -p souls && npm run build

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    DATABASE_PATH=/app/data/chatbot.db \
    SOUL_PATH=/app/data/SOUL.md \
    BASH_PROFILE_PATH=/app/data/bash_profile
COPY package.json package-lock.json ./
# Prisma's command line is an optional companion of its client, so leaving out only `dev` would still install it.
RUN npm ci --omit=dev --omit=optional --no-audit --no-fund && npm cache clean --force
COPY seyfert.config.mjs SOUL.example.md ./
COPY skills ./skills
COPY --from=build /app/souls ./souls
COPY --from=build /app/dist ./dist
# The program stays root's, so the bot can change its data and nothing else. A new volume takes over this owner.
RUN mkdir data && chown node:node data && chmod 700 data
USER node
VOLUME /app/data
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]
