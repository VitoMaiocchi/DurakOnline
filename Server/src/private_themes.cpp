#define NETWORKTYPE_SERVER
#include "../include/private_themes.hpp"

#include <Networking/network.hpp>
#include <Networking/secure_random.hpp>

#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <regex>
#include <set>

// only used on the game thread (msg_handler.cpp)
namespace {
    std::set<std::string> chosen;            // usernames in lower case
    std::string before;                      // accounts made before this second are chosen too, "" = none
    std::map<std::string, std::string> keys; // user id -> key

    std::string lower(std::string s) {
        std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return s;
    }

    // "2026-12-24T12:40:00.123Z" -> "2026-12-24T12:40:00": such times in UTC compare like text; "" if it is not one
    std::string utcSecond(const std::string& time) {
        static const std::regex utc("^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})([.][0-9]+)?(Z|[+]00:00)$");
        std::smatch match;
        return std::regex_match(time, match, utc) ? match[1].str() : "";
    }

    bool isChosen(const std::string& username, const std::string& created_at) {
        if(chosen.count(lower(username))) return true;
        const std::string created = utcSecond(created_at);
        return !created.empty() && created < before; // before is "" without a time: never true
    }
}

namespace PrivateThemes {

void configure(const std::vector<std::string>& themes, const std::vector<std::string>& usernames, const std::string& accounts_before) {
    chosen.clear();
    before.clear();
    if(themes.empty()) return; // every design is public: nobody needs a key
    for(const std::string& username : usernames) chosen.insert(lower(username));
    before = utcSecond(accounts_before);
    if(before.empty() && !accounts_before.empty()) {
        std::cerr << "DURAK_PRIVATE_THEME_BEFORE is not a time like 2026-12-24T12:40:00Z: only the listed players see the private designs" << std::endl;
    }
}

std::string keyFor(const std::string& user_id, const std::string& username, const std::string& created_at) {
    if(user_id.empty() || !isChosen(username, created_at)) return "";
    std::string& key = keys[user_id];
    if(key.empty()) {
        key = SecureRandom::hex(32);
        Network::allowPrivateThemes(key);
    }
    return key;
}

}
