#include "../include/accounts.hpp"

#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>
#include <curl/curl.h>

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <mutex>
#include <regex>
#include <sstream>
#include <thread>

namespace fs = std::filesystem;

namespace Accounts {
namespace {
    constexpr size_t MAX_PENDING = 64;              // queued checks; more means someone is flooding us
    constexpr size_t WORKERS = 2;
    constexpr size_t MAX_RESPONSE_BYTES = 64 * 1024;
    constexpr long CONNECT_TIMEOUT_S = 5;
    constexpr long TOTAL_TIMEOUT_S = 10;
    constexpr size_t MAX_PENDING_RESULTS = 256;
    constexpr size_t MAX_LOGGED_ERROR_CHARS = 300;
    // waiting time before each try to book a result: right away, then 5 s, 30 s, 2 min and 10 min
    constexpr int RESULT_RETRY_DELAYS_S[] = {0, 5, 30, 120, 600};
    // after that a saved result (Config::result_dir) is tried once per hour, others are given up
    constexpr int SAVED_RESULT_RETRY_S = 3600;

    Config cfg;
    bool is_enabled = false;
    bool results_enabled = false;

    std::mutex mut;
    std::condition_variable cv;
    std::deque<std::pair<ClientID, std::string>> pending;

    struct Response {
        long status = 0;
        std::string body;
        bool too_big = false;
    };

    size_t collect(char* data, size_t size, size_t count, void* user) {
        auto* response = static_cast<Response*>(user);
        const size_t bytes = size * count;
        if(response->body.size() + bytes > MAX_RESPONSE_BYTES) {
            response->too_big = true;
            return 0; // aborts the transfer
        }
        response->body.append(data, bytes);
        return bytes;
    }

    // GET (body empty) or POST (JSON body) to Durak Ranked. Returns false on network errors.
    bool perform(const std::string& url, const std::string& bearer_token, const std::string& body, Response& response) {
        CURL* curl = curl_easy_init();
        if(!curl) {
            return false;
        }
        curl_slist* headers = nullptr;
        headers = curl_slist_append(headers, ("apikey: " + cfg.api_key).c_str());
        if(!bearer_token.empty()) {
            headers = curl_slist_append(headers, ("Authorization: Bearer " + bearer_token).c_str());
        }
        headers = curl_slist_append(headers, "Accept: application/json");
        if(!body.empty()) {
            headers = curl_slist_append(headers, "Content-Type: application/json");
            curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body.c_str());
            curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(body.size()));
        }

        curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
        curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
        curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, collect);
        curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);
        curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
        curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, CONNECT_TIMEOUT_S);
        curl_easy_setopt(curl, CURLOPT_TIMEOUT, TOTAL_TIMEOUT_S);
        curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 0L);
        // TLS certificate and host name checks are on by default in libcurl; keep them that way
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
#if LIBCURL_VERSION_NUM >= 0x075500
        curl_easy_setopt(curl, CURLOPT_PROTOCOLS_STR, "https,http");
