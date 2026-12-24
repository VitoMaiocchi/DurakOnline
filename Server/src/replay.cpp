#include "../include/replay.hpp"

#include <Networking/secure_random.hpp>

#include <algorithm>
#include <chrono>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <regex>

namespace fs = std::filesystem;

namespace {
    std::string replay_dir;
    unsigned finished_since_cleanup = 0;
    constexpr unsigned CLEANUP_EVERY = 100; // games

    std::string utcNow() {
        const std::time_t now = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
        std::tm utc{};
        gmtime_r(&now, &utc);
        char buffer[32];
        std::strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &utc);
        return buffer;
    }

    std::set<std::string> kept; // replays that hold a record: never removed

    // removes recordings older than KEEP_DAYS, then the oldest ones above MAX_FILES
    void cleanup() {
        std::error_code ec;
        std::vector<std::pair<fs::file_time_type, fs::path>> files;
        for(auto it = fs::directory_iterator(replay_dir, ec); !ec && it != fs::directory_iterator(); it.increment(ec)) {
            if(!it->is_regular_file(ec)) continue;
            const std::string name = it->path().filename().string();
            const bool replay = name.size() == 37 && name.compare(32, 5, ".json") == 0;
            const bool leftover = name.size() > 4 && name.compare(name.size() - 4, 4, ".tmp") == 0;
            if(!replay && !leftover) continue; // never touch files that are not ours
            if(replay && kept.count(name.substr(0, 32))) continue; // holds a record
            const auto time = fs::last_write_time(it->path(), ec);
            if(ec) continue;
            files.emplace_back(time, it->path());
        }
        std::sort(files.begin(), files.end()); // oldest first
        const auto too_old = fs::file_time_type::clock::now() - std::chrono::hours(24 * Replays::KEEP_DAYS);
        std::size_t removed = 0;
        for(std::size_t i = 0; i < files.size(); i++) {
            const bool over_limit = files.size() - i > Replays::MAX_FILES;
            if(files[i].first >= too_old && !over_limit) break;
            if(fs::remove(files[i].second, ec)) removed++;
        }
        if(removed) std::cout << "replays: removed " << removed << " old recordings" << std::endl;
    }

    template<typename Writer> void writeCards(Writer& w, const std::vector<unsigned>& cards) {
        w.StartArray();
        for(unsigned c : cards) w.Uint(c);
        w.EndArray();
    }
}

