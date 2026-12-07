#include "../include/bots.hpp"

#include <Networking/secure_random.hpp>
#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>

#include <algorithm>
#include <chrono>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <regex>
#include <sstream>

namespace fs = std::filesystem;

namespace {
    std::string bots_dir;
    std::string arena_dir;

    std::string utcNow() {
        const std::time_t now = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
        std::tm utc{};
        gmtime_r(&now, &utc);
        char buffer[32];
        std::strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &utc);
        return buffer;
    }

    bool validId(const std::string& id) {
        static const std::regex pattern("^[0-9a-f]{16}$");
        return std::regex_match(id, pattern);
    }

    std::string readFile(const fs::path& path, std::size_t max_bytes) {
        std::ifstream file(path, std::ios::binary);
        if(!file) return "";
        std::string body;
        char chunk[8192];
        while(file.read(chunk, sizeof(chunk)) || file.gcount() > 0) {
            body.append(chunk, static_cast<std::size_t>(file.gcount()));
            if(body.size() > max_bytes) return "";
        }
        return body;
    }

    // written to a temporary file first, so the arena never reads a half written file
    bool writeFile(const fs::path& path, const std::string& body) {
        const fs::path temp = path.string() + ".tmp";
        {
            std::ofstream out(temp, std::ios::binary | std::ios::trunc);
            out.write(body.data(), static_cast<std::streamsize>(body.size()));
            if(!out) return false;
        }
        std::error_code ec;
        fs::rename(temp, path, ec);
        if(ec) fs::remove(temp, ec);
        return !ec;
    }

    bool readMeta(const fs::path& dir, Bots::Bot& bot) {
        rapidjson::Document doc;
        const std::string text = readFile(dir / "meta.json", 4096);
        if(text.empty() || doc.Parse(text.c_str(), text.size()).HasParseError() || !doc.IsObject()) return false;
        for(const char* key : {"id", "name", "owner_id", "owner_name", "uploaded_at"}) {
            if(!doc.HasMember(key) || !doc[key].IsString()) return false;
        }
        bot = Bots::Bot{doc["id"].GetString(), doc["name"].GetString(), doc["owner_id"].GetString(),
                        doc["owner_name"].GetString(), doc["uploaded_at"].GetString()};
        return validId(bot.id) && dir.filename() == bot.id;
    }

    std::string metaJson(const Bots::Bot& bot) {
        rapidjson::StringBuffer buffer;
        rapidjson::Writer<rapidjson::StringBuffer> w(buffer);
        w.StartObject();
        w.Key("id"); w.String(bot.id.c_str());
        w.Key("name"); w.String(bot.name.c_str());
        w.Key("owner_id"); w.String(bot.owner_id.c_str());
        w.Key("owner_name"); w.String(bot.owner_name.c_str());
        w.Key("uploaded_at"); w.String(bot.uploaded_at.c_str());
        w.EndObject();
        return buffer.GetString();
    }

    std::vector<Bots::Bot> allBots() {
        std::vector<Bots::Bot> bots;
        std::error_code ec;
        for(auto it = fs::directory_iterator(bots_dir, ec); !ec && it != fs::directory_iterator(); it.increment(ec)) {
            if(!it->is_directory(ec) || it->is_symlink(ec)) continue;
            Bots::Bot bot;
            if(readMeta(it->path(), bot)) bots.push_back(bot);
        }
        std::sort(bots.begin(), bots.end(), [](const Bots::Bot& a, const Bots::Bot& b) { return a.uploaded_at < b.uploaded_at; });
        return bots;
    }

    // a JavaScript bot exports its decide function; everything else is C++
    bool isJavaScript(const std::string& code) {
        return code.find("export default") != std::string::npos;
    }

    // what a bot file must look like at least; the arena reports everything else (compile errors, ...)
    bool plausibleCode(const std::string& code, std::string& error) {
        if(code.find('\0') != std::string::npos) {
            error = "The bot contains invalid characters.";
            return false;
        }
        if(code.find("decide") == std::string::npos) {
            error = "The bot needs \"Move decide(const View& view) { ... }\" (C++) or \"export default function decide(view) { ... }\" (JavaScript).";
            return false;
        }
        if(!isJavaScript(code)) return true; // C++: compiled (and checked) by the arena
        static const std::regex imports("(^|[\\n;])\\s*import[\\s{*'\"]");
        if(std::regex_search(code, imports)) {
            error = "A bot is one file without imports.";
            return false;
        }
        return true;
    }
}