#endif

        const CURLcode result = curl_easy_perform(curl);
        if(result == CURLE_OK) curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &response.status);
        curl_slist_free_all(headers);
        curl_easy_cleanup(curl);
        return result == CURLE_OK && !response.too_big;
    }

    // GET with the project key and the user's token
    bool get(const std::string& url, const std::string& access_token, Response& response) {
        return perform(url, access_token, "", response);
    }

    bool validUuid(const std::string& id) {
        static const std::regex uuid("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
        return std::regex_match(id, uuid);
    }

    std::unique_ptr<AuthResultEvent> verify(const std::string& access_token) {
        auto result = std::make_unique<AuthResultEvent>();

        // 1. who is this? Supabase Auth checks signature, expiry and that the session was not revoked
        Response user;
        if(!get(cfg.supabase_url + "/auth/v1/user", access_token, user)) return result; // unreachable
        if(user.status == 401 || user.status == 403) {
            result->token_rejected = true;
            return result;
        }
        if(user.status != 200) return result;
        rapidjson::Document user_doc;
        if(user_doc.Parse(user.body.c_str(), user.body.size()).HasParseError() || !user_doc.IsObject() ||
           !user_doc.HasMember("id") || !user_doc["id"].IsString()) return result;
        const std::string user_id = user_doc["id"].GetString();
        if(!validUuid(user_id)) return result;

        // 2. the current username (it can be changed in Durak Ranked, so never trust a cached one)
        Response profile;
        if(!get(cfg.supabase_url + "/rest/v1/profiles?select=username&id=eq." + user_id, access_token, profile)) return result;
        if(profile.status != 200) return result;
        rapidjson::Document profile_doc;
        if(profile_doc.Parse(profile.body.c_str(), profile.body.size()).HasParseError() || !profile_doc.IsArray() ||
           profile_doc.Size() != 1 || !profile_doc[0].IsObject() || !profile_doc[0].HasMember("username") ||
           !profile_doc[0]["username"].IsString()) return result;
        const std::string username = profile_doc[0]["username"].GetString();
        if(!validUsername(username)) return result;

        result->ok = true;
        result->user_id = user_id;
        result->username = username;
        // from Supabase Auth, not from the profile: players can not change it
        if(user_doc.HasMember("created_at") && user_doc["created_at"].IsString()) result->created_at = user_doc["created_at"].GetString();
        return result;
    }

    void worker() {
        while(true) {
            std::pair<ClientID, std::string> job;
            {
                std::unique_lock<std::mutex> lock(mut);
                cv.wait(lock, [] { return !pending.empty(); });
                job = std::move(pending.front());
                pending.pop_front();
            }
            std::unique_ptr<AuthResultEvent> result;
            try {
                result = verify(job.second);
            } catch(const std::exception& e) {
                std::cerr << "account check failed: " << e.what() << std::endl; // never log the token
                result = std::make_unique<AuthResultEvent>();
            }
            Network::injectMessage(job.first, std::move(result));
        }
    }

    ////////////////////
    // ranked results
    ////////////////////

    struct ResultJob {
        OnlineGame game;
        bool saved = false; // there is a file of it (Config::result_dir)
        size_t attempt = 0;
        std::chrono::steady_clock::time_point not_before;
    };

    std::mutex results_mut;
    std::condition_variable results_cv;
    std::deque<ResultJob> pending_results;

    std::string resultBody(const OnlineGame& game) {
        rapidjson::Document doc;
        doc.SetObject();
        auto& a = doc.GetAllocator();
        doc.AddMember("p_secret", rapidjson::Value(cfg.result_secret.c_str(), a), a);
        doc.AddMember("p_game_ref", rapidjson::Value(game.game_ref.c_str(), a), a);
        rapidjson::Value players(rapidjson::kArrayType);
        for(const std::string& id : game.players) {
            players.PushBack(rapidjson::Value(id.c_str(), a), a);
        }
        doc.AddMember("p_players", players, a);
        doc.AddMember("p_durak", rapidjson::Value(game.durak.c_str(), a), a);
        doc.AddMember("p_started_at", rapidjson::Value(game.started_at.c_str(), a), a);
        if(game.speedrun) { // left out otherwise: a Durak Ranked without the Speedrun rating (202612260002) does not know it
            doc.AddMember("p_speedrun", true, a);
        }
        rapidjson::StringBuffer buffer;
        rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
        doc.Accept(writer);
        return buffer.GetString();
    }

    // the error text from Durak Ranked, shortened to one line (it never contains the secret)
    std::string shortError(const std::string& body) {
        std::string text = body.substr(0, MAX_LOGGED_ERROR_CHARS);
        for(char& c : text) {
            if(c == '\n' || c == '\r') {
                c = ' ';
            }
        }
        return text;
    }

    // the reference is part of a file name
    bool validGameRef(const std::string& ref) {
        static const std::regex pattern("^[A-Za-z0-9_-]{8,64}$");
        return std::regex_match(ref, pattern);
    }

    fs::path resultFile(const std::string& game_ref, const std::string& ending = ".json") {
        return fs::path(cfg.result_dir) / (game_ref + ending);
    }

    // written to a temporary file first, so a half written file is never read
    bool saveResult(const OnlineGame& game) {
        if(cfg.result_dir.empty() || !validGameRef(game.game_ref)) {
            return false;
        }
        rapidjson::Document doc;
        doc.SetObject();
        auto& a = doc.GetAllocator();
        doc.AddMember("game_ref", rapidjson::Value(game.game_ref.c_str(), a), a);
        rapidjson::Value players(rapidjson::kArrayType);
        for(const std::string& id : game.players) {
            players.PushBack(rapidjson::Value(id.c_str(), a), a);
        }
        doc.AddMember("players", players, a);
        doc.AddMember("durak", rapidjson::Value(game.durak.c_str(), a), a);
        doc.AddMember("started_at", rapidjson::Value(game.started_at.c_str(), a), a);
        doc.AddMember("speedrun", game.speedrun, a);
        rapidjson::StringBuffer buffer;
        rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
        doc.Accept(writer);

        const fs::path temp = resultFile(game.game_ref, ".part");
        std::ofstream out(temp, std::ios::binary | std::ios::trunc);
        out << buffer.GetString();
        out.close();
        std::error_code ec;
        if(out) {
            fs::rename(temp, resultFile(game.game_ref), ec);
        }
        if(!out || ec) {
            std::cerr << "ranked game " << game.game_ref << ": the result could not be saved, a restart would lose it" << std::endl;
            fs::remove(temp, ec);
            return false;
        }
        return true;
    }

    bool loadResult(const fs::path& file, OnlineGame& game) {
        std::ifstream in(file, std::ios::binary);
        std::stringstream text;
        text << in.rdbuf();
        rapidjson::Document doc;
        doc.Parse(text.str().c_str());
        if(doc.HasParseError() || !doc.IsObject()) {
            return false;
        }
        for(const char* key : {"game_ref", "durak", "started_at"}) {
            if(!doc.HasMember(key) || !doc[key].IsString()) {
                return false;
            }
        }
        if(!doc.HasMember("players") || !doc["players"].IsArray()) {
            return false;
        }
        game.game_ref = doc["game_ref"].GetString();
        game.durak = doc["durak"].GetString();
        game.started_at = doc["started_at"].GetString();
        game.speedrun = doc.HasMember("speedrun") && doc["speedrun"].IsTrue();
        for(const auto& player : doc["players"].GetArray()) {
            if(!player.IsString()) {
                return false;
            }
            game.players.push_back(player.GetString());
        }
        return validGameRef(game.game_ref) && file.filename() == game.game_ref + ".json";
    }

    // the results the last run could not book: they are tried again right away, the oldest game first
    void loadSavedResults() {
        std::error_code ec;
        if(!fs::is_directory(cfg.result_dir, ec)) {
            std::cerr << "WARNING: DURAK_RESULT_DIR '" << cfg.result_dir << "' is not a folder, "
                      << "a restart loses the results that are not booked yet" << std::endl;
            cfg.result_dir.clear();
            return;
        }
        std::vector<OnlineGame> games;
        for(fs::directory_iterator it(cfg.result_dir, ec), end; !ec && it != end; it.increment(ec)) {
            if(it->path().extension() != ".json") {
                continue;
            }
            OnlineGame game;
            if(loadResult(it->path(), game)) {
                games.push_back(std::move(game));
            } else {
                std::cerr << "WARNING: " << it->path() << " is not a saved result, ignoring it" << std::endl;
            }
        }
        std::sort(games.begin(), games.end(), [](const OnlineGame& a, const OnlineGame& b) { return a.started_at < b.started_at; });
        std::lock_guard<std::mutex> lock(results_mut);
        for(OnlineGame& game : games) {
            ResultJob job;
            job.game = std::move(game);
            job.saved = true;
            job.not_before = std::chrono::steady_clock::now();
            pending_results.push_back(std::move(job));
        }
        if(!games.empty()) {
            std::cout << "Durak Ranked results: " << games.size() << " saved results to book" << std::endl;
        }
    }

    // booked: the file is not needed any more. Refused: kept under another name, for a person to look at
    void finishSavedResult(const ResultJob& job, bool booked) {
        if(!job.saved) {
            return;
        }
        std::error_code ec;
        if(booked) {
            fs::remove(resultFile(job.game.game_ref), ec);
        } else {
            fs::rename(resultFile(job.game.game_ref), resultFile(job.game.game_ref, ".refused"), ec);
        }
        if(ec) {
            std::cerr << "ranked game " << job.game.game_ref << ": could not clean up its saved result" << std::endl;
        }
    }

    enum class BookingResult { BOOKED, RETRY, FAILED };

    BookingResult book(const OnlineGame& game) {
        // a legacy anon key is a JWT and also goes into Authorization; a publishable key only into apikey
        const bool legacy_key = cfg.api_key.rfind("sb_publishable_", 0) != 0;
        Response response;
        if(!perform(cfg.supabase_url + "/rest/v1/rpc/record_online_game", legacy_key ? cfg.api_key : "",
                    resultBody(game), response)) {
            std::cerr << "ranked game " << game.game_ref << ": Durak Ranked not reachable" << std::endl;
            return BookingResult::RETRY;
        }
        if(response.status == 200) {
            std::cout << "ranked game " << game.game_ref << ": booked into the " << (game.speedrun ? "Speedrun" : "Online") << " rating" << std::endl;
            return BookingResult::BOOKED;
        }
        std::cerr << "ranked game " << game.game_ref << ": booking failed (HTTP " << response.status << "): "
                  << shortError(response.body) << std::endl;
        if(response.status == 429 || response.status >= 500) {
            return BookingResult::RETRY;
        }
        // wrong secret or key, or the function is missing: the game is fine, somebody has to fix the setup
        if(response.status == 401 || response.status == 403 || response.status == 404) {
            return BookingResult::RETRY;
        }
        return BookingResult::FAILED; // refused (invalid game): trying again would not help
    }

    void resultWorker() {
        while(true) {
            ResultJob job;
            {
                std::unique_lock<std::mutex> lock(results_mut);
                results_cv.wait(lock, [] { return !pending_results.empty(); });
                // the job that may run first (retries wait for their time)
                auto next = pending_results.begin();
                for(auto it = pending_results.begin(); it != pending_results.end(); ++it) {
                    if(it->not_before < next->not_before) {
                        next = it;
                    }
                }
                if(next->not_before > std::chrono::steady_clock::now()) {
                    results_cv.wait_until(lock, next->not_before);
                    continue;
                }
                job = std::move(*next);
                pending_results.erase(next);
            }

            BookingResult result = BookingResult::FAILED;
            try {
                result = book(job.game);
            } catch(const std::exception& e) {
                std::cerr << "ranked game " << job.game.game_ref << ": booking failed: " << e.what() << std::endl;
            }
            if(result != BookingResult::RETRY) {
                finishSavedResult(job, result == BookingResult::BOOKED);
                continue;
            }

            ++job.attempt;
            const bool slow = job.attempt >= std::size(RESULT_RETRY_DELAYS_S);
            if(slow && !job.saved) {
                std::cerr << "ranked game " << job.game.game_ref << ": giving up, the result was NOT booked" << std::endl;
                continue;
            }
            job.not_before = std::chrono::steady_clock::now() + std::chrono::seconds(slow ? SAVED_RESULT_RETRY_S : RESULT_RETRY_DELAYS_S[job.attempt]);
            {
                std::lock_guard<std::mutex> lock(results_mut);
                pending_results.push_back(std::move(job));
            }
            results_cv.notify_one();
        }
    }

    // long and random enough that it can not be guessed
    bool validSecret(const std::string& secret) {
        static const std::regex pattern("^[A-Za-z0-9_-]{32,256}$");
        return std::regex_match(secret, pattern);
    }

    // only https (or plain http to this machine, for local development with `supabase start`)
    bool validApiUrl(const std::string& url) {
        static const std::regex https("^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$");
        static const std::regex local("^http://(localhost|127\\.0\\.0\\.1)(:[0-9]{1,5})?$");
        return std::regex_match(url, https) || std::regex_match(url, local);
    }

    bool validKey(const std::string& key) {
        if(key.empty() || key.size() > 1024) return false;
        for(const unsigned char c : key) {
            if(!(std::isalnum(c) || c == '-' || c == '_' || c == '.')) {
                return false;
            }
        }
        return true;
    }
}

