# Durak Online server image: the C++ game server + the static web client.
# Build:  docker build -t durak-online .
# Run:    docker run --rm -p 42069:42069 durak-online   then open http://localhost:42069
# For the internet use deploy/docker-compose.yml (adds HTTPS via Caddy).

############ build stage ############
FROM debian:12-slim AS build

RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ cmake make git ca-certificates libcurl4-openssl-dev \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY CMakeLists.txt ./
COPY Networking ./Networking
COPY Server ./Server

# rapidjson, pinned to the same commit as the submodule entry in this repo
ARG RAPIDJSON_COMMIT=24b5e7a8b27f42fa16b96fc70aade9106cf7102f
RUN rm -rf Networking/rapidjson \
 && git clone --quiet https://github.com/Tencent/rapidjson.git Networking/rapidjson \
 && git -C Networking/rapidjson checkout --quiet ${RAPIDJSON_COMMIT}

RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DDURAK_BUILD_TESTS=OFF \
 && cmake --build build -j"$(nproc)"

############ runtime stage ############
FROM debian:12-slim

# libcurl + CA certificates: HTTPS checks of Durak Ranked sign-ins (Supabase)
RUN apt-get update \
 && apt-get install -y --no-install-recommends libcurl4 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# unprivileged user, the server never needs root
# (uid 999, as before: the replays volume belongs to it; arena/Dockerfile relies on it too)
RUN useradd --system --uid 999 --no-create-home --shell /usr/sbin/nologin durak
# game recordings; a volume is mounted here (it takes over this owner the first time)
RUN mkdir -p /data/replays && chown durak /data/replays
# bug reports of the players (Server/include/bug_reports.hpp); a volume is mounted here too
RUN mkdir -p /data/bug-reports && chown durak /data/bug-reports
# ranked results that are not booked yet (Server/include/accounts.hpp); a volume is mounted here too
RUN mkdir -p /data/results && chown durak /data/results
# visitors per link (Server/include/visits.hpp); a volume is mounted here too
RUN mkdir -p /data/stats && chown durak /data/stats
# bot arena: the uploaded bots (written here) and the results (written by the arena service, uid
# 1000; read here). Both images create both folders with the same owners, whichever starts first.
RUN mkdir -p /data/bots /data/arena && chown durak /data/bots && chown 1000:1000 /data/arena

WORKDIR /app
COPY --from=build /src/build/Server/DurakServer /app/DurakServer
COPY web /app/web
COPY Client/resources/cards /app/assets/cards
COPY Client/resources/icons /app/assets/icons
COPY Client/resources/skins /app/assets/skins
COPY Client/resources/fonts/OpenSans-Regular.ttf Client/resources/fonts/OpenSans-Bold.ttf /app/assets/fonts/

ENV DURAK_PORT=42069 \
    DURAK_BIND=0.0.0.0 \
    DURAK_WEB_ROOT=/app/web \
    DURAK_ASSET_ROOT=/app/assets \
    DURAK_REPLAY_DIR=/data/replays \
    DURAK_STATS_DIR=/data/stats \
    DURAK_RESULT_DIR=/data/results \
    DURAK_BOTS_DIR=/data/bots \
    DURAK_ARENA_DIR=/data/arena

USER durak
EXPOSE 42069
CMD ["/app/DurakServer"]
