#define NETWORKTYPE_SERVER
#include <Networking/network.hpp>
#include <Networking/message.hpp>

#include "../include/server.hpp"
#include "../include/accounts.hpp"
#include "../include/replay.hpp"
#include "../include/records.hpp"
#include "../include/bots.hpp"
#include "../include/bug_reports.hpp"
#include "../include/private_themes.hpp"
#include "../include/visits.hpp"

#include <cctype>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <sstream>
#include <thread>

/*
DurakServer entry point. Configuration comes from environment variables so the
same binary works locally and in the Docker deployment:

  DURAK_PORT                 port to listen on (default 42069)
  DURAK_BIND                 address to bind (default 0.0.0.0)
  DURAK_WEB_ROOT             folder with the web client (default: ./web, ../web or ../../web)
  DURAK_ASSET_ROOT           folder served under /assets/ (default: Client/resources next to the web root)
  DURAK_ALLOWED_ORIGINS      comma separated list, e.g. https://durak.example.com
                             (default: only same origin as the Host header)
  DURAK_TRUST_PROXY          1 = take the client ip from a header of the proxy (only behind your own proxy)
  DURAK_PROXY_HEADER         that header (default X-Forwarded-For, its last entry); CF-Connecting-IP behind a
                             Cloudflare Tunnel
  DURAK_RECONNECT_GRACE      seconds a disconnected player keeps their seat (default 90)
  DURAK_DEBUG                1 = log every message (never in production, it logs players' hands)

Durak Ranked accounts (optional; without them everybody plays as a guest):
  DURAK_SUPABASE_URL         the Durak Ranked Supabase project, e.g. https://abcd.supabase.co
  DURAK_SUPABASE_KEY         its PUBLIC publishable/anon key (the one the Durak Ranked website uses).
                             Never put the service role key here.
  DURAK_RANKED_SIGNUP_URL    where guests can create an account (default https://durak-ranked.pages.dev)
  DURAK_REPLAY_DIR           folder for game recordings (replays) and the records of ranked games
                             (records.json, records-state.json); empty = games are not recorded, no records
  DURAK_BOTS_DIR             folder for the uploaded bots of the bot arena; empty = no bot arena
  DURAK_ARENA_DIR            folder the arena service writes its results to (served as /arena/leaderboard.json)
  DURAK_RANKED_RESULT_SECRET shared secret for booking ranked games into the Online rating
                             (see deploy/ACCOUNTS.md); empty = ranked results are not booked

Bug reports (optional, see Server/include/bug_reports.hpp and deploy/BUG_REPORTS.md):
  DURAK_BUG_REPORT_DIR       folder for the bug reports of the players; empty = no bug button reports
  DURAK_GITHUB_TOKEN         a GitHub token that may open issues in DURAK_GITHUB_REPO; empty = no issues
  DURAK_GITHUB_REPO          owner/name of the repository for the issues
  DURAK_PUBLIC_URL           the game's address, for the links in the issues (default: the first allowed origin)
  DURAK_GITHUB_API           only for tests: the address of a fake GitHub (default https://api.github.com)
  DURAK_BUG_REPORT_ADMINS    Durak Ranked usernames (comma separated) that see every report in the app (the inbox)

Visitors per link (optional, see Server/include/visits.hpp):
  DURAK_RESULT_DIR           folder for ranked results that are not booked yet; empty = a restart loses them
  DURAK_STATS_DIR            folder for visits.json; empty = visits are not counted

Private designs (optional, see Server/include/private_themes.hpp and deploy/ACCOUNTS.md):
  DURAK_PRIVATE_THEMES       designs (folders in web/themes/, comma separated) that only chosen players may see;
                             empty = every design is public
  DURAK_PRIVATE_THEME_USERS  the Durak Ranked usernames (comma separated) that may see them
  DURAK_PRIVATE_THEME_BEFORE everybody whose account is older than this time may see them too (UTC, like
                             2026-12-24T12:40:00Z); empty = only the usernames
*/

namespace {
    std::string env(const char* name, const std::string& fallback = "") {
        const char* value = std::getenv(name);
        return value ? std::string(value) : fallback;
    }

    // a comma separated list, spaces around the entries are ignored
    std::vector<std::string> envList(const char* name) {
        std::vector<std::string> entries;
        std::stringstream list(env(name));
        std::string entry;
        while(std::getline(list, entry, ',')) {
            entry.erase(0, entry.find_first_not_of(" \t"));
            entry.erase(entry.find_last_not_of(" \t") + 1);
            if(!entry.empty()) entries.push_back(entry);
        }
        return entries;
    }

    uint envUint(const char* name, uint fallback) {
        const std::string value = env(name);
        if(value.empty()) return fallback;
        try {
            return static_cast<uint>(std::stoul(value));
        } catch(...) {
            std::cerr << "invalid value for " << name << ", using " << fallback << std::endl;
            return fallback;
        }
    }