bool validUsername(const std::string& name) {
    static const std::regex pattern("^[A-Za-z0-9_]{3,22}$");
    return std::regex_match(name, pattern);
}

bool start(const Config& config) {
    if(config.supabase_url.empty() && config.api_key.empty()) {
        std::cout << "Durak Ranked accounts: off (set DURAK_SUPABASE_URL and DURAK_SUPABASE_KEY to enable)" << std::endl;
        return false;
    }
    if(!validApiUrl(config.supabase_url) || !validKey(config.api_key)) {
        std::cerr << "Durak Ranked accounts: invalid DURAK_SUPABASE_URL or DURAK_SUPABASE_KEY, accounts are OFF" << std::endl;
        return false;
    }
    cfg = config;
    // shown as a link to guests, so only plain https addresses
    static const std::regex signup("^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?$");
    if(!cfg.signup_url.empty() && !std::regex_match(cfg.signup_url, signup)) {
        std::cerr << "Durak Ranked accounts: DURAK_RANKED_SIGNUP_URL must be a plain https:// address, ignoring it" << std::endl;
        cfg.signup_url.clear();
    }
    if(curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) {
        std::cerr << "Durak Ranked accounts: libcurl init failed, accounts are OFF" << std::endl;
        return false;
    }
    for(size_t i = 0; i < WORKERS; ++i) std::thread(worker).detach();
    is_enabled = true;
    std::cout << "Durak Ranked accounts: on (" << cfg.supabase_url << ")" << std::endl;

    if(cfg.result_secret.empty()) {
        std::cout << "Durak Ranked results: off (set DURAK_RANKED_RESULT_SECRET to book ranked games)" << std::endl;
    } else if(!validSecret(cfg.result_secret)) {
        std::cerr << "Durak Ranked results: DURAK_RANKED_RESULT_SECRET must be 32 to 256 characters "
                  << "of A-Z a-z 0-9 _ -, results are OFF" << std::endl;
    } else {
        if(!cfg.result_dir.empty()) {
            loadSavedResults();
        }
        std::thread(resultWorker).detach();
        results_enabled = true;
        std::cout << "Durak Ranked results: on (ranked games count for the Online rating)" << std::endl;
    }
    return true;
}

