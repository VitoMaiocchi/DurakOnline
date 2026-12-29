#pragma once

#include <string>
#include <vector>
#include <memory>
#include <Networking/message.hpp>

typedef unsigned int uint;
typedef uint ClientID;

/*
HIGH LEVEL OVERVIEW OF NETWORKING:

SERVER (network_server.cpp)
The server speaks WebSocket (RFC 6455) so browsers can connect directly.
The same port also serves the static files of the web client (web/ folder),
so for local development one process is enough. In production a reverse
proxy (Caddy, see deploy/) terminates TLS in front of it (https / wss).

Every browser tab holds ONE WebSocket. The first frame on a new socket is a
small session handshake:
    client -> server   {"session": "<token from earlier or empty>"}
    server -> client   {"session": "<token>", "client_id": N, "resumed": true|false}
The token is 256 bits from the OS CSPRNG and is the only proof of identity.
A ClientID therefore identifies a *session*, not a socket: if a player's
connection drops and they come back with their token within the grace period,
they keep their ClientID and the game logic never notices a new socket.

Events the networking layer injects into the message queue for the server:
    ClientConnectionLostEvent   socket dropped, session kept alive (grace period running)
    ClientReconnectEvent        session resumed on a new socket -> resend state
    RemoteDisconnectEvent       session is gone for good (grace expired or player left)
Clients are never allowed to send these (or any other server-only) message types.

All game messages are JSON as defined in message.hpp; WebSocket framing
guarantees that one frame == one message.

Hardening: request / frame size limits, per-connection message rate limit,
per-ip connection limits, Origin check, handshake timeouts, keepalive pings,
static files are served from an in-memory whitelist (no path traversal).

CLIENT (network_client.cpp)
The old desktop client used raw TCP and is not compatible with the WebSocket
server anymore. It is kept for reference and only built with
-DDURAK_BUILD_DESKTOP_CLIENT=ON.
*/

namespace Network {
    //SERVER USE
    #ifdef NETWORKTYPE_SERVER
    struct ServerConfig {
        uint port = 42069;
        std::string bind_address = "0.0.0.0";
        std::string web_root;                       // folder with the web client, empty = no static files
        std::string asset_root;                     // folder served under /assets/ (card images etc.), empty = none
        std::vector<std::string> allowed_origins;   // empty = same-origin only (Origin host must equal Host header)
        bool trust_proxy = false;                   // take the client ip from proxy_ip_header (only behind your own proxy!)
        std::string proxy_ip_header = "x-forwarded-for"; // lower case; cf-connecting-ip behind a Cloudflare Tunnel
        uint reconnect_grace_seconds = 90;          // how long a dropped session can be resumed
        uint max_connections = 800;                 // total simultaneous sockets, one thread each (pids_limit in deploy/)
        uint max_connections_per_ip = 32;           // simultaneous sockets per ip
        size_t max_message_bytes = 160 * 1024;      // largest accepted websocket message (a bot upload: 64 KB of code, escaped)
        double messages_per_second = 15;            // sustained message rate per socket
        double message_burst = 40;                  // burst size of the rate limiter
        bool debug_log = false;                     // log every message (never enable in production)
        std::vector<std::string> extra_connect_src; // origins the web client may fetch from (CSP connect-src)
        std::string client_config_json;             // served as /config.json (public settings for the web client)
        std::string replay_dir;                     // game recordings, served as /replays/<32 hex>.json, and records.json
                                                    // (the records of ranked games, as /records.json); empty = none
        std::string arena_dir;                      // bot arena results, leaderboard.json served as /arena/leaderboard.json
        std::string bug_report_dir;                 // bug reports (Server/include/bug_reports.hpp): <32 hex>.jpg and
                                                    // <32 hex>.json served under /bug-reports/; empty = none
        std::vector<std::string> private_themes;    // designs (folders in web/themes/) that are not public: their files are
                                                    // only sent with the cookie "durak-themes" holding a key from
                                                    // allowPrivateThemes(), and index.json does not list them otherwise
    };

    void openSocket(const ServerConfig& config);
    void openSocket(uint port); // default config on the given port
    bool sendMessage(std::unique_ptr<Message> message, ClientID id); //returns false if client id not valid or disconnected
    std::unique_ptr<Message> reciveMessage(ClientID &id); // blocks until a message arrives
    void injectMessage(ClientID id, std::unique_ptr<Message> message); // queue a server internal event (thread safe)
    void allowPrivateThemes(const std::string& key); // this key opens the private themes until the server stops (thread safe)
    std::string clientAddress(ClientID id); // the address the session last connected from (an IPv6 /64 counts as one), "" if it is gone
    void closeClient(ClientID id); // ends the session immediately (no RemoteDisconnectEvent is generated)
    // server bots try moves on the real game: the messages of a try are held back and only sent if it
    // was a real move (no "illegal move" popups for the players, no updates of a move that did not happen)
    void holdMessages();                // from now on sendMessage only collects (on this thread)
    void releaseMessages(bool deliver); // sends what was collected (deliver) or drops it
    #endif

    //CLIENT USE (legacy desktop client)
    #ifdef NETWORKTYPE_CLIENT
    ClientID openConnection(std::string ip, uint port);
    void closeConnection();
    void sendMessage(std::unique_ptr<Message> message);
    std::unique_ptr<Message> reciveMessage();
    #endif
}
