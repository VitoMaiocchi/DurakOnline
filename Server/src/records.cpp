#include "../include/records.hpp"

#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>

#include <algorithm>
#include <cstdlib>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>

namespace fs = std::filesystem;

namespace {
    constexpr unsigned SUIT_SIZE = 13; // cards are suit * 13 + rank (Card::toInt)
    constexpr const char* PUBLIC_FILE = "records.json";
    constexpr const char* STATE_FILE = "records-state.json";

    std::string dir_;
    std::map<std::string, Records::Record> records_;
    std::map<std::string, Records::PlayerState> players_;

    int trumps(const std::vector<unsigned>& hand, unsigned trump_suit) {
        return static_cast<int>(std::count_if(hand.begin(), hand.end(), [&](unsigned c) { return c / SUIT_SIZE == trump_suit; }));
    }

    std::string today() {
        std::time_t now = std::time(nullptr);
        std::tm utc{};
        gmtime_r(&now, &utc);
        char buffer[16];
        std::strftime(buffer, sizeof(buffer), "%Y-%m-%d", &utc);
        return buffer;
    }

    // offers a value for a record: a better value replaces the holders, an equal one joins them
    void offer(const std::string& id, int value, const Records::Holder& holder) {
        if(value <= 0) return; // nothing to show off with
        Records::Record& record = records_[id];
        if(value > record.value) {
            record.value = value;
            record.holders = {holder};
            return;
        }
        if(value < record.value || record.holders.size() >= Records::MAX_HOLDERS) return;
        for(const Records::Holder& h : record.holders) if(h.account == holder.account) return; // holds it already
        record.holders.push_back(holder);
    }

    template<typename Writer> void writeRecords(Writer& w, bool with_accounts) {
        w.Key("records");
        w.StartArray();
        for(const std::string& id : Records::IDS) {
            auto it = records_.find(id);
            if(it == records_.end() || it->second.holders.empty()) continue;
            w.StartObject();
            w.Key("id"); w.String(id.c_str());
            w.Key("value"); w.Int(it->second.value);
            w.Key("holders");
            w.StartArray();
            for(const Records::Holder& h : it->second.holders) {
                w.StartObject();
                if(with_accounts) { w.Key("account"); w.String(h.account.c_str()); }
                w.Key("name"); w.String(h.name.c_str());
                w.Key("replay"); w.String(h.replay.c_str());
                w.Key("step"); w.Int(h.step);
                w.Key("date"); w.String(h.date.c_str());
                w.EndObject();
            }
            w.EndArray();
            w.EndObject();
        }
        w.EndArray();
    }

    std::string stateJson() {
        rapidjson::StringBuffer buffer;
        rapidjson::Writer<rapidjson::StringBuffer> w(buffer);
        w.StartObject();
        w.Key("version"); w.Int(1);
        writeRecords(w, true);
        w.Key("players");
        w.StartObject();
        for(const auto& [account, p] : players_) {
            w.Key(account.c_str());
            w.StartObject();
            w.Key("win_streak"); w.Int(p.win_streak);
            w.Key("loss_streak"); w.Int(p.loss_streak);
            w.Key("zero_trump_wins"); w.Int(p.zero_trump_wins);
            w.Key("one_trump_wins"); w.Int(p.one_trump_wins);
            w.EndObject();
        }
        w.EndObject();
        w.EndObject();
        return std::string(buffer.GetString(), buffer.GetSize());
    }

    // written to a temporary file first, so a half written file is never read
    bool writeFile(const std::string& name, const std::string& content) {
        const fs::path target = fs::path(dir_) / name;
        const fs::path temp = fs::path(dir_) / (name + ".part");
        {
            std::ofstream out(temp, std::ios::binary | std::ios::trunc);
            out << content;
            if(!out) return false;
        }
        std::error_code ec;
        fs::rename(temp, target, ec);
        if(ec) fs::remove(temp, ec);
        return !ec;
    }

    void save() {
        if(!writeFile(STATE_FILE, stateJson()) || !writeFile(PUBLIC_FILE, Records::publicJson())) {
            std::cerr << "records: could not save the records" << std::endl;
        }
        std::set<std::string> replays;
        for(const auto& [id, record] : records_) for(const Records::Holder& h : record.holders) replays.insert(h.replay);
        Replays::keep(replays);
    }

