#include "../include/bug_reports.hpp"

#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>
#include <curl/curl.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <ctime>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <regex>
#include <sstream>
#include <thread>
#include <vector>

namespace BugReports {
namespace {
    namespace fs = std::filesystem;
    using Clock = std::chrono::steady_clock;

    constexpr std::size_t MAX_SCREENSHOT_BYTES = 1024 * 1024;
    constexpr std::size_t MAX_MESSAGE_CHARS = 1000;  // what the player wrote
    constexpr std::size_t MAX_PENDING_ISSUES = 64;
    constexpr std::size_t MAX_RESPONSE_BYTES = 256 * 1024;
    constexpr long CONNECT_TIMEOUT_S = 5;
    constexpr long TOTAL_TIMEOUT_S = 20;
    // waiting time before each try to open an issue: right away, then 30 s, 2 min, 10 min and 1 h
    constexpr int ISSUE_RETRY_DELAYS_S[] = {0, 30, 120, 600, 3600};

    Config cfg;
    bool is_enabled = false;
    bool issues_enabled = false;

    std::mutex mut; // the folder and the queue: submit runs on the game thread, the issues in the worker
    std::condition_variable cv;
    struct IssueJob {
        std::string id;
        std::string title;
        std::string body;
        std::size_t tries = 0;
        Clock::time_point not_before;
    };
    std::deque<IssueJob> pending;
    std::deque<Clock::time_point> recent; // reports of the last hour (MAX_ISSUES_PER_HOUR)

    const char* const ENDINGS[] = {".json", ".jpg", ".server.json", ".summary.json", ".issue"};

    fs::path fileOf(const std::string& id, const char* ending) { return fs::path(cfg.dir) / (id + ending); }

    bool writeFile(const fs::path& path, const std::string& data) {
        const fs::path temp = path.string() + ".tmp";
        {
            std::ofstream file(temp, std::ios::binary | std::ios::trunc);
            if(!file.write(data.data(), static_cast<std::streamsize>(data.size()))) return false;
        }
        std::error_code ec;
        fs::rename(temp, path, ec);
        return !ec;
    }

    std::string toJson(const rapidjson::Value& value) {
        rapidjson::StringBuffer buffer;
        rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
        value.Accept(writer);
        return std::string(buffer.GetString(), buffer.GetSize());
    }

    bool decodeBase64(const std::string& text, std::string& out) {
        static const std::string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        out.clear();
        unsigned buffer = 0;
        int bits = 0;
        for(char ch : text) {
            if(ch == '=') break;
            const std::size_t value = alphabet.find(ch);
            if(value == std::string::npos) return false;
            buffer = (buffer << 6) | static_cast<unsigned>(value);
            bits += 6;
            if(bits >= 8) {
                bits -= 8;
                out.push_back(static_cast<char>((buffer >> bits) & 0xFF));
            }
        }
        return true;
    }

    // a string member of the client's report, following a path like "viewport.width"; "" if it is not there
    std::string field(const rapidjson::Value& root, const std::string& path) {
        const rapidjson::Value* value = &root;
        std::size_t start = 0;
        while(start <= path.size()) {
            const std::size_t dot = std::min(path.find('.', start), path.size());
            const std::string key = path.substr(start, dot - start);
            if(!value->IsObject() || !value->HasMember(key.c_str())) return "";
            value = &(*value)[key.c_str()];
            start = dot + 1;
        }
        if(value->IsString()) return std::string(value->GetString(), value->GetStringLength());
        if(value->IsBool()) return value->GetBool() ? "yes" : "no";
        if(value->IsNumber()) {
            std::string number = std::to_string(value->GetDouble());
            number.erase(number.find_last_not_of('0') + 1);
            if(!number.empty() && number.back() == '.') number.pop_back();
            return number;
        }
        return "";
    }

