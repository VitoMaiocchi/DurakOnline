# The bot arena's tournament service (arena/main.mjs). Runs the uploaded bots: it gets no network,
# a read-only file system and limited memory and CPU (deploy/docker-compose*.yml), and every bot
# runs in its own process under Node's permission model (arena/bot-host.mjs).
# Built from the repository root:  docker build -f arena/Dockerfile .
FROM node:24-alpine

# C++ bots are compiled to WebAssembly (arena/compile-cpp.mjs): clang, the linker and the WASI
# libraries (C and C++ standard library)
RUN apk add --no-cache clang23 lld23 wasi-sdk

# the same folders and owners as in the game server's image (Dockerfile): bots belong to the game
# server (uid 999), the results to this service (node, uid 1000)
RUN mkdir -p /data/bots /data/arena && chown 999:999 /data/bots && chown node:node /data/arena

WORKDIR /app
COPY web/js/engine.js web/js/analysis.js web/js/card-weights.js web/js/
COPY web/js/arena web/js/arena
COPY arena/main.mjs arena/bot-host.mjs arena/compile-cpp.mjs arena/

ENV BOTS_DIR=/data/bots \
    ARENA_DIR=/data/arena \
    NODE_ENV=production
USER node
CMD ["node", "arena/main.mjs"]