    std::string findWebRoot() {
        const std::string configured = env("DURAK_WEB_ROOT");
        if(!configured.empty()) return configured;
        for(const char* candidate : {"web", "../web", "../../web"}) {
            std::error_code ec;
            if(std::filesystem::exists(std::string(candidate) + "/index.html", ec)) return candidate;
        }
        return "";
    }

    std::string findAssetRoot(const std::string& web_root) {
        const std::string configured = env("DURAK_ASSET_ROOT");
        if(!configured.empty()) return configured;
        if(web_root.empty()) return "";
        const std::string candidate = web_root + "/../Client/resources";
        std::error_code ec;
        return std::filesystem::is_directory(candidate, ec) ? candidate : "";
    }

    Network::ServerConfig loadConfig() {
        Network::ServerConfig config;
        config.port = envUint("DURAK_PORT", 42069);
        config.bind_address = env("DURAK_BIND", "0.0.0.0");
        config.web_root = findWebRoot();
        config.asset_root = findAssetRoot(config.web_root);
        config.trust_proxy = env("DURAK_TRUST_PROXY") == "1";
        // header names are compared in lower case (the server stores the request's headers that way)
        config.proxy_ip_header.clear();
        for(const char c : env("DURAK_PROXY_HEADER")) {
            if(c != ' ') config.proxy_ip_header.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
        }
        if(config.proxy_ip_header.empty()) config.proxy_ip_header = "x-forwarded-for";
        config.reconnect_grace_seconds = envUint("DURAK_RECONNECT_GRACE", 90);
        config.debug_log = env("DURAK_DEBUG") == "1";
        // the records first: the replays that hold one must be known before the replay cleanup runs
        Records::configure(env("DURAK_REPLAY_DIR"));
        if(Replays::configure(env("DURAK_REPLAY_DIR"))) config.replay_dir = env("DURAK_REPLAY_DIR");
        else Records::configure(""); // records live next to the replays: off without them
        if(Bots::configure(env("DURAK_BOTS_DIR"), env("DURAK_ARENA_DIR"))) config.arena_dir = env("DURAK_ARENA_DIR");

        std::stringstream origins(env("DURAK_ALLOWED_ORIGINS"));
        std::string origin;
        while(std::getline(origins, origin, ',')) {
            if(!origin.empty()) config.allowed_origins.push_back(origin);
        }
        return config;
    }
}

int main() {
    Network::ServerConfig config = loadConfig();

    Accounts::Config accounts;
    accounts.supabase_url = env("DURAK_SUPABASE_URL");
    while(!accounts.supabase_url.empty() && accounts.supabase_url.back() == '/') accounts.supabase_url.pop_back();
    accounts.api_key = env("DURAK_SUPABASE_KEY");
    accounts.signup_url = env("DURAK_RANKED_SIGNUP_URL", "https://durak-ranked.pages.dev");
    accounts.result_secret = env("DURAK_RANKED_RESULT_SECRET");
    accounts.result_dir = env("DURAK_RESULT_DIR");
    if(Accounts::start(accounts)) config.extra_connect_src.push_back(Accounts::apiOrigin());
    config.client_config_json = Accounts::clientConfigJson();

    BugReports::Config bug_reports;
    bug_reports.dir = env("DURAK_BUG_REPORT_DIR");
    bug_reports.github_token = env("DURAK_GITHUB_TOKEN");
    bug_reports.github_repo = env("DURAK_GITHUB_REPO");
    bug_reports.github_api = env("DURAK_GITHUB_API", bug_reports.github_api);
    bug_reports.public_url = env("DURAK_PUBLIC_URL", config.allowed_origins.empty() ? "" : config.allowed_origins.front());
    bug_reports.admins = envList("DURAK_BUG_REPORT_ADMINS");
    if(BugReports::start(bug_reports)) config.bug_report_dir = bug_reports.dir;

    Visits::start(env("DURAK_STATS_DIR"));
    config.private_themes = envList("DURAK_PRIVATE_THEMES");
    PrivateThemes::configure(config.private_themes, envList("DURAK_PRIVATE_THEME_USERS"), env("DURAK_PRIVATE_THEME_BEFORE"));

    try {
        Network::openSocket(config);
    } catch(const std::exception& e) {
        std::cerr << "could not start the server: " << e.what() << std::endl;
        return 1;
    }
    if(!config.web_root.empty()) std::cout << "open http://localhost:" << config.port << " in your browser" << std::endl;

    // timeouts in the rooms (e.g. the time to come back to a ranked game) are checked on the game thread
    std::thread([] {
        while(true) {
            std::this_thread::sleep_for(std::chrono::seconds(1));
            Network::injectMessage(0, std::make_unique<TimerEvent>());
        }
    }).detach();

    while(true) {
        ClientID client;
        std::unique_ptr<Message> msg_r = Network::reciveMessage(client);
        if(msg_r == nullptr) continue;

        // a bug in the game logic for one room must not take down every other room
        try {
            handleMessage(std::move(msg_r), client);
        } catch(const std::exception& e) {
            std::cerr << "ERROR while handling a message from client " << client << ": " << e.what() << std::endl;
        }
    }
    return 0;
}