    // UTF-8 safe cut to at most `chars` characters, control characters become spaces
    std::string clean(const std::string& text, std::size_t chars, bool keep_newlines = false) {
        std::string out;
        std::size_t count = 0;
        for(std::size_t i = 0; i < text.size(); ++i) {
            const unsigned char ch = static_cast<unsigned char>(text[i]);
            if((ch & 0xC0) != 0x80) {
                if(count == chars) {
                    out += "…";
                    break;
                }
                ++count;
            }
            if(ch == '\n' && keep_newlines) out.push_back('\n');
            else if(ch < 0x20 || ch == 0x7F) out.push_back(' ');
            else out.push_back(static_cast<char>(ch));
        }
        return out;
    }

    // text from the app inside the issue: as code, so it can never ping anybody, link or show images
    std::string inlineCode(const std::string& text, std::size_t chars = 200) {
        std::string value = clean(text, chars);
        value.erase(std::remove(value.begin(), value.end(), '`'), value.end());
        if(value.empty()) return "–";
        return "`" + value + "`";
    }

    std::string codeBlock(const std::string& text) {
        std::string value = clean(text, MAX_MESSAGE_CHARS * 4, true);
        for(std::size_t at = value.find("~~~"); at != std::string::npos; at = value.find("~~~", at)) value.replace(at, 3, "~ ~");
        return "~~~text\n" + value + "\n~~~\n";
    }

    std::string utcNow() {
        const std::time_t now = std::time(nullptr);
        std::tm tm{};
        gmtime_r(&now, &tm);
        char text[32];
        std::strftime(text, sizeof(text), "%Y-%m-%d %H:%M:%S UTC", &tm);
        return text;
    }

    void prune() {
        std::vector<std::pair<fs::file_time_type, std::string>> reports;
        std::error_code ec;
        for(const auto& entry : fs::directory_iterator(cfg.dir, ec)) {
            const std::string name = entry.path().filename().string();
            static const std::regex report("^[0-9a-f]{32}\\.json$");
            if(std::regex_match(name, report)) reports.emplace_back(entry.last_write_time(ec), name.substr(0, 32));
        }
        if(reports.size() <= MAX_REPORTS) return;
        std::sort(reports.begin(), reports.end());
        for(std::size_t i = 0; i + MAX_REPORTS < reports.size(); ++i) {
            for(const char* ending : ENDINGS) fs::remove(fileOf(reports[i].second, ending), ec);
        }
    }

    struct Response {
        long status = 0;
        std::string body;
    };

    std::size_t collect(char* data, std::size_t size, std::size_t count, void* user) {
        auto* response = static_cast<Response*>(user);
        const std::size_t bytes = size * count;
        if(response->body.size() + bytes > MAX_RESPONSE_BYTES) return 0;
        response->body.append(data, bytes);
        return bytes;
    }

    bool postIssue(const IssueJob& job, std::string& issue_url) {
        rapidjson::Document doc;
        doc.SetObject();
        auto& a = doc.GetAllocator();
        doc.AddMember("title", rapidjson::Value(job.title.c_str(), a), a);
        doc.AddMember("body", rapidjson::Value(job.body.c_str(), a), a);
        rapidjson::Value labels(rapidjson::kArrayType);
        labels.PushBack("bug-report", a);
        doc.AddMember("labels", labels, a);
        const std::string body = toJson(doc);

        CURL* curl = curl_easy_init();
        if(!curl) return false;
        Response response;
        curl_slist* headers = nullptr;
        headers = curl_slist_append(headers, ("Authorization: Bearer " + cfg.github_token).c_str());
        headers = curl_slist_append(headers, "Accept: application/vnd.github+json");
        headers = curl_slist_append(headers, "X-GitHub-Api-Version: 2022-11-28");
        headers = curl_slist_append(headers, "Content-Type: application/json");
        const std::string url = cfg.github_api + "/repos/" + cfg.github_repo + "/issues";
        curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
        curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
        curl_easy_setopt(curl, CURLOPT_USERAGENT, "DurakOnline-bug-reports");
        curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body.c_str());
        curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(body.size()));
        curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, collect);
        curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);
        curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
        curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, CONNECT_TIMEOUT_S);
        curl_easy_setopt(curl, CURLOPT_TIMEOUT, TOTAL_TIMEOUT_S);
        curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 0L);
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
#if LIBCURL_VERSION_NUM >= 0x075500
        curl_easy_setopt(curl, CURLOPT_PROTOCOLS_STR, cfg.github_api.rfind("https://", 0) == 0 ? "https" : "https,http");