    int intOf(const rapidjson::Value& object, const char* key) {
        auto it = object.FindMember(key);
        return it != object.MemberEnd() && it->value.IsInt() ? it->value.GetInt() : 0;
    }
    std::string stringOf(const rapidjson::Value& object, const char* key) {
        auto it = object.FindMember(key);
        return it != object.MemberEnd() && it->value.IsString() ? it->value.GetString() : "";
    }

    // reads the private file; false if it exists but can not be read
    bool load() {
        const fs::path path = fs::path(dir_) / STATE_FILE;
        std::error_code ec;
        if(!fs::exists(path, ec)) return true;
        std::ifstream in(path, std::ios::binary);
        std::stringstream text;
        text << in.rdbuf();
        rapidjson::Document doc;
        doc.Parse(text.str().c_str());
        if(doc.HasParseError() || !doc.IsObject()) return false;
        auto records = doc.FindMember("records");
        if(records != doc.MemberEnd() && records->value.IsArray()) {
            for(const auto& r : records->value.GetArray()) {
                if(!r.IsObject()) continue;
                const std::string id = stringOf(r, "id");
                if(std::find(Records::IDS.begin(), Records::IDS.end(), id) == Records::IDS.end()) continue;
                Records::Record record;
                record.value = intOf(r, "value");
                auto holders = r.FindMember("holders");
                if(holders != r.MemberEnd() && holders->value.IsArray()) {
                    for(const auto& h : holders->value.GetArray()) {
                        if(!h.IsObject() || !Replays::validId(stringOf(h, "replay"))) continue;
                        record.holders.push_back({stringOf(h, "account"), stringOf(h, "name"), stringOf(h, "replay"),
                                                  intOf(h, "step"), stringOf(h, "date")});
                    }
                }
                if(record.value > 0 && !record.holders.empty()) records_[id] = record;
            }
        }
        auto players = doc.FindMember("players");
        if(players != doc.MemberEnd() && players->value.IsObject()) {
            for(const auto& p : players->value.GetObject()) {
                if(!p.value.IsObject()) continue;
                players_[p.name.GetString()] = {intOf(p.value, "win_streak"), intOf(p.value, "loss_streak"),
                                                intOf(p.value, "zero_trump_wins"), intOf(p.value, "one_trump_wins")};
            }
        }
        return true;
    }
}

