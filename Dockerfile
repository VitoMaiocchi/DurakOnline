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
RUN useradd --system --no-create-home --shell /usr/sbin/nologin durak
# game recordings; a volume is mounted here (it takes over this owner the first time)
RUN mkdir -p /data/replays && chown durak /data/replays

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
    DURAK_REPLAY_DIR=/data/replays

USER durak
EXPOSE 42069
CMD ["/app/DurakServer"]