#else
        curl_easy_setopt(curl, CURLOPT_PROTOCOLS, cfg.github_api.rfind("https://", 0) == 0 ? CURLPROTO_HTTPS : (CURLPROTO_HTTPS | CURLPROTO_HTTP));
#endif
        const CURLcode result = curl_easy_perform(curl);
        if(result == CURLE_OK) curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &response.status);
        curl_slist_free_all(headers);
        curl_easy_cleanup(curl);

        if(response.status != 201) {
            std::cerr << "bug report " << job.id << ": GitHub answered " << response.status
                      << (result == CURLE_OK ? "" : std::string(" (") + curl_easy_strerror(result) + ")") << ": "
                      << clean(response.body, 300) << std::endl;
            return false;
        }
        rapidjson::Document answer;
        if(!answer.Parse(response.body.c_str(), response.body.size()).HasParseError() && answer.IsObject() &&
           answer.HasMember("html_url") && answer["html_url"].IsString()) {
            issue_url = answer["html_url"].GetString();
        }
        return true;
    }

    void issueWorker() {
        while(true) {
            IssueJob job;
            {
                // the job that is due first (one waiting for a retry must not hold back the new ones)
                std::unique_lock<std::mutex> lock(mut);
                cv.wait(lock, [] { return !pending.empty(); });
                auto next = std::min_element(pending.begin(), pending.end(),
                    [](const IssueJob& x, const IssueJob& y) { return x.not_before < y.not_before; });
                if(next->not_before > Clock::now()) {
                    cv.wait_until(lock, next->not_before);
                    continue;
                }
                job = std::move(*next);
                pending.erase(next);
            }
            std::string issue_url;
            if(postIssue(job, issue_url)) {
                std::cout << "bug report " << job.id << ": " << issue_url << std::endl;
                std::lock_guard<std::mutex> lock(mut);
                std::error_code ec;
                if(fs::exists(fileOf(job.id, ".json"), ec)) writeFile(fileOf(job.id, ".issue"), issue_url + "\n"); // not deleted meanwhile
                continue;
            }
            if(++job.tries >= std::size(ISSUE_RETRY_DELAYS_S)) {
                std::cerr << "bug report " << job.id << ": no issue opened, it stays in the folder" << std::endl;
                continue;
            }
            job.not_before = Clock::now() + std::chrono::seconds(ISSUE_RETRY_DELAYS_S[job.tries]);
            std::lock_guard<std::mutex> lock(mut);
            pending.push_back(std::move(job));
        }
    }

    std::string lower(std::string text) {
        for(char& ch : text) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        return text;
    }

    // a few lines about a report for the inbox (<id>.summary.json)
    std::string summaryJson(const std::string& id, const rapidjson::Value& report, const rapidjson::Value& server,
                            const std::string& reporter, bool screenshot) {
        rapidjson::Document doc;
        doc.SetObject();
        auto& a = doc.GetAllocator();
        auto add = [&](const char* key, const std::string& value) {
            doc.AddMember(rapidjson::Value(key, a), rapidjson::Value(value.c_str(), static_cast<rapidjson::SizeType>(value.size()), a), a);
        };
        add("id", id);
        add("time", utcNow());
        add("reporter", clean(reporter, 40));
        doc.AddMember("signed_in", field(server, "signed_in") == "yes", a);
        add("screen", clean(field(report, "screen"), 40));
        add("design", clean(field(report, "design"), 40));
        add("window", clean(field(report, "viewport.width") + " x " + field(report, "viewport.height") + " @" +
                            field(report, "viewport.dpr") + "x" + (field(report, "viewport.touch") == "yes" ? ", touch" : ""), 60));
        add("browser", clean(field(report, "userAgent"), 300));
        add("url", clean(field(report, "url"), 200));
        add("message", clean(field(report, "message"), MAX_MESSAGE_CHARS, true));
        std::string room;
        if(!field(server, "room.code").empty()) {
            room = field(server, "room.ranked") == "yes" ? "ranked" : "casual";
            room += field(server, "room.game_running") == "yes" ? ", game running" : ", no game running";
        }
        add("room", room);
        add("replay", clean(field(server, "room.replay_id"), 32));
        add("puzzle", clean(field(report, "state.puzzle.puzzle.id"), 60));
        const unsigned errors = report.HasMember("errors") && report["errors"].IsArray() ? report["errors"].Size() : 0;
        doc.AddMember("errors", errors, a);
        doc.AddMember("screenshot", screenshot, a);
        return toJson(doc);
    }

    std::string issueTitle(const rapidjson::Value& report) {
        const std::string message = clean(field(report, "message"), 70);
        const std::string screen = clean(field(report, "screen"), 20);
        std::string title = "Bug report";
        if(!screen.empty()) title += " (" + screen + ")";
        if(!message.empty()) title += ": " + message;
        return title;
    }

    std::string issueBody(const std::string& id, const rapidjson::Value& report, const rapidjson::Value& server,
                          const std::string& reporter, bool screenshot) {
        const std::string base = cfg.public_url + "/bug-reports/" + id;
        std::string body;
        const std::string message = field(report, "message");
        body += "**What the player wrote**\n\n";
        body += message.empty() ? std::string("_nothing_\n") : codeBlock(message);
        body += "\n";
        if(screenshot) body += "![screenshot](" + base + ".jpg)\n\n";

        const std::string touch = field(report, "viewport.touch") == "yes" ? ", touch" : "";
        body += "| | |\n|---|---|\n";
        body += "| Time | " + utcNow() + " |\n";
        body += "| Player | " + inlineCode(reporter, 40) + (field(server, "signed_in") == "yes" ? " (signed in)" : " (guest)") + " |\n";
        body += "| Screen | " + inlineCode(field(report, "screen"), 40) + " |\n";
        body += "| Design | " + inlineCode(field(report, "design"), 40) + " |\n";
        body += "| Window | " + inlineCode(field(report, "viewport.width") + " × " + field(report, "viewport.height") +
                " @" + field(report, "viewport.dpr") + "x" + touch, 60) + " |\n";
        body += "| Browser | " + inlineCode(field(report, "userAgent"), 300) + " |\n";
        body += "| Address | " + inlineCode(field(report, "url"), 200) + " |\n";
        const std::string room = field(server, "room.code");
        if(!room.empty()) {
            std::string what = field(server, "room.ranked") == "yes" ? "ranked" : "casual";
            what += field(server, "room.game_running") == "yes" ? ", game running" : ", no game running";
            body += "| Room | " + what + " (its code is in the server's view, see below) |\n";
            const std::string replay = field(server, "room.replay_id");
            if(!replay.empty()) {
                body += "| Replay | " + cfg.public_url + "/?replay=" + clean(replay, 32) + " (once the game is over) |\n";
            }
        }
        const std::string puzzle = field(report, "state.puzzle.puzzle.id");
        if(!puzzle.empty()) body += "| Puzzle | " + inlineCode(puzzle, 60) + " |\n";

        if(report.HasMember("errors") && report["errors"].IsArray() && !report["errors"].Empty()) {
            const auto& errors = report["errors"].GetArray();
            std::string text;
            const rapidjson::SizeType from = errors.Size() > 5 ? errors.Size() - 5 : 0;
            for(rapidjson::SizeType i = from; i < errors.Size(); ++i) text += clean(field(errors[i], "text"), 400) + "\n";
            body += "\n**Last errors of the page** (" + std::to_string(errors.Size()) + " in all)\n\n" + codeBlock(text);
        }

        body += "\n### To recreate it\n\n";
        body += "- The whole report (the app's state, its last messages with the server, the last taps, the errors "
                "and the page's HTML, gzipped as base64 in `html_gzip_base64`): " + base + ".json\n";
        body += "- The server's view (every hand of the room, so not public), on the server: "
                "`docker compose -f docker-compose.tunnel.yml exec durak cat " + (fs::path(cfg.dir) / (id + ".server.json")).string() + "`\n";
        body += "- `tools/test/README.md` shows how to run the web client against a mock server in any position.\n";
        return body;
    }
}

