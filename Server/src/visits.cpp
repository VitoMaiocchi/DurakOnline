#include "../include/visits.hpp"

#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>

#include <algorithm>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>

namespace fs = std::filesystem;

// only used on the game thread (msg_handler.cpp)
namespace {
    struct Count {
        unsigned visitors = 0;
        unsigned first_games = 0;
    };

    std::string file_; // empty = nothing is counted
    std::map<std::string, std::map<std::string, Count>> days_; // day -> link -> count

    std::string today() {
        std::time_t now = std::time(nullptr);
        std::tm utc{};
        gmtime_r(&now, &utc);
        char buffer[16];
        std::strftime(buffer, sizeof(buffer), "%Y-%m-%d", &utc);
        return buffer;
    }

    // written to a temporary file first, so a half written file is never read
    void save() {
        const std::string temp = file_ + ".part";
        {
            std::ofstream out(temp, std::ios::binary | std::ios::trunc);
            out << Visits::json();
            if(!out) {
                std::cerr << "visits: could not save " << file_ << std::endl;
                return;
            }
        }
        std::error_code ec;
        fs::rename(temp, file_, ec);
        if(ec) std::cerr << "visits: could not save " << file_ << std::endl;
    }

    bool load() {
        std::error_code ec;
        if(!fs::exists(file_, ec)) return true;
        std::ifstream in(file_, std::ios::binary);
        std::stringstream text;
        text << in.rdbuf();
        rapidjson::Document doc;
        if(doc.Parse(text.str().c_str()).HasParseError() || !doc.IsObject()) return false;
        for(const auto& day : doc.GetObject()) {
            if(!day.value.IsObject()) return false;
            for(const auto& link : day.value.GetObject()) {
                if(!link.value.IsObject() || !link.value.HasMember("visitors") || !link.value["visitors"].IsUint() ||
                   !link.value.HasMember("first_games") || !link.value["first_games"].IsUint()) return false;
                days_[day.name.GetString()][link.name.GetString()] =
                    Count{link.value["visitors"].GetUint(), link.value["first_games"].GetUint()};
            }
        }
        return true;
    }

    // the counter of this link and day, or nullptr if nothing is counted
    Count* counter(const std::string& source, const std::string& day) {
        if(file_.empty() || !Visits::validSource(source)) return nullptr;
        auto& links = days_[day.empty() ? today() : day];
        while(days_.size() > Visits::MAX_DAYS) days_.erase(days_.begin());
        if(!links.count(source) && links.size() >= Visits::MAX_SOURCES) return &links["other"];
        return &links[source];
    }
}

namespace Visits {

bool start(const std::string& dir) {
    file_.clear();
    days_.clear();
    if(dir.empty()) return false;
    std::error_code ec;
    if(!fs::is_directory(dir, ec)) {
        std::cerr << "WARNING: DURAK_STATS_DIR '" << dir << "' is not a folder, visits are not counted" << std::endl;
        return false;
    }
    file_ = (fs::path(dir) / "visits.json").string();
    if(!load()) { // never overwrite numbers we can not read
        std::cerr << "WARNING: " << file_ << " can not be read, visits are not counted" << std::endl;
        file_.clear();
        days_.clear();
        return false;
    }
    return true;
}

bool validSource(const std::string& source) {
    return !source.empty() && source.size() <= 32 && std::all_of(source.begin(), source.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_';
    });
}

void countVisitor(const std::string& source, const std::string& day) {
    Count* count = counter(source, day);
    if(!count) return;
    count->visitors++;
    save();
}

void countFirstGame(const std::string& source, const std::string& day) {
    Count* count = counter(source, day);
    if(!count) return;
    count->first_games++;
    save();
}

std::string json() {
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> w(buffer);
    w.StartObject();
    for(const auto& [day, links] : days_) {
        w.Key(day.c_str());
        w.StartObject();
        for(const auto& [source, count] : links) {
            w.Key(source.c_str());
            w.StartObject();
            w.Key("visitors"); w.Uint(count.visitors);
            w.Key("first_games"); w.Uint(count.first_games);
            w.EndObject();
        }
        w.EndObject();
    }
    w.EndObject();
    return std::string(buffer.GetString(), buffer.GetSize());
}

}
