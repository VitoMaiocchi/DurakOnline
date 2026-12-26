#define NETWORKTYPE_SERVER
#include <Networking/network.hpp>
#include <Networking/secure_random.hpp>
#include "ws_util.hpp"

#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <regex>
#include <iostream>
#include <map>
#include <mutex>
#include <set>
#include <sstream>
#include <thread>
#include <unordered_map>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0 // macOS: SIGPIPE is ignored process wide in openSocket instead
#endif

/*
WebSocket + static file server. See network.hpp for the protocol overview.

Threading model:
  - one acceptor thread
  - one thread per connection, it only READS (frames -> parsed Message -> queue)
  - one janitor thread (keepalive pings, expiring dormant sessions)
  - one writer thread: sends what a slow client could not take right away
  - the game server thread calls reciveMessage()/sendMessage()
Writes to a socket are serialised by Connection::write_mut. All shared maps are
guarded by state_mut. Lock order is always state_mut -> write_mut -> queue_mut / slow_mut.
Nobody waits for a client while sending a websocket frame: what does not fit into the socket
stays in Connection::outbox. Before, one client that did not read held up the game thread, and
with it every room, for up to SEND_TIMEOUT_S at a time. (HTTP answers are sent by the thread of
their own connection, which may wait.)
Sockets are only close()d in the Connection destructor (shared_ptr), other
threads use shutdown() to wake up a blocked reader. That avoids fd reuse races.
*/

namespace Network {
namespace {

using Clock = std::chrono::steady_clock;

constexpr size_t MAX_HTTP_HEADER_BYTES = 8192;
constexpr size_t MAX_HELLO_BYTES = 1024;
constexpr int HANDSHAKE_TIMEOUT_S = 10;  // time to send the http request / session hello
constexpr int IDLE_TIMEOUT_S = 75;       // no frame at all (not even a pong) for this long = dead
constexpr int PING_INTERVAL_S = 25;      // keeps proxies from closing idle sockets
constexpr int SEND_TIMEOUT_S = 5;        // a client that does not read is dropped
// frames waiting for one slow client: with more than this it is dropped (it can reconnect and gets the current
// state). A single larger frame is still sent; the largest ones, a whole game for the live analysis, are ~200 KB.
constexpr size_t MAX_OUTBOX_BYTES = 1024 * 1024;
constexpr int MAX_INVALID_MESSAGES = 20; // malformed / forbidden messages before we kick the socket
constexpr double HANDSHAKE_RATE_PER_IP = 0.2; // new websocket sessions per second and ip (sustained)
constexpr double HANDSHAKE_BURST_PER_IP = 10;
// the per-address handshake limits are kept for this many addresses; above it, addresses whose limit has fully
// recovered are forgotten (they carry no information). Only if that is not enough are new addresses refused.
constexpr size_t MAX_HANDSHAKE_BUCKETS = 10000;
constexpr size_t MAX_HANDSHAKE_BUCKETS_HARD = 100000; // ~10 MB
// sessions of dropped connections that wait for a reconnect, per address: more and the oldest one ends early.
// Otherwise one address could connect and drop again and again, and fill the server with waiting sessions.
constexpr size_t MAX_DORMANT_PER_IP = 8;
constexpr size_t MAX_STATIC_BYTES = 64 * 1024 * 1024;

enum Opcode : uint8_t { OP_CONT = 0x0, OP_TEXT = 0x1, OP_BINARY = 0x2, OP_CLOSE = 0x8, OP_PING = 0x9, OP_PONG = 0xA };

constexpr uint16_t CONNECTION_GONE = 1; // internal marker, never sent
constexpr uint16_t CLOSE_NORMAL = 1000;
constexpr uint16_t CLOSE_PROTOCOL = 1002;
constexpr uint16_t CLOSE_UNSUPPORTED = 1003;
constexpr uint16_t CLOSE_POLICY = 1008;
constexpr uint16_t CLOSE_TOO_BIG = 1009;
constexpr uint16_t CLOSE_TRY_AGAIN = 1013;
constexpr uint16_t CLOSE_LEAVE = 4000; // sent by our web client when the player leaves on purpose

// built once in openSocket(): connect-src may list extra origins (the Durak Ranked / Supabase API)
std::string security_headers;
std::string sandbox_security_headers;

// The worker that tests a player's own bot in the bot arena (web/js/arena/test-worker.js) runs code
// the player pasted. It gets its own policy: it may load that code (blob:) and our scripts, but it
// can not connect anywhere. The pages themselves never allow blob: scripts.
const std::string SANDBOX_WORKER_PATH = "/js/arena/test-worker.js";

std::string buildSandboxHeaders() {
    return
        "X-Content-Type-Options: nosniff\r\n"
        "Strict-Transport-Security: max-age=31536000\r\n"
        "Referrer-Policy: no-referrer\r\n"
        "Cross-Origin-Opener-Policy: same-origin\r\n"
        "Content-Security-Policy: default-src 'none'; script-src 'self' blob:; connect-src 'none'; base-uri 'none'\r\n";
}

std::string buildSecurityHeaders(const std::vector<std::string>& extra_connect_src) {
    std::string connect_src = "'self'";
    for(const auto& origin : extra_connect_src) connect_src += " " + origin;
    return
        "X-Content-Type-Options: nosniff\r\n"
        "Strict-Transport-Security: max-age=31536000\r\n" // browsers only honour it over https, so http://localhost is unaffected
        "X-Frame-Options: DENY\r\n"
        "Referrer-Policy: no-referrer\r\n"
        "Cross-Origin-Opener-Policy: same-origin\r\n"
        "Permissions-Policy: camera=(), microphone=(), geolocation=()\r\n"
        "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
        "font-src 'self'; connect-src " + connect_src + "; object-src 'none'; base-uri 'none'; form-action 'none'; "
        "frame-ancestors 'none'\r\n";
}

struct TokenBucket {
    double tokens, rate, burst;
    Clock::time_point last;
    TokenBucket(double rate = 1, double burst = 1) : tokens(burst), rate(rate), burst(burst), last(Clock::now()) {}
    // full again: the same as a new bucket, so it can be forgotten
    bool recovered(Clock::time_point now) const {
        return tokens + std::chrono::duration<double>(now - last).count() * rate >= burst;
    }
    bool take() {
        const auto now = Clock::now();
        tokens = std::min(burst, tokens + std::chrono::duration<double>(now - last).count() * rate);
        last = now;
        if(tokens < 1) return false;
        tokens -= 1;
        return true;
    }
};

struct Connection : std::enable_shared_from_this<Connection> {
    int fd;
    std::string ip;
    std::mutex write_mut;
    std::atomic<bool> closing{false};
    // guarded by write_mut: websocket frames the socket did not take yet
    std::string outbox;
    size_t outbox_sent = 0;             // bytes at the start of outbox that are sent already
    Clock::time_point outbox_progress;  // when the client last took something
    Clock::time_point close_deadline;   // closing: the outbox is still sent until then
    size_t pendingBytes() const { return outbox.size() - outbox_sent; }
    explicit Connection(int fd) : fd(fd) {}
    ~Connection() { ::close(fd); }
};
using ConnPtr = std::shared_ptr<Connection>;

struct Session {
    ClientID id;
    std::string token;
    ConnPtr conn; // nullptr while the player is disconnected (dormant)
    Clock::time_point dormant_since;
    std::string ip; // address key (WsUtil::addressKey) of the last connection, for MAX_DORMANT_PER_IP
};

struct StaticFile {
    std::string body;
    std::string mime;
    bool cacheable;
    std::string etag; // fingerprint of the body: lets a browser ask "has it changed?" (If-None-Match -> 304)
};

ServerConfig cfg;
int listen_fd = -1;

std::mutex state_mut;
std::map<ClientID, Session> sessions;
std::unordered_map<std::string, ClientID> token_index;
std::unordered_map<std::string, uint> conns_per_ip;
std::unordered_map<std::string, TokenBucket> handshake_buckets;
std::set<ConnPtr> ws_conns;
uint total_conns = 0;
ClientID next_id = 1; // 0 means "nobody" in the game protocol

std::mutex slow_mut;
std::set<ConnPtr> slow_conns; // connections with an outbox, for the writer thread
int writer_wake[2] = {-1, -1}; // pipe: wakes the writer thread when slow_conns got a new one

std::mutex queue_mut;
std::condition_variable queue_cv;
std::deque<std::pair<ClientID, std::unique_ptr<Message>>> queue;

std::map<std::string, StaticFile> static_files; // immutable after openSocket()
size_t static_bytes_loaded = 0;

const std::string THEME_LIST_PATH = "/themes/index.json";
StaticFile public_theme_list; // THEME_LIST_PATH without the private themes, immutable after openSocket()
std::mutex theme_keys_mut;
std::set<std::string> theme_keys; // allowPrivateThemes()

void pushEvent(ClientID id, std::unique_ptr<Message> message) {
    {
        std::lock_guard<std::mutex> lock(queue_mut);
        queue.emplace_back(id, std::move(message));
    }
    queue_cv.notify_one();
}

////////////////////////
// low level socket io
////////////////////////

void setTimeouts(int fd, int recv_seconds, int send_seconds) {
    timeval rt{recv_seconds, 0};
    timeval st{send_seconds, 0};
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &rt, sizeof(rt));
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &st, sizeof(st));
}