bool start(const Config& config) {
    if(config.dir.empty()) {
        std::cout << "bug reports: off (set DURAK_BUG_REPORT_DIR to enable)" << std::endl;
        return false;
    }
    std::error_code ec;
    fs::create_directories(config.dir, ec);
    if(!fs::is_directory(config.dir, ec)) {
        std::cerr << "bug reports: can not use " << config.dir << ", bug reports are OFF" << std::endl;
        return false;
    }
    cfg = config;
    for(std::string& admin : cfg.admins) admin = lower(admin);
    while(!cfg.public_url.empty() && cfg.public_url.back() == '/') cfg.public_url.pop_back();
    is_enabled = true;

    static const std::regex repo("^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$");
    static const std::regex token("^[A-Za-z0-9_]{20,255}$");
    static const std::regex url("^https?://[A-Za-z0-9.:-]+$");
    while(!cfg.github_api.empty() && cfg.github_api.back() == '/') cfg.github_api.pop_back();
    if(!std::regex_match(cfg.github_api, url)) {
        std::cerr << "bug reports: invalid DURAK_GITHUB_API, no GitHub issues" << std::endl;
        return true;
    }
    if(cfg.github_token.empty() || cfg.github_repo.empty()) {
        std::cout << "bug reports: on, kept in " << cfg.dir << " (no GitHub issues: set DURAK_GITHUB_TOKEN and DURAK_GITHUB_REPO)" << std::endl;
        return true;
    }
    if(!std::regex_match(cfg.github_repo, repo) || !std::regex_match(cfg.github_token, token) || !std::regex_match(cfg.public_url, url)) {
        std::cerr << "bug reports: invalid DURAK_GITHUB_REPO, DURAK_GITHUB_TOKEN or DURAK_PUBLIC_URL, no GitHub issues" << std::endl;
        return true;
    }
    if(curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) {
        std::cerr << "bug reports: libcurl init failed, no GitHub issues" << std::endl;
        return true;
    }
    std::thread(issueWorker).detach();
    issues_enabled = true;
    std::cout << "bug reports: on, kept in " << cfg.dir << ", issues in " << cfg.github_repo << std::endl;
    return true;
}