namespace Replays {

bool configure(const std::string& dir) {
    replay_dir.clear();
    if(dir.empty()) {
        std::cout << "replays: off (set DURAK_REPLAY_DIR to record games)" << std::endl;
        return false;
    }
    std::error_code ec;
    fs::create_directories(dir, ec);
    if(!fs::is_directory(dir, ec)) {
        std::cerr << "WARNING: replay folder '" << dir << "' can not be used, games are not recorded" << std::endl;
        return false;
    }
    replay_dir = dir;
    cleanup();
    std::cout << "replays: recording games to " << dir << std::endl;
    return true;
}

bool enabled() { return !replay_dir.empty(); }

void keep(const std::set<std::string>& ids) { kept = ids; }

Recording Recorder::recording() const {
    Recording r;
    r.trump_suit = trump_suit_;
    r.names = names_;
    r.steps.reserve(steps_.size());
    for(const Step& step : steps_) r.steps.push_back(Frame{step.by, step.move.type, step.state.hands, step.state.deck});
    return r;
}

bool validId(const std::string& id) {
    static const std::regex pattern("^[0-9a-f]{32}$");
    return std::regex_match(id, pattern);
}

bool Recorder::Snapshot::operator==(const Snapshot& other) const {
    return hands == other.hands && middle == other.middle && deck == other.deck && roles == other.roles &&
           picked_up == other.picked_up && done == other.done;
}

Recorder::Snapshot Recorder::snapshot(Game& game) {
    Snapshot s;
    CardManager* cards = game.getCardManager();
    for(ClientID id : cards->getPlayers()) {
        auto& hand = s.hands[id];
        for(const Card& card : cards->getPlayerHand(id)) hand.push_back(card.toInt());
    }
    s.middle.fill(-1);
    const auto middle = cards->getMiddle();
    for(std::size_t i = 0; i < middle.size() && i < 6; i++) {
        if(middle[i].first) s.middle[i] = static_cast<int>(middle[i].first->toInt());
        if(middle[i].second) s.middle[i + 6] = static_cast<int>(middle[i].second->toInt());
    }
    s.deck = cards->getNumberOfCardsOnDeck();

    Battle* battle = game.getCurrentBattle();
    const auto roles = battle ? battle->getPlayerRolesMap() : game.getPlayerRoles();
    for(const auto& [id, role] : roles) {
        s.roles[id] = static_cast<int>(role);
        if(battle && (role == ATTACKER || role == CO_ATTACKER) && battle->donePressed(role)) s.done.push_back(id);
    }
    s.picked_up = battle && battle->pickedUp();
    return s;
}

void Recorder::start(Game& game, const std::map<ClientID, std::string>& names, bool ranked, const std::string& wanted_id) {
    steps_.clear();
    id_.clear();
    active_ = enabled();
    if(!active_) return;
    // the id is the file name: only 32 lowercase hex characters are taken
    id_ = validId(wanted_id) ? wanted_id : SecureRandom::hex(16);
    ranked_ = ranked;
    names_ = names;
    started_at_ = utcNow();
    CardManager* cards = game.getCardManager();
    deck_size_ = cards->getDeckSize();
    trump_card_ = cards->getLastCard().toInt();
    trump_suit_ = static_cast<unsigned>(cards->getTrump());
    Move deal;
    deal.type = "deal";
    steps_.push_back(Step{0, deal, snapshot(game)});
}

void Recorder::record(Game& game, ClientID by, const Move& move, bool force) {
    if(!active_) return;
    constexpr std::size_t MAX_STEPS = 5000; // a game has a few hundred at most
    if(steps_.size() >= MAX_STEPS) return;
    Snapshot now = snapshot(game);
    if(!force && !steps_.empty() && now == steps_.back().state) return; // nothing happened (illegal move)
    steps_.push_back(Step{by, move, std::move(now)});
}

void Recorder::discard() {
    active_ = false;
    id_.clear();
    steps_.clear();
}

template<typename Writer> void Recorder::writeHead(Writer& w, bool finished) const {
    w.Key("version"); w.Uint(4); // 2: the attack limit after a pass on with 3 players is right; 3: a round that can not get more cards ends without Done, Done only counts when the button is shown; 4: when somebody leaves, an attacker without cards stays in while there are cards to draw (battle.cpp)
    w.Key("id"); w.String(id_.c_str());
    w.Key("started_at"); w.String(started_at_.c_str());
    if(finished) { w.Key("ended_at"); w.String(utcNow().c_str()); }
    w.Key("ranked"); w.Bool(ranked_);
    w.Key("deck"); w.Uint(deck_size_); // 52 or 36 cards; older recordings do not have it (52)
    w.Key("players");
    w.StartArray();
    for(const auto& [pid, name] : names_) {
        w.StartObject();
        w.Key("id"); w.Uint(pid);
        w.Key("name"); w.String(name.c_str());
        w.EndObject();
    }
    w.EndArray();
    w.Key("trump_card"); w.Uint(trump_card_);
    w.Key("trump_suit"); w.Uint(trump_suit_);
}

template<typename Writer> void Recorder::writeSteps(Writer& w, std::size_t from) const {
    w.Key("steps");
    w.StartArray();
    for(std::size_t i = from; i < steps_.size(); i++) {
        const Step& step = steps_[i];
        w.StartObject();
        w.Key("by"); w.Uint(step.by);
        w.Key("move");
        w.StartObject();
        w.Key("type"); w.String(step.move.type.c_str());
        if(!step.move.cards.empty()) { w.Key("cards"); writeCards(w, step.move.cards); }
        if(step.move.slot >= 0) { w.Key("slot"); w.Int(step.move.slot); }
        w.EndObject();
        w.Key("hands");
        w.StartObject();
        for(const auto& [pid, hand] : step.state.hands) {
            const std::string key = std::to_string(pid);
            w.Key(key.c_str());
            writeCards(w, hand);
        }
        w.EndObject();
        w.Key("middle");
        w.StartArray();
        for(int c : step.state.middle) w.Int(c);
        w.EndArray();
        w.Key("deck"); w.Uint(step.state.deck);
        w.Key("roles");
        w.StartObject();
        for(const auto& [pid, role] : step.state.roles) {
            const std::string key = std::to_string(pid);
            w.Key(key.c_str());
            w.Int(role);
        }
        w.EndObject();
        w.Key("picked_up"); w.Bool(step.state.picked_up);
        w.Key("done");
        w.StartArray();
        for(ClientID d : step.state.done) w.Uint(d);
        w.EndArray();
        w.EndObject();
    }
    w.EndArray();
}

std::string Recorder::live(std::size_t from) const {
    if(!active_) return "";
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> w(buffer);
    w.StartObject();
    writeHead(w, false);
    w.Key("from"); w.Uint64(from);
    writeSteps(w, from);
    w.EndObject();
    return std::string(buffer.GetString(), buffer.GetSize());
}

std::string Recorder::finish(ClientID durak) {
    if(!active_ || !enabled()) {
        discard();
        return "";
    }
    const std::string id = id_;
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> w(buffer);
    w.StartObject();
    writeHead(w, true);
    w.Key("durak"); w.Uint(durak);
    writeSteps(w, 0);
    w.EndObject();
    discard();

    // written to a temporary file first, so a half written file is never served
    const fs::path target = fs::path(replay_dir) / (id + ".json");
    const fs::path temp = fs::path(replay_dir) / (id + ".json.tmp");
    {
        std::ofstream out(temp, std::ios::binary | std::ios::trunc);
        out.write(buffer.GetString(), static_cast<std::streamsize>(buffer.GetSize()));
        if(!out) {
            std::cerr << "replays: could not write a recording" << std::endl;
            std::error_code ec;
            fs::remove(temp, ec);
            return "";
        }
    }
    std::error_code ec;
    fs::rename(temp, target, ec);
    if(ec) {
        std::cerr << "replays: could not save a recording" << std::endl;
        fs::remove(temp, ec);
        return "";
    }
    if(++finished_since_cleanup >= CLEANUP_EVERY) {
        finished_since_cleanup = 0;
        cleanup();
    }
    return id;
}

}