bool sendAll(int fd, const char* data, size_t length) {
    while(length > 0) {
        ssize_t n = ::send(fd, data, length, MSG_NOSIGNAL);
        if(n < 0) {
            if(errno == EINTR) continue;
            return false;
        }
        data += n;
        length -= static_cast<size_t>(n);
    }
    return true;
}

bool recvExact(int fd, char* buffer, size_t length) {
    while(length > 0) {
        ssize_t n = ::recv(fd, buffer, length, 0);
        if(n == 0) return false;
        if(n < 0) {
            if(errno == EINTR) continue;
            return false; // includes timeouts
        }
        buffer += n;
        length -= static_cast<size_t>(n);
    }
    return true;
}

std::string peerAddress(const sockaddr_storage& addr) {
    char buffer[INET6_ADDRSTRLEN] = {0};
    if(addr.ss_family == AF_INET) {
        inet_ntop(AF_INET, &reinterpret_cast<const sockaddr_in&>(addr).sin_addr, buffer, sizeof(buffer));
    } else if(addr.ss_family == AF_INET6) {
        inet_ntop(AF_INET6, &reinterpret_cast<const sockaddr_in6&>(addr).sin6_addr, buffer, sizeof(buffer));
    }
    return buffer;
}

////////////////////////
// websocket frames
////////////////////////

// gives up on a connection: wakes up the reader thread, which cleans up. Called with write_mut held.
void dropConnection(Connection& c) {
    c.closing = true;
    std::string().swap(c.outbox);
    c.outbox_sent = 0;
    ::shutdown(c.fd, SHUT_RDWR);
}

// sends as much of the outbox as the socket takes without waiting; false if the socket is broken.
// Called with write_mut held.
bool flushOutbox(Connection& c) {
    while(c.pendingBytes() > 0) {
        const ssize_t n = ::send(c.fd, c.outbox.data() + c.outbox_sent, c.pendingBytes(), MSG_NOSIGNAL | MSG_DONTWAIT);
        if(n < 0) {
            if(errno == EINTR) continue;
            return errno == EAGAIN || errno == EWOULDBLOCK;
        }
        c.outbox_sent += static_cast<size_t>(n);
        c.outbox_progress = Clock::now();
    }
    std::string().swap(c.outbox);
    c.outbox_sent = 0;
    return true;
}

// sends a frame, or leaves the rest of it to the writer thread. Called with write_mut held.
bool queueFrame(Connection& c, std::string frame) {
    if(c.closing) return false;
    const bool was_waiting = c.pendingBytes() > 0;
    if(was_waiting) {
        if(c.pendingBytes() + frame.size() > MAX_OUTBOX_BYTES) {
            std::cerr << "a client that reads too slowly was dropped" << std::endl;
            dropConnection(c);
            return false;
        }
        if(c.outbox_sent > c.outbox.size() / 2) {
            c.outbox.erase(0, c.outbox_sent);
            c.outbox_sent = 0;
        }
        c.outbox += frame;
    } else {
        c.outbox = std::move(frame);
        c.outbox_progress = Clock::now();
    }
    if(!flushOutbox(c)) {
        dropConnection(c);
        return false;
    }
    if(!was_waiting && c.pendingBytes() > 0) {
        {
            std::lock_guard<std::mutex> lock(slow_mut);
            slow_conns.insert(c.shared_from_this());
        }
        const char wake = 1;
        if(::write(writer_wake[1], &wake, 1) < 0) {} // a full pipe wakes it up as well
    }
    return true;
}