bool enabled() { return is_enabled; }

bool submit(const std::string& id, const std::string& client_json, const std::string& server_json,
            const std::string& reporter, std::string& error) {
    static const std::regex valid_id("^[0-9a-f]{32}$");
    if(!is_enabled) {
        error = "Bug reports are off on this server.";
        return false;
    }
    if(!std::regex_match(id, valid_id)) {
        error = "That bug report could not be read.";
        return false;
    }
    rapidjson::Document report;
    rapidjson::Document server;
    if(report.Parse(client_json.c_str(), client_json.size()).HasParseError() || !report.IsObject() ||
       server.Parse(server_json.c_str(), server_json.size()).HasParseError() || !server.IsObject()) {
        error = "That bug report could not be read.";
        return false;
    }

    // the screenshot: a JPEG data URL, stored as its own file
    std::string screenshot;
    if(report.HasMember("screenshot")) {
        static const std::string prefix = "data:image/jpeg;base64,";
        const rapidjson::Value& value = report["screenshot"];
        if(value.IsString()) {
            const std::string text(value.GetString(), value.GetStringLength());
            if(text.compare(0, prefix.size(), prefix) == 0 && decodeBase64(text.substr(prefix.size()), screenshot) &&
               screenshot.size() <= MAX_SCREENSHOT_BYTES && screenshot.size() > 3 && screenshot.compare(0, 3, "\xFF\xD8\xFF") == 0) {
                // a JPEG
            } else {
                screenshot.clear();
            }
        }
        report.RemoveMember("screenshot");
    }
    if(report.HasMember("message") && report["message"].IsString()) {
        const std::string message = clean(std::string(report["message"].GetString(), report["message"].GetStringLength()),
                                          MAX_MESSAGE_CHARS, true);
        report["message"].SetString(message.c_str(), static_cast<rapidjson::SizeType>(message.size()), report.GetAllocator());
    }

    std::lock_guard<std::mutex> lock(mut);
    const auto now = Clock::now();
    while(!recent.empty() && now - recent.front() > std::chrono::hours(1)) recent.pop_front();
    if(recent.size() >= static_cast<std::size_t>(MAX_ISSUES_PER_HOUR)) {
        error = "Many bugs were reported in the last hour. Please try again later.";
        return false;
    }
    std::error_code ec;
    if(fs::exists(fileOf(id, ".json"), ec)) {
        error = "This bug was reported already.";
        return false;
    }
    if((!screenshot.empty() && !writeFile(fileOf(id, ".jpg"), screenshot)) ||
       !writeFile(fileOf(id, ".server.json"), server_json) ||
       !writeFile(fileOf(id, ".summary.json"), summaryJson(id, report, server, reporter, !screenshot.empty())) ||
       !writeFile(fileOf(id, ".json"), toJson(report))) {
        std::cerr << "bug report " << id << ": could not write the files" << std::endl;
        error = "The bug report could not be saved. Please try again later.";
        return false;
    }
    recent.push_back(now);
    std::cout << "bug report " << id << " saved" << std::endl;
    prune();

    if(issues_enabled && pending.size() < MAX_PENDING_ISSUES) {
        IssueJob job;
        job.id = id;
        job.title = issueTitle(report);
        job.body = issueBody(id, report, server, reporter, !screenshot.empty());
        job.not_before = now;
        pending.push_back(std::move(job));
        cv.notify_one();
    }
    return true;
}

