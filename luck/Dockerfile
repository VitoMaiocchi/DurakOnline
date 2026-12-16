# Durak Online's luck service (luck/main.mjs): computes the luck of every ranked game from the
# replays with the game review's code and books it into Durak Ranked (its luck ranking).
# Built from the repository root:  docker build -f luck/Dockerfile .
FROM node:24-alpine

# the replays belong to the game server (uid 999) and are only read here; the service keeps what
# it booked in /data/luck (node, uid 1000)
RUN mkdir -p /data/luck && chown node:node /data/luck

WORKDIR /app
COPY web/js/engine.js web/js/analysis.js web/js/card-weights.js web/js/
COPY luck/main.mjs luck/compute.mjs luck/

ENV DURAK_REPLAY_DIR=/data/replays \
    LUCK_DIR=/data/luck \
    NODE_ENV=production
USER node
CMD ["node", "luck/main.mjs"]