std::string buildFrame(uint8_t opcode, const std::string& payload) {
    std::string frame;
    frame.reserve(payload.size() + 10);
    frame.push_back(static_cast<char>(0x80 | opcode)); // FIN + opcode, server frames are never masked
    const uint64_t n = payload.size();
    if(n < 126) {
        frame.push_back(static_cast<char>(n));
    } else if(n <= 0xFFFF) {
        frame.push_back(126);
        frame.push_back(static_cast<char>((n >> 8) & 0xff));
        frame.push_back(static_cast<char>(n & 0xff));
    } else {
        frame.push_back(127);
        for(int i = 7; i >= 0; --i) frame.push_back(static_cast<char>((n >> (8 * i)) & 0xff));
    }
    frame += payload;
    return frame;
}

bool sendFrame(Connection& c, uint8_t opcode, const std::string& payload) {
    std::string frame = buildFrame(opcode, payload);
    std::lock_guard<std::mutex> lock(c.write_mut);
    return queueFrame(c, std::move(frame));
}

void closeConnection(Connection& c, uint16_t code, const std::string& reason) {
    std::string payload;
    payload.push_back(static_cast<char>(code >> 8));
    payload.push_back(static_cast<char>(code & 0xff));
    payload += reason.substr(0, 120);
    std::string frame = buildFrame(OP_CLOSE, payload);
    std::lock_guard<std::mutex> lock(c.write_mut);
    if(c.closing) return;
    if(!queueFrame(c, std::move(frame))) return; // best effort
    c.closing = true;
    c.close_deadline = Clock::now() + std::chrono::seconds(SEND_TIMEOUT_S);
    // a slow client still gets what waits for it (the writer thread closes the socket then), but nothing is read any more
    ::shutdown(c.fd, c.pendingBytes() > 0 ? SHUT_RD : SHUT_RDWR);
}

// sends the outboxes of slow clients as soon as they take more, and drops those that take nothing
void writerLoop() {
    while(true) {
        std::vector<ConnPtr> waiting;
        {
            std::lock_guard<std::mutex> lock(slow_mut);
            waiting.assign(slow_conns.begin(), slow_conns.end());
        }
        std::vector<pollfd> fds;
        fds.push_back({writer_wake[0], POLLIN, 0});
        for(const auto& c : waiting) {
            fds.push_back({c->fd, POLLOUT, 0});
        }
        ::poll(fds.data(), fds.size(), waiting.empty() ? -1 : 1000);
        char wakes[64];
        while(::read(writer_wake[0], wakes, sizeof(wakes)) > 0) {}

        for(const auto& c : waiting) {
            std::lock_guard<std::mutex> lock(c->write_mut);
            const auto now = Clock::now();
            if(!flushOutbox(*c)) {
                dropConnection(*c);
            } else if(c->pendingBytes() > 0) {
                const bool stuck = now - c->outbox_progress > std::chrono::seconds(SEND_TIMEOUT_S);
                if(!stuck && !(c->closing && now > c->close_deadline)) {
                    continue; // still waiting
                }
                dropConnection(*c);
            } else if(c->closing) {
                ::shutdown(c->fd, SHUT_RDWR); // the close frame is out
            }
            std::lock_guard<std::mutex> slow_lock(slow_mut);
            slow_conns.erase(c);
        }
    }
}

struct Frame {
    bool fin = false;
    uint8_t opcode = 0;
    std::string payload;
};

// returns 0 on success, CONNECTION_GONE if the socket died, otherwise the close code to answer with
uint16_t readFrame(int fd, Frame& frame, size_t max_payload) {
    unsigned char header[2];
    if(!recvExact(fd, reinterpret_cast<char*>(header), 2)) return CONNECTION_GONE;

    frame.fin = header[0] & 0x80;
    if(header[0] & 0x70) return CLOSE_PROTOCOL; // RSV bits: no extensions were negotiated
    frame.opcode = header[0] & 0x0f;
    if(!(header[1] & 0x80)) return CLOSE_PROTOCOL; // clients MUST mask their frames

    uint64_t length = header[1] & 0x7f;
    if(length == 126) {
        unsigned char ext[2];
        if(!recvExact(fd, reinterpret_cast<char*>(ext), 2)) return CONNECTION_GONE;
        length = (uint64_t(ext[0]) << 8) | ext[1];
    } else if(length == 127) {
        unsigned char ext[8];
        if(!recvExact(fd, reinterpret_cast<char*>(ext), 8)) return CONNECTION_GONE;
        length = 0;
        for(int i = 0; i < 8; ++i) length = (length << 8) | ext[i];
    }

    const bool control = frame.opcode & 0x8;
    if(control && (length > 125 || !frame.fin)) return CLOSE_PROTOCOL;
    if(length > max_payload) return CLOSE_TOO_BIG; // checked BEFORE allocating anything

    unsigned char mask[4];
    if(!recvExact(fd, reinterpret_cast<char*>(mask), 4)) return CONNECTION_GONE;
    frame.payload.resize(static_cast<size_t>(length));
    if(length > 0 && !recvExact(fd, &frame.payload[0], static_cast<size_t>(length))) return CONNECTION_GONE;
    for(size_t i = 0; i < frame.payload.size(); ++i) frame.payload[i] ^= mask[i % 4];
    return 0;
}

////////////////////////
// http
////////////////////////

struct HttpRequest {
    std::string method;
    std::string path;
    std::map<std::string, std::string> headers; // lowercase names
};

bool readHttpRequest(int fd, HttpRequest& request, bool& trailing_data) {
    std::string data;
    char buffer[2048];
    size_t header_end = std::string::npos;
    while(header_end == std::string::npos) {
        if(data.size() > MAX_HTTP_HEADER_BYTES) return false;
        ssize_t n = ::recv(fd, buffer, sizeof(buffer), 0);
        if(n <= 0) {
            if(n < 0 && errno == EINTR) continue;
            return false;
        }
        data.append(buffer, static_cast<size_t>(n));
        header_end = data.find("\r\n\r\n");
    }
    if(header_end > MAX_HTTP_HEADER_BYTES) return false;
    trailing_data = data.size() > header_end + 4;

    std::istringstream stream(data.substr(0, header_end));
    std::string line;
    if(!std::getline(stream, line)) return false;
    if(!line.empty() && line.back() == '\r') line.pop_back();
    std::istringstream request_line(line);
    std::string target, version;
    if(!(request_line >> request.method >> target >> version)) return false;
    if(version.rfind("HTTP/1.", 0) != 0) return false;

    const size_t query = target.find('?');
    if(query != std::string::npos) target = target.substr(0, query);
    if(target.empty() || target[0] != '/') return false;
    if(!WsUtil::percentDecode(target, request.path)) return false;

    while(std::getline(stream, line)) {
        if(!line.empty() && line.back() == '\r') line.pop_back();
        const size_t colon = line.find(':');
        if(colon == std::string::npos || colon == 0) return false;
        request.headers[WsUtil::toLower(WsUtil::trim(line.substr(0, colon)))] = WsUtil::trim(line.substr(colon + 1));
    }
    return true;
}