bool isAdmin(const std::string& username) {
    if(!is_enabled || username.empty()) return false;
    const std::string name = lower(username);
    return std::find(cfg.admins.begin(), cfg.admins.end(), name) != cfg.admins.end();
}

std::string listJson() {
    std::lock_guard<std::mutex> lock(mut);
    std::vector<std::pair<fs::file_time_type, std::string>> reports;
    std::error_code ec;
    static const std::regex summary("^[0-9a-f]{32}\\.summary\\.json$");
    for(const auto& entry : fs::directory_iterator(cfg.dir, ec)) {
        const std::string name = entry.path().filename().string();
        if(std::regex_match(name, summary)) reports.emplace_back(entry.last_write_time(ec), name.substr(0, 32));
    }
    std::sort(reports.rbegin(), reports.rend()); // newest first
    if(reports.size() > MAX_LISTED) reports.resize(MAX_LISTED);

    auto read = [](const fs::path& path) {
        std::ifstream file(path, std::ios::binary);
        std::ostringstream text;
        text << file.rdbuf();
        return text.str();
    };
    rapidjson::Document list;
    list.SetArray();
    auto& a = list.GetAllocator();
    for(const auto& [time, id] : reports) {
        const std::string text = read(fileOf(id, ".summary.json"));
        rapidjson::Document item(&a);
        if(item.Parse(text.c_str(), text.size()).HasParseError() || !item.IsObject()) continue;
        std::string issue = read(fileOf(id, ".issue"));
        while(!issue.empty() && std::isspace(static_cast<unsigned char>(issue.back()))) issue.pop_back();
        if(item.HasMember("issue")) item.RemoveMember("issue");
        item.AddMember("issue", rapidjson::Value(issue.c_str(), a), a);
        rapidjson::Value copy(item, a);
        list.PushBack(copy, a);
    }
    return toJson(list);
}

bool remove(const std::string& id) {
    static const std::regex valid_id("^[0-9a-f]{32}$");
    if(!is_enabled || !std::regex_match(id, valid_id)) return false;
    std::lock_guard<std::mutex> lock(mut);
    std::error_code ec;
    if(!fs::exists(fileOf(id, ".json"), ec)) return false;
    for(const char* ending : ENDINGS) fs::remove(fileOf(id, ending), ec);
    std::cout << "bug report " << id << " deleted" << std::endl;
    return true;
}

} // namespace BugReports