namespace Records {

GameSummary summarize(const Replays::Recording& recording) {
    GameSummary summary;
    if(recording.steps.empty()) return summary;
    summary.last_step = static_cast<int>(recording.steps.size()) - 1;
    std::map<ClientID, std::set<unsigned>> seen; // the trumps each player held at some point
    for(std::size_t i = 0; i < recording.steps.size(); i++) {
        const Replays::Frame& frame = recording.steps[i];
        const int step = static_cast<int>(i);
        for(const auto& [id, hand] : frame.hands) {
            PlayerGame& p = summary.players[id];
            const int now = trumps(hand, recording.trump_suit);
            if(now > p.trumps_at_once) { p.trumps_at_once = now; p.at_once_step = step; }
            std::set<unsigned>& held = seen[id];
            const std::size_t before = held.size();
            for(unsigned c : hand) if(c / SUIT_SIZE == recording.trump_suit) held.insert(c);
            if(held.size() > before) { p.distinct_trumps = static_cast<int>(held.size()); p.distinct_step = step; }
            p.end_trumps = now;
            const int cards = static_cast<int>(hand.size());
            if(cards > p.most_cards) { p.most_cards = cards; p.most_cards_step = step; }
        }
        if(frame.move == "pick_up") summary.players[frame.by].pick_ups++;
        if(frame.move == "pass_on") summary.players[frame.by].reflects++;
        if(summary.endgame_players.empty() && frame.deck == 0) {
            std::set<ClientID> holding;
            for(const auto& [id, hand] : frame.hands) if(!hand.empty()) holding.insert(id);
            if(holding.size() == 2) {
                summary.endgame_players = holding;
                summary.endgame_step = step;
            }
        }
        // the endgame: how many cards each of the two is behind the other (a comeback, if they don't lose)
        if(!summary.endgame_players.empty()) {
            const ClientID a = *summary.endgame_players.begin(), b = *summary.endgame_players.rbegin();
            auto size = [&](ClientID id) { auto it = frame.hands.find(id); return it == frame.hands.end() ? 0 : static_cast<int>(it->second.size()); };
            const int gap = size(a) - size(b);
            PlayerGame& behind = summary.players[gap > 0 ? a : b];
            if(std::abs(gap) > behind.behind) { behind.behind = std::abs(gap); behind.behind_step = step; }
        }
    }
    if(!summary.endgame_players.empty()) summary.endgame_moves = summary.last_step - summary.endgame_step;
    return summary;
}

bool configure(const std::string& dir) {
    dir_.clear();
    records_.clear();
    players_.clear();
    if(dir.empty()) return false;
    dir_ = dir;
    if(!load()) {
        // keep the unreadable file for a look, and start again (never overwrite it)
        std::error_code ec;
        fs::rename(fs::path(dir_) / STATE_FILE, fs::path(dir_) / (std::string(STATE_FILE) + ".broken"), ec);
        std::cerr << "WARNING: records: " << STATE_FILE << " could not be read, it was renamed to "
                  << STATE_FILE << ".broken" << std::endl;
        records_.clear();
        players_.clear();
    }
    // the files are only written once there is something in them (a server without ranked games has none);
    // with records: the public file again (it may be from an older version), and the replays to keep
    if(!records_.empty() || !players_.empty()) save();
    std::cout << "records: " << records_.size() << " records, " << players_.size() << " players" << std::endl;
    return true;
}

bool enabled() { return !dir_.empty(); }

void update(const Replays::Recording& recording, const std::string& replay, ClientID durak,
            const std::map<ClientID, std::string>& accounts, const std::string& date) {
    if(!enabled() || !Replays::validId(replay)) return;
    try {
        const GameSummary summary = summarize(recording);
        const std::string day = date.empty() ? today() : date;
        for(const auto& [client, account] : accounts) {
            if(account.empty()) continue;
            auto name_it = recording.names.find(client);
            const std::string name = name_it != recording.names.end() ? name_it->second : "?";
            auto holder = [&](int step) { return Holder{account, name, replay, step, day}; };
            auto pit = summary.players.find(client);
            const PlayerGame p = pit != summary.players.end() ? pit->second : PlayerGame{};

            offer("trumps_at_once", p.trumps_at_once, holder(p.at_once_step));
            offer("distinct_trumps", p.distinct_trumps, holder(p.distinct_step));
            offer("pick_ups", p.pick_ups, holder(0));
            offer("reflects", p.reflects, holder(0));
            if(client == durak) offer("durak_trumps", p.end_trumps, holder(summary.last_step));
            offer("most_cards", p.most_cards, holder(p.most_cards_step));
            if(client != durak) { // also in a draw: nobody lost
                offer("most_cards_kept", p.most_cards, holder(p.most_cards_step));
                offer("comeback", p.behind, holder(p.behind_step));
            }
            if(summary.endgame_players.count(client)) offer("endgame", summary.endgame_moves, holder(summary.endgame_step));

            if(durak == 0) continue; // a draw: neither a win nor a loss
            PlayerState& state = players_[account];
            if(client == durak) {
                state.loss_streak++;
                state.win_streak = 0;
                offer("loss_streak", state.loss_streak, holder(summary.last_step));
            } else {
                state.win_streak++;
                state.loss_streak = 0;
                offer("win_streak", state.win_streak, holder(summary.last_step));
                if(p.distinct_trumps == 0) offer("zero_trump_wins", ++state.zero_trump_wins, holder(0));
                if(p.distinct_trumps <= 1) offer("one_trump_wins", ++state.one_trump_wins, holder(0));
            }
        }
        save();
    } catch(const std::exception& e) {
        std::cerr << "records: game " << replay << " not counted: " << e.what() << std::endl;
    }
}

const std::map<std::string, Record>& all() { return records_; }

const PlayerState* player(const std::string& account) {
    auto it = players_.find(account);
    return it == players_.end() ? nullptr : &it->second;
}

std::string publicJson() {
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> w(buffer);
    w.StartObject();
    w.Key("version"); w.Int(1);
    writeRecords(w, false);
    w.EndObject();
    return std::string(buffer.GetString(), buffer.GetSize());
}

}