namespace Bots {

bool configure(const std::string& bots, const std::string& arena) {
    bots_dir.clear();
    arena_dir = arena;
    if(bots.empty()) {
        std::cout << "bot arena: off (set DURAK_BOTS_DIR to accept bots)" << std::endl;
        return false;
    }
    std::error_code ec;
    fs::create_directories(bots, ec);
    if(!fs::is_directory(bots, ec)) {
        std::cerr << "WARNING: bot folder '" << bots << "' can not be used, the bot arena is off" << std::endl;
        return false;
    }
    bots_dir = bots;
    std::cout << "bot arena: storing bots in " << bots << (arena.empty() ? "" : ", results from " + arena) << std::endl;
    return true;
}

bool enabled() { return !bots_dir.empty(); }

bool validName(const std::string& name) {
    if(name.empty() || name.size() > MAX_NAME_CHARS || name.front() == ' ' || name.back() == ' ') return false;
    return std::all_of(name.begin(), name.end(), [](char c) {
        return std::isalnum(static_cast<unsigned char>(c)) || c == ' ' || c == '_' || c == '-' || c == '.';
    });
}

std::vector<Bot> ofOwner(const std::string& owner_id) {
    std::vector<Bot> mine;
    if(!enabled()) return mine;
    for(const Bot& bot : allBots()) if(bot.owner_id == owner_id) mine.push_back(bot);
    return mine;
}

bool upload(const std::string& owner_id, const std::string& owner_name, const std::string& name,
            const std::string& code, std::string& error) {
    if(!enabled()) { error = "The bot arena is not available on this server."; return false; }
    if(!validName(name)) {
        error = "Bot names have 1 to 24 letters, digits, spaces, '_', '-' or '.'.";
        return false;
    }
    if(!plausibleCode(code, error)) return false;

    const std::vector<Bot> all = allBots();
    Bot bot;
    bool replacing = false;
    std::size_t owned = 0;
    for(const Bot& other : all) {
        if(other.owner_id != owner_id) continue;
        owned++;
        if(other.name == name) { bot = other; replacing = true; }
    }
    if(!replacing) {
        if(owned >= MAX_BOTS_PER_OWNER) {
            error = "You already have " + std::to_string(MAX_BOTS_PER_OWNER) + " bots. Delete one or upload with the name of an old one.";
            return false;
        }
        if(all.size() >= MAX_BOTS) { error = "The arena is full. Please try again later."; return false; }
        bot.id = SecureRandom::hex(8);
        bot.name = name;
        bot.owner_id = owner_id;
    }
    bot.owner_name = owner_name;
    bot.uploaded_at = utcNow();

    const fs::path dir = fs::path(bots_dir) / bot.id;
    std::error_code ec;
    fs::create_directories(dir, ec);
    // the code first: the arena only picks a bot up once its meta.json is there (or changed).
    // A bot is bot.cpp or bot.js: the file of the other language (an older upload) is removed.
    const bool javascript = isJavaScript(code);
    fs::remove(dir / (javascript ? "bot.cpp" : "bot.js"), ec);
    if(!writeFile(dir / (javascript ? "bot.js" : "bot.cpp"), code) || !writeFile(dir / "meta.json", metaJson(bot))) {
        error = "The bot could not be saved. Please try again.";
        return false;
    }
    std::cout << "bot arena: bot " << bot.id << (replacing ? " replaced" : " uploaded") << std::endl;
    return true;
}

bool remove(const std::string& owner_id, const std::string& name) {
    if(!enabled()) return false;
    for(const Bot& bot : allBots()) {
        if(bot.owner_id != owner_id || bot.name != name) continue;
        std::error_code ec;
        fs::remove_all(fs::path(bots_dir) / bot.id, ec);
        std::cout << "bot arena: bot " << bot.id << " deleted" << std::endl;
        return !ec;
    }
    return false;
}

std::string report(const std::string& bot_id) {
    if(arena_dir.empty() || !validId(bot_id)) return "";
    return readFile(fs::path(arena_dir) / "reports" / (bot_id + ".json"), 64 * 1024);
}

}