bool enabled() { return is_enabled; }

bool resultsEnabled() { return results_enabled; }

bool recordOnlineGame(const OnlineGame& game) {
    if(!results_enabled) {
        return false;
    }
    {
        std::lock_guard<std::mutex> lock(results_mut);
        if(pending_results.size() >= MAX_PENDING_RESULTS) {
            return false;
        }
        ResultJob job;
        job.game = game;
        job.saved = saveResult(game);
        job.not_before = std::chrono::steady_clock::now();
        pending_results.push_back(std::move(job));
    }
    results_cv.notify_one();
    return true;
}

bool requestVerification(ClientID client, const std::string& access_token) {
    if(!is_enabled) return false;
    {
        std::lock_guard<std::mutex> lock(mut);
        if(pending.size() >= MAX_PENDING) return false;
        pending.emplace_back(client, access_token);
    }
    cv.notify_one();
    return true;
}

std::string apiOrigin() { return is_enabled ? cfg.supabase_url : ""; }

std::string clientConfigJson() {
    rapidjson::Document doc;
    doc.SetObject();
    auto& a = doc.GetAllocator();
    if(is_enabled) {
        rapidjson::Value accounts(rapidjson::kObjectType);
        accounts.AddMember("url", rapidjson::Value(cfg.supabase_url.c_str(), a), a);
        accounts.AddMember("key", rapidjson::Value(cfg.api_key.c_str(), a), a);
        accounts.AddMember("signup", rapidjson::Value(cfg.signup_url.c_str(), a), a);
        doc.AddMember("accounts", accounts, a);
    } else {
        doc.AddMember("accounts", rapidjson::Value(rapidjson::kNullType), a);
    }
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
    doc.Accept(writer);
    return buffer.GetString();
}

} // namespace Accounts