std::string header(const HttpRequest& request, const std::string& name) {
    auto it = request.headers.find(name);
    return it == request.headers.end() ? "" : it->second;
}

// restricted: only for this browser. Without "private" a shared cache in between (Cloudflare) would keep the
// file and hand it to everybody, without asking us.
std::string cacheControl(bool cacheable, bool restricted) {
    return std::string("Cache-Control: ") + (restricted ? "private, " : cacheable ? "public, " : "") +
        (cacheable ? "max-age=86400" : "no-cache") + "\r\n";
}

void sendHttp(Connection& c, int status, const std::string& reason, const std::string& mime,
              const std::string& body, bool head_only, bool cacheable, bool sandbox = false,
              const std::string& etag = "", bool restricted = false) {
    std::string response = "HTTP/1.1 " + std::to_string(status) + " " + reason + "\r\n";
    response += "Content-Type: " + mime + "\r\n";
    response += "Content-Length: " + std::to_string(body.size()) + "\r\n";
    response += cacheControl(cacheable, restricted);
    if(!etag.empty()) response += "ETag: " + etag + "\r\n";
    response += sandbox ? sandbox_security_headers : security_headers;
    response += "Connection: close\r\n\r\n";
    if(!head_only) response += body;
    std::lock_guard<std::mutex> lock(c.write_mut);
    sendAll(c.fd, response.data(), response.size());
}

void sendError(Connection& c, int status, const std::string& reason) {
    sendHttp(c, status, reason, "text/plain; charset=utf-8", std::to_string(status) + " " + reason + "\n", false, false);
}

// Origin check against cross-site websocket hijacking
bool originAllowed(const HttpRequest& request) {
    const std::string origin = WsUtil::toLower(header(request, "origin"));
    if(origin.empty()) return true; // not a browser (browsers always send Origin on websocket requests)
    if(!cfg.allowed_origins.empty()) {
        for(const auto& allowed : cfg.allowed_origins) {
            if(WsUtil::toLower(allowed) == origin) {
                return true;
            }
        }
        return false;
    }
    const size_t scheme_end = origin.find("://");
    if(scheme_end == std::string::npos) return false;
    return origin.substr(scheme_end + 3) == WsUtil::toLower(header(request, "host"));
}

std::string mimeType(const std::string& extension, bool& cacheable) {
    static const std::map<std::string, std::pair<std::string, bool>> types = {
        {".html", {"text/html; charset=utf-8", false}},
        {".css", {"text/css; charset=utf-8", false}},
        {".js", {"text/javascript; charset=utf-8", false}},
        {".json", {"application/json", false}},
        {".webmanifest", {"application/manifest+json", false}},
        {".txt", {"text/plain; charset=utf-8", false}},
        {".cpp", {"text/plain; charset=utf-8", false}}, // the C++ example bots (web/js/arena/bots)
        {".hpp", {"text/plain; charset=utf-8", false}}, // durak_bot.hpp, for C++ bots
        {".png", {"image/png", true}},
        {".jpg", {"image/jpeg", true}},
        {".jpeg", {"image/jpeg", true}},
        {".svg", {"image/svg+xml", true}},
        {".ico", {"image/x-icon", true}},
        {".woff2", {"font/woff2", true}},
        {".ttf", {"font/ttf", true}},
    };
    auto it = types.find(WsUtil::toLower(extension));
    if(it == types.end()) return "";
    cacheable = it->second.second;
    return it->second.first;
}

// Loads the whole web root into memory once. Requests are answered by exact lookup
// in this map, so paths from the network never touch the filesystem (no traversal).
void loadStaticFiles(const std::string& root, const std::string& url_prefix) {
    namespace fs = std::filesystem;
    if(root.empty()) return;
    std::error_code ec;
    if(!fs::is_directory(root, ec)) {
        std::cerr << "WARNING: web root '" << root << "' not found, the web client will not be served" << std::endl;
        return;
    }
    size_t total = 0;
    for(auto it = fs::recursive_directory_iterator(root, fs::directory_options::skip_permission_denied, ec);
        it != fs::recursive_directory_iterator(); it.increment(ec)) {
        if(ec) break;
        const fs::path& path = it->path();
        const std::string rel = fs::relative(path, root, ec).generic_string();
        if(ec || rel.empty()) continue;
        bool hidden = false;
        for(const auto& part : fs::path(rel)) {
            if(part.string().rfind('.', 0) == 0) {
                hidden = true;
            }
        }
        if(hidden) {
            if(it->is_directory(ec)) it.disable_recursion_pending();
            continue;
        }
        if(it->is_symlink(ec) || !it->is_regular_file(ec)) continue;

        bool cacheable = false;
        const std::string mime = mimeType(path.extension().string(), cacheable);
        if(mime.empty()) continue;

        std::ifstream file(path, std::ios::binary);
        std::string body((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
        total += body.size();
        if(total + static_bytes_loaded > MAX_STATIC_BYTES) {
            std::cerr << "WARNING: web root larger than " << MAX_STATIC_BYTES << " bytes, stopped loading" << std::endl;
            break;
        }
        std::string etag = WsUtil::etagOf(body);
        static_files[url_prefix + rel] = StaticFile{std::move(body), mime, cacheable, std::move(etag)};
    }
    static_bytes_loaded += total;
    std::cout << "serving static files from " << root << " under " << url_prefix << std::endl;
}

// Game recordings (written by the server, see Server/include/replay.hpp). Only names of exactly
// 32 hex characters are looked up, so a request can never reach any other file.
void serveReplay(Connection& c, const std::string& name, bool head) {
    constexpr std::size_t MAX_REPLAY_BYTES = 8 * 1024 * 1024;
    static const std::regex pattern("^[0-9a-f]{32}$");
    if(cfg.replay_dir.empty() || !std::regex_match(name, pattern)) return sendError(c, 404, "Not Found");
    std::ifstream file(std::filesystem::path(cfg.replay_dir) / (name + ".json"), std::ios::binary);
    if(!file) return sendError(c, 404, "Not Found");
    std::string body;
    char chunk[16384];
    while(file.read(chunk, sizeof(chunk)) || file.gcount() > 0) {
        body.append(chunk, static_cast<std::size_t>(file.gcount()));
        if(body.size() > MAX_REPLAY_BYTES) return sendError(c, 404, "Not Found");
    }
    sendHttp(c, 200, "OK", "application/json; charset=utf-8", body, head, true); // a recording never changes
}

// The leaderboard of the bot arena (written by the arena service): changes all the time, never cached.
void serveLeaderboard(Connection& c, bool head) {
    constexpr std::size_t MAX_LEADERBOARD_BYTES = 1024 * 1024;
    if(cfg.arena_dir.empty()) return sendError(c, 404, "Not Found");
    std::ifstream file(std::filesystem::path(cfg.arena_dir) / "leaderboard.json", std::ios::binary);
    if(!file) return sendHttp(c, 200, "OK", "application/json; charset=utf-8", "{\"bots\":[]}", head, false);
    std::string body((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    if(body.size() > MAX_LEADERBOARD_BYTES) return sendError(c, 404, "Not Found");
    sendHttp(c, 200, "OK", "application/json; charset=utf-8", body, head, false);
}

// The records of ranked games (written by the game server, Server/src/records.cpp, next to the replays):
// change after every ranked game, never cached. Only the public file: records-state.json is never served.
void serveRecords(Connection& c, bool head) {
    constexpr std::size_t MAX_RECORDS_BYTES = 1024 * 1024;
    const std::string empty = "{\"version\":1,\"records\":[]}";
    if(cfg.replay_dir.empty()) return sendHttp(c, 200, "OK", "application/json; charset=utf-8", empty, head, false);
    std::ifstream file(std::filesystem::path(cfg.replay_dir) / "records.json", std::ios::binary);
    if(!file) return sendHttp(c, 200, "OK", "application/json; charset=utf-8", empty, head, false);
    std::string body((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    if(body.size() > MAX_RECORDS_BYTES) return sendError(c, 404, "Not Found");
    sendHttp(c, 200, "OK", "application/json; charset=utf-8", body, head, false);
}

// Bug reports (written by the game server, Server/src/bug_reports.cpp): the screenshot and the report the
// player sent, linked from the GitHub issue. Only <32 hex>.jpg and <32 hex>.json are looked up; the
// server's own part of a report (<id>.server.json: every hand of the game) is never served.
void serveBugReport(Connection& c, const std::string& name, bool head) {
    constexpr std::size_t MAX_BUG_REPORT_BYTES = 4 * 1024 * 1024;
    static const std::regex pattern("^[0-9a-f]{32}\\.(jpg|json)$");
    if(cfg.bug_report_dir.empty() || !std::regex_match(name, pattern)) return sendError(c, 404, "Not Found");
    std::ifstream file(std::filesystem::path(cfg.bug_report_dir) / name, std::ios::binary);
    if(!file) return sendError(c, 404, "Not Found");
    std::string body((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    if(body.size() > MAX_BUG_REPORT_BYTES) return sendError(c, 404, "Not Found");
    const bool image = name.compare(name.size() - 4, 4, ".jpg") == 0;
    sendHttp(c, 200, "OK", image ? "image/jpeg" : "application/json; charset=utf-8", body, head, true); // never changes
}

bool isPrivateThemeFile(const std::string& path) {
    for(const auto& id : cfg.private_themes) {
        const std::string folder = "/themes/" + id + "/";
        if(path.compare(0, folder.size(), folder) == 0) return true;
    }
    return false;
}

bool mayUsePrivateThemes(const HttpRequest& request) {
    const std::string key = WsUtil::cookieValue(header(request, "cookie"), "durak-themes");
    if(key.empty()) return false;
    std::lock_guard<std::mutex> lock(theme_keys_mut);
    return theme_keys.count(key) > 0;
}

// the list of designs for everybody else: without the private ones. A list we can't read is not sent at all.
void buildPublicThemeList() {
    for(const auto& id : cfg.private_themes) {
        const bool found = std::any_of(static_files.begin(), static_files.end(), [&](const auto& file) {
            return file.first.rfind("/themes/" + id + "/", 0) == 0;
        });
        std::cout << (found ? "private design: " : "WARNING: private design without files (a typo?): ") << id << std::endl;
    }
    auto it = static_files.find(THEME_LIST_PATH);
    if(cfg.private_themes.empty() || it == static_files.end()) return;
    rapidjson::Document all, open;
    open.SetArray();
    if(all.Parse(it->second.body.c_str()).HasParseError() || !all.IsArray()) {
        std::cerr << "WARNING: " << THEME_LIST_PATH << " is not a list, no designs are offered" << std::endl;
    } else {
        for(const auto& theme : all.GetArray()) {
            if(!theme.IsObject() || !theme.HasMember("id") || !theme["id"].IsString()) continue;
            const std::string id = theme["id"].GetString();
            if(std::find(cfg.private_themes.begin(), cfg.private_themes.end(), id) != cfg.private_themes.end()) continue;
            open.PushBack(rapidjson::Value(theme, open.GetAllocator()), open.GetAllocator());
        }
    }
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
    open.Accept(writer);
    const std::string body = buffer.GetString();
    public_theme_list = StaticFile{body, it->second.mime, false, WsUtil::etagOf(body)};
}

void serveStatic(Connection& c, const HttpRequest& request) {
    const bool head = request.method == "HEAD";
    if(request.method != "GET" && !head) return sendError(c, 405, "Method Not Allowed");
    if(request.path == "/healthz") return sendHttp(c, 200, "OK", "text/plain; charset=utf-8", "ok\n", head, false);
    static const std::string replays = "/replays/", json = ".json";
    if(request.path.size() > replays.size() + json.size() && request.path.compare(0, replays.size(), replays) == 0 &&
       request.path.compare(request.path.size() - json.size(), json.size(), json) == 0) {
        return serveReplay(c, request.path.substr(replays.size(), request.path.size() - replays.size() - json.size()), head);
    }

    if(request.path == "/arena/leaderboard.json") return serveLeaderboard(c, head);
    if(request.path == "/records.json") return serveRecords(c, head);
    static const std::string bug_reports = "/bug-reports/";
    if(request.path.compare(0, bug_reports.size(), bug_reports) == 0) {
        return serveBugReport(c, request.path.substr(bug_reports.size()), head);
    }

    const std::string path = request.path == "/" ? "/index.html" : request.path;
    auto it = static_files.find(path);
    if(it == static_files.end()) return sendError(c, 404, "Not Found");
    const bool theme_list = path == THEME_LIST_PATH && !cfg.private_themes.empty();
    const bool restricted = theme_list || isPrivateThemeFile(path);
    const bool allowed = !restricted || mayUsePrivateThemes(request);
    if(!allowed && !theme_list) return sendError(c, 404, "Not Found"); // the same answer as for a file we don't have
    const StaticFile& file = allowed ? it->second : public_theme_list;
    const bool sandbox = path == SANDBOX_WORKER_PATH;
    // the browser still has this version (JS and CSS are sent with no-cache: it asks every time, and this answer
    // is a few hundred bytes instead of the whole file)
    if(WsUtil::etagMatches(header(request, "if-none-match"), file.etag)) {
        std::string response = "HTTP/1.1 304 Not Modified\r\nETag: " + file.etag + "\r\n";
        response += cacheControl(file.cacheable, restricted);
        response += sandbox ? sandbox_security_headers : security_headers;
        response += "Connection: close\r\n\r\n";
        std::lock_guard<std::mutex> lock(c.write_mut);
        sendAll(c.fd, response.data(), response.size());
        return;
    }
    sendHttp(c, 200, "OK", file.mime, file.body, head, file.cacheable, sandbox, file.etag, restricted);
}

////////////////////////
// websocket sessions
////////////////////////

// reads the {"session": "..."} hello and attaches the socket to a new or existing session
bool attachSession(const ConnPtr& c, ClientID& id) {
    Frame frame;
    const uint16_t result = readFrame(c->fd, frame, MAX_HELLO_BYTES);
    if(result != 0) {
        if(result != CONNECTION_GONE) closeConnection(*c, result, "");
        return false;
    }
    if(frame.opcode != OP_TEXT || !frame.fin) {
        closeConnection(*c, CLOSE_POLICY, "expected session hello");
        return false;
    }

    std::string token;
    {
        rapidjson::Document doc;
        if(doc.Parse(frame.payload.c_str(), frame.payload.size()).HasParseError() || !doc.IsObject() ||
           !doc.HasMember("session") || !doc["session"].IsString() || doc["session"].GetStringLength() > 128) {
            closeConnection(*c, CLOSE_POLICY, "invalid session hello");
            return false;
        }
        token = doc["session"].GetString();
    }

    ConnPtr replaced;
    bool resumed = false;
    {
        std::lock_guard<std::mutex> lock(state_mut);
        auto it = token.empty() ? token_index.end() : token_index.find(token);
        if(it != token_index.end()) {
            Session& session = sessions[it->second];
            replaced = session.conn; // same player opened a second tab / old socket still half open
            session.conn = c;
            session.ip = c->ip;
            id = session.id;
            resumed = true;
        } else {
            if(sessions.size() >= cfg.max_connections) {
                closeConnection(*c, CLOSE_TRY_AGAIN, "server full");
                return false;
            }
            id = next_id++;
            token = SecureRandom::hex(32); // 256 bit, never derived from anything the client sent
            sessions[id] = Session{id, token, c, {}, c->ip};
            token_index[token] = id;
        }
        ws_conns.insert(c);

        // the hello is sent while holding state_mut so that no game message can overtake it
        std::string hello = "{\"session\":\"" + token + "\",\"client_id\":" + std::to_string(id) +
                            ",\"resumed\":" + (resumed ? "true" : "false") + "}";
        sendFrame(*c, OP_TEXT, hello);
        if(resumed) pushEvent(id, std::make_unique<ClientReconnectEvent>());
    }
    if(replaced) closeConnection(*replaced, CLOSE_POLICY, "session resumed in another tab");
    return true;
}

// at most MAX_DORMANT_PER_IP waiting sessions per address: the oldest ones end now (as if their reconnect time ran
// out). A real player reconnects into their newest session, so this only hurts someone who connects and drops
// again and again. Called with state_mut held.
void endOldestDormant(const std::string& ip) {
    while(true) {
        size_t dormant = 0;
        auto oldest = sessions.end();
        for(auto it = sessions.begin(); it != sessions.end(); ++it) {
            if(it->second.conn || it->second.ip != ip) continue;
            ++dormant;
            if(oldest == sessions.end() || it->second.dormant_since < oldest->second.dormant_since) oldest = it;
        }
        if(dormant <= MAX_DORMANT_PER_IP) return;
        const ClientID id = oldest->first;
        std::cerr << "session " << id << " ended early: too many waiting sessions from one address" << std::endl;
        token_index.erase(oldest->second.token);
        sessions.erase(oldest);
        pushEvent(id, std::make_unique<RemoteDisconnectEvent>());
    }
}

void websocketLoop(const ConnPtr& c) {
    setTimeouts(c->fd, HANDSHAKE_TIMEOUT_S, SEND_TIMEOUT_S);
    ClientID id = 0;
    if(!attachSession(c, id)) return;

    setTimeouts(c->fd, IDLE_TIMEOUT_S, SEND_TIMEOUT_S);
    TokenBucket rate(cfg.messages_per_second, cfg.message_burst);
    int invalid_messages = 0;
    bool left_on_purpose = false;
    bool fragmented = false;
    std::string fragments;

    while(true) {
        Frame frame;
        const uint16_t result = readFrame(c->fd, frame, cfg.max_message_bytes);
        if(result == CONNECTION_GONE) break;
        if(result != 0) {
            closeConnection(*c, result, "");
            break;
        }

        std::string text;
        bool complete = false;
        switch(frame.opcode) {
            case OP_PING:
                sendFrame(*c, OP_PONG, frame.payload);
                continue;
            case OP_PONG:
                continue;
            case OP_CLOSE: {
                uint16_t code = CLOSE_NORMAL;
                if(frame.payload.size() >= 2) code = (uint16_t(uint8_t(frame.payload[0])) << 8) | uint8_t(frame.payload[1]);
                left_on_purpose = (code == CLOSE_LEAVE);
                closeConnection(*c, CLOSE_NORMAL, "");
                break;
            }
            case OP_TEXT:
                if(fragmented) {
                    closeConnection(*c, CLOSE_PROTOCOL, "");
                    break;
                }
                if(!frame.fin) {
                    fragmented = true;
                    fragments = std::move(frame.payload);
                    continue;
                }
                text = std::move(frame.payload);
                complete = true;
                break;
            case OP_CONT:
                if(!fragmented) {
                    closeConnection(*c, CLOSE_PROTOCOL, "");
                    break;
                }
                if(fragments.size() + frame.payload.size() > cfg.max_message_bytes) {
                    closeConnection(*c, CLOSE_TOO_BIG, "");
                    break;
                }
                fragments += frame.payload;
                if(!frame.fin) continue;
                text = std::move(fragments);
                fragments.clear();
                fragmented = false;
                complete = true;
                break;
            case OP_BINARY:
                closeConnection(*c, CLOSE_UNSUPPORTED, "text only");
                break;
            default:
                closeConnection(*c, CLOSE_PROTOCOL, "");
                break;
        }
        if(!complete) break; // a close was sent above

        if(!rate.take()) {
            std::cerr << "client " << id << " exceeded the message rate limit" << std::endl;
            closeConnection(*c, CLOSE_POLICY, "rate limit");
            break;
        }

        auto message = deserialiseMessage(text);
        // only game input is accepted from clients; this also stops them from forging
        // the disconnect/reconnect events that the networking layer generates
        if(!message || !isClientToServerMessage(message->messageType)) {
            if(++invalid_messages > MAX_INVALID_MESSAGES) {
                closeConnection(*c, CLOSE_POLICY, "too many invalid messages");
                break;
            }
            continue;
        }
        if(cfg.debug_log) {
            // never log access tokens, not even in debug mode
            const bool secret = message->messageType == MESSAGETYPE_CLIENT_AUTH_EVENT;
            std::cout << "(network debug) RECEIVED from " << id << ": " << (secret ? "[sign-in token redacted]" : text) << std::endl;
        }
        pushEvent(id, std::move(message));
    }

    std::lock_guard<std::mutex> lock(state_mut);
    ws_conns.erase(c);
    auto it = sessions.find(id);
    if(it == sessions.end() || it->second.conn != c) return; // closed by the server or replaced by a newer socket
    if(left_on_purpose) {
        token_index.erase(it->second.token);
        sessions.erase(it);
        pushEvent(id, std::make_unique<RemoteDisconnectEvent>());
    } else {
        it->second.conn = nullptr;
        it->second.dormant_since = Clock::now();
        pushEvent(id, std::make_unique<ClientConnectionLostEvent>());
        endOldestDormant(it->second.ip);
    }
}

// releases the per ip connection slot when the connection thread ends
struct IpSlot {
    std::string ip;
    bool held = false;
    ~IpSlot() {
        std::lock_guard<std::mutex> lock(state_mut);
        if(held && --conns_per_ip[ip] == 0) conns_per_ip.erase(ip);
        --total_conns;
    }
};

void connectionThread(ConnPtr c, std::string peer_ip) {
    IpSlot slot;
    try {
        setTimeouts(c->fd, HANDSHAKE_TIMEOUT_S, SEND_TIMEOUT_S);
        int one = 1;
        setsockopt(c->fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));

        HttpRequest request;
        bool trailing_data = false;
        if(!readHttpRequest(c->fd, request, trailing_data)) return sendError(*c, 400, "Bad Request");

        std::string ip = peer_ip;
        if(cfg.trust_proxy) {
            const std::string proxied = WsUtil::proxiedAddress(cfg.proxy_ip_header, header(request, cfg.proxy_ip_header));
            if(!proxied.empty()) ip = proxied;
        }
        ip = WsUtil::addressKey(ip); // IPv6: the /64 network counts as one address
        c->ip = ip;
        slot.ip = ip;

        {
            std::lock_guard<std::mutex> lock(state_mut);
            if(conns_per_ip[ip] >= cfg.max_connections_per_ip) {
                if(conns_per_ip[ip] == 0) conns_per_ip.erase(ip);
            } else {
                ++conns_per_ip[ip];
                slot.held = true;
            }
        }
        if(!slot.held) return sendError(*c, 429, "Too Many Requests");

        if(request.path != "/ws") return serveStatic(*c, request);

        // websocket upgrade
        if(request.method != "GET") return sendError(*c, 405, "Method Not Allowed");
        const std::string key = header(request, "sec-websocket-key");
        if(WsUtil::toLower(header(request, "upgrade")) != "websocket" ||
           WsUtil::toLower(header(request, "connection")).find("upgrade") == std::string::npos ||
           header(request, "sec-websocket-version") != "13" || key.size() != 24 || trailing_data) {
            return sendError(*c, 400, "Bad Request");
        }
        if(!originAllowed(request)) {
            std::cerr << "rejected websocket from foreign origin: " << header(request, "origin") << std::endl;
            return sendError(*c, 403, "Forbidden");
        }
        {
            std::lock_guard<std::mutex> lock(state_mut);
            // bound memory without forgetting the addresses that are still limited (clearing the whole table, as
            // before, gave every address a fresh limit, also on purpose by an attacker with many addresses)
            if(handshake_buckets.size() >= MAX_HANDSHAKE_BUCKETS && !handshake_buckets.count(ip)) {
                const auto now = Clock::now();
                for(auto b = handshake_buckets.begin(); b != handshake_buckets.end();) {
                    if(b->second.recovered(now)) b = handshake_buckets.erase(b);
                    else ++b;
                }
            }
            const bool refuse_new = handshake_buckets.size() >= MAX_HANDSHAKE_BUCKETS_HARD && !handshake_buckets.count(ip);
            auto it = refuse_new ? handshake_buckets.end()
                                 : handshake_buckets.try_emplace(ip, HANDSHAKE_RATE_PER_IP, HANDSHAKE_BURST_PER_IP).first;
            if(refuse_new || !it->second.take()) {
                std::lock_guard<std::mutex> write_lock(c->write_mut);
                const std::string busy = "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                sendAll(c->fd, busy.data(), busy.size());
                return;
            }
        }

        const std::string response =
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Accept: " + WsUtil::acceptKey(key) + "\r\n\r\n";
        {
            std::lock_guard<std::mutex> lock(c->write_mut);
            if(!sendAll(c->fd, response.data(), response.size())) return;
        }
        websocketLoop(c);
    } catch(const std::exception& e) {
        std::cerr << "connection error: " << e.what() << std::endl;
    }
}

void acceptLoop() {
    while(true) {
        sockaddr_storage addr{};
        socklen_t length = sizeof(addr);
        int fd = ::accept(listen_fd, reinterpret_cast<sockaddr*>(&addr), &length);
        if(fd < 0) {
            if(errno == EMFILE || errno == ENFILE) std::this_thread::sleep_for(std::chrono::milliseconds(100));
            continue;
        }
        {
            std::lock_guard<std::mutex> lock(state_mut);
            if(total_conns >= cfg.max_connections) {
                ::close(fd);
                continue;
            }
            ++total_conns;
        }
        auto connection = std::make_shared<Connection>(fd);
        try {
            std::thread(connectionThread, connection, peerAddress(addr)).detach();
        } catch(const std::system_error&) {
            std::lock_guard<std::mutex> lock(state_mut);
            --total_conns;
        }
    }
}

void janitorLoop() {
    auto last_ping = Clock::now();
    while(true) {
        std::this_thread::sleep_for(std::chrono::seconds(1));
        const auto now = Clock::now();

        std::vector<ConnPtr> to_ping;
        {
            std::lock_guard<std::mutex> lock(state_mut);
            for(auto it = sessions.begin(); it != sessions.end();) {
                const bool expired = !it->second.conn &&
                    now - it->second.dormant_since > std::chrono::seconds(cfg.reconnect_grace_seconds);
                if(expired) {
                    const ClientID id = it->first;
                    token_index.erase(it->second.token);
                    it = sessions.erase(it);
                    pushEvent(id, std::make_unique<RemoteDisconnectEvent>());
                } else ++it;
            }
            if(now - last_ping > std::chrono::seconds(PING_INTERVAL_S)) {
                to_ping.assign(ws_conns.begin(), ws_conns.end());
                last_ping = now;
            }
        }
        for(auto& c : to_ping) sendFrame(*c, OP_PING, "");
    }
}

} // anonymous namespace

void allowPrivateThemes(const std::string& key) {
    if(key.empty()) return;
    std::lock_guard<std::mutex> lock(theme_keys_mut);
    theme_keys.insert(key);
}

void openSocket(const ServerConfig& config) {
    cfg = config;
    signal(SIGPIPE, SIG_IGN);
    security_headers = buildSecurityHeaders(cfg.extra_connect_src);
    sandbox_security_headers = buildSandboxHeaders();
    loadStaticFiles(cfg.web_root, "/");
    loadStaticFiles(cfg.asset_root, "/assets/");
    buildPublicThemeList();
    // runtime configuration for the web client (public values only)
    const std::string client_config = cfg.client_config_json.empty() ? "{}" : cfg.client_config_json;
    static_files["/config.json"] = StaticFile{client_config, "application/json", false, WsUtil::etagOf(client_config)};

    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    hints.ai_flags = AI_PASSIVE | AI_NUMERICHOST;
    addrinfo* result = nullptr;
    const std::string port = std::to_string(cfg.port);
    if(getaddrinfo(cfg.bind_address.c_str(), port.c_str(), &hints, &result) != 0 || !result)
        THROW_ERROR("invalid bind address " + cfg.bind_address);

    listen_fd = ::socket(result->ai_family, result->ai_socktype, result->ai_protocol);
    if(listen_fd < 0) {
        freeaddrinfo(result);
        THROW_ERROR("FAILED TO CREATE SOCKET");
    }
    int one = 1;
    setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    if(::bind(listen_fd, result->ai_addr, result->ai_addrlen) != 0) {
        freeaddrinfo(result);
        THROW_ERROR("FAILED TO BIND " + cfg.bind_address + ":" + port + " (" + std::strerror(errno) + ")");
    }
    freeaddrinfo(result);
    if(::listen(listen_fd, 128) != 0) THROW_ERROR("FAILED TO LISTEN");

    if(::pipe(writer_wake) != 0) THROW_ERROR("FAILED TO CREATE PIPE");
    for(const int fd : writer_wake) {
        ::fcntl(fd, F_SETFL, O_NONBLOCK);
        ::fcntl(fd, F_SETFD, FD_CLOEXEC);
    }

    std::thread(writerLoop).detach();
    std::thread(acceptLoop).detach();
    std::thread(janitorLoop).detach();
    std::cout << "listening on " << cfg.bind_address << ":" << cfg.port << std::endl;
}

void openSocket(uint port) {
    ServerConfig config;
    config.port = port;
    openSocket(config);
}

// messages held back while a server bot tries a move (see holdMessages in network.hpp)
thread_local std::vector<std::pair<ClientID, std::string>>* held_messages = nullptr;

bool sendJson(ClientID id, const std::string& json) {
    ConnPtr c;
    {
        std::lock_guard<std::mutex> lock(state_mut);
        auto it = sessions.find(id);
        if(it == sessions.end() || !it->second.conn) return false;
        c = it->second.conn;
    }
    if(cfg.debug_log) std::cout << "(network debug) SENDING to " << id << ": " << json << std::endl;
    return sendFrame(*c, OP_TEXT, json);
}

void holdMessages() {
    if(!held_messages) held_messages = new std::vector<std::pair<ClientID, std::string>>();
}

void releaseMessages(bool deliver) {
    std::vector<std::pair<ClientID, std::string>>* held = held_messages;
    held_messages = nullptr;
    if(!held) return;
    if(deliver) for(const auto& [id, json] : *held) sendJson(id, json);
    delete held;
}

bool sendMessage(std::unique_ptr<Message> message, ClientID id) {
    if(held_messages) {
        held_messages->emplace_back(id, message->toJson());
        return true;
    }
    return sendJson(id, message->toJson());
}

void injectMessage(ClientID id, std::unique_ptr<Message> message) {
    pushEvent(id, std::move(message));
}

std::unique_ptr<Message> reciveMessage(ClientID &id) {
    std::unique_lock<std::mutex> lock(queue_mut);
    queue_cv.wait(lock, []{ return !queue.empty(); });
    auto entry = std::move(queue.front());
    queue.pop_front();
    id = entry.first;
    return std::move(entry.second);
}

std::string clientAddress(ClientID id) {
    std::lock_guard<std::mutex> lock(state_mut);
    const auto it = sessions.find(id);
    return it == sessions.end() ? "" : it->second.ip;
}

void closeClient(ClientID id) {
    ConnPtr c;
    {
        std::lock_guard<std::mutex> lock(state_mut);
        auto it = sessions.find(id);
        if(it == sessions.end()) return;
        c = it->second.conn;
        token_index.erase(it->second.token);
        sessions.erase(it);
    }
    if(c) closeConnection(*c, CLOSE_NORMAL, "session ended");
}

} // namespace Network
