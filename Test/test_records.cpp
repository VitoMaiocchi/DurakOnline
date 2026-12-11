// The records of ranked games (Server/src/records.cpp): what a game counts for (summarize), how records are
// set, tied and beaten, the streaks over several games, the two files, and that record replays are kept.
#include <gtest/gtest.h>
#include "../Server/include/records.hpp"

#include <filesystem>
#include <fstream>
#include <rapidjson/document.h>

namespace fs = std::filesystem;

// the game code is linked for the replays, but no game runs here: the network is a stub
namespace Network {
bool sendMessage(std::unique_ptr<Message>, ClientID) { return true; }
}

namespace {

// trumps are clubs (suit 0): cards 0..12; other cards from 13 on
constexpr unsigned T = 0;   // a trump (2 of clubs); T + n are more trumps
constexpr unsigned X = 20;  // a card that is no trump; X + n are more

Replays::Frame frame(ClientID by, const std::string& move, std::map<ClientID, std::vector<unsigned>> hands, unsigned deck) {
    return Replays::Frame{by, move, std::move(hands), deck};
}

Replays::Recording recording(std::vector<Replays::Frame> steps) {
    Replays::Recording r;
    r.trump_suit = 0;
    r.names = {{1, "anna"}, {2, "ben"}, {3, "cleo"}};
    r.steps = std::move(steps);
    return r;
}

// a short game: anna collects trumps, ben picks up twice and reflects once, then a 2-player endgame
Replays::Recording sampleGame() {
    return recording({
        frame(0, "deal", {{1, {T, X}}, {2, {X + 1, X + 2}}, {3, {X + 3, T + 1}}}, 10),
        frame(1, "play", {{1, {T, T + 2, T + 3}}, {2, {X + 1}}, {3, {X + 3}}}, 8),   // step 1: anna 3 trumps
        frame(2, "pass_on", {{1, {T, T + 2, T + 3}}, {2, {X + 1}}, {3, {X + 3}}}, 8),
        frame(2, "pick_up", {{1, {T + 4}}, {2, {X + 1, X + 5}}, {3, {X + 3}}}, 4),    // step 3: anna's 4th trump
        frame(2, "pick_up", {{1, {T + 4}}, {2, {X + 1, X + 5}}, {3, {}}}, 0),        // step 4: endgame anna vs ben
        frame(1, "play", {{1, {}}, {2, {X + 1, T + 6}}, {3, {}}}, 0),                // step 5: ben ends with 1 trump
    });
}

std::string tempDir(const std::string& name) {
    const fs::path dir = fs::temp_directory_path() / ("durak-records-test-" + name);
    fs::remove_all(dir);
    fs::create_directories(dir);
    return dir.string();
}

const std::map<ClientID, std::string> ACCOUNTS = {{1, "uid-anna"}, {2, "uid-ben"}, {3, "uid-cleo"}};

}

TEST(RecordsSummary, CountsEveryRecordOfOneGame) {
    const Records::GameSummary s = Records::summarize(sampleGame());
    const Records::PlayerGame& anna = s.players.at(1);
    EXPECT_EQ(anna.trumps_at_once, 3);
    EXPECT_EQ(anna.at_once_step, 1);
    EXPECT_EQ(anna.distinct_trumps, 4); // T, T+2, T+3, T+4
    EXPECT_EQ(anna.distinct_step, 3);
    const Records::PlayerGame& ben = s.players.at(2);
    EXPECT_EQ(ben.pick_ups, 2);
    EXPECT_EQ(ben.reflects, 1);
    EXPECT_EQ(ben.end_trumps, 1);
    EXPECT_EQ(s.players.at(3).distinct_trumps, 1);
    EXPECT_EQ(s.last_step, 5);
    EXPECT_EQ(s.endgame_step, 4);
    EXPECT_EQ(s.endgame_moves, 1);
    EXPECT_EQ(s.endgame_players, (std::set<ClientID>{1, 2}));
}

// the endgame from the deal on: anna 2 cards, ben 7; anna then picks up (9 cards) and becomes the Durak
Replays::Recording comebackGame() {
    return recording({
        frame(0, "deal", {{1, {X, X + 1}}, {2, {X + 2, X + 3, X + 4, X + 5, X + 6, X + 7, X + 8}}, {3, {}}}, 0),
        frame(1, "pick_up", {{1, {X, X + 1, X + 9, X + 10, X + 11, X + 12, X + 13, X + 14, X + 15}}, {2, {X + 2, X + 3}}, {3, {}}}, 0),
        frame(2, "play", {{1, {X, X + 1, X + 9, X + 10, X + 11, X + 12, X + 13, X + 14, X + 15}}, {2, {}}, {3, {}}}, 0),
    });
}

TEST(RecordsSummary, CardsAtOnceAndHowFarBehindInTheEndgame) {
    const Records::GameSummary s = Records::summarize(comebackGame());
    EXPECT_EQ(s.players.at(1).most_cards, 9);
    EXPECT_EQ(s.players.at(1).most_cards_step, 1);
    EXPECT_EQ(s.players.at(2).most_cards, 7);
    EXPECT_EQ(s.players.at(2).most_cards_step, 0);
    EXPECT_EQ(s.players.at(2).behind, 5); // 7 against 2 at the deal
    EXPECT_EQ(s.players.at(2).behind_step, 0);
    EXPECT_EQ(s.players.at(1).behind, 9); // 9 against 0 at the end (but anna is the Durak)
}

TEST(Records, ComebackAndMostCardsCountOnlyForWhoDidNotLose) {
    Records::configure(tempDir("comeback"));
    Records::update(comebackGame(), std::string(32, 'a'), 1, ACCOUNTS); // anna is the Durak
    const auto& r = Records::all();
    EXPECT_EQ(r.at("most_cards").value, 9);
    EXPECT_EQ(r.at("most_cards").holders[0].name, "anna");
    EXPECT_EQ(r.at("most_cards_kept").value, 7);
    EXPECT_EQ(r.at("most_cards_kept").holders[0].name, "ben");
    EXPECT_EQ(r.at("comeback").value, 5);
    EXPECT_EQ(r.at("comeback").holders[0].name, "ben");
    EXPECT_EQ(r.at("comeback").holders[0].step, 0);
}

TEST(RecordsSummary, NoEndgameWhileTheDeckHasCards) {
    const Records::GameSummary s = Records::summarize(recording({
        frame(0, "deal", {{1, {X}}, {2, {X + 1}}}, 5),
        frame(1, "play", {{1, {}}, {2, {X + 1}}}, 5),
    }));
    EXPECT_EQ(s.endgame_moves, 0);
    EXPECT_TRUE(s.endgame_players.empty());
}

TEST(Records, SetsRecordsWithTheRightReplayAndStep) {
    Records::configure(tempDir("set"));
    const std::string replay(32, 'a');
    Records::update(sampleGame(), replay, 2, ACCOUNTS, "2026-12-11"); // ben is the Durak
    const auto& r = Records::all();
    EXPECT_EQ(r.at("trumps_at_once").value, 3);
    ASSERT_EQ(r.at("trumps_at_once").holders.size(), 1u);
    EXPECT_EQ(r.at("trumps_at_once").holders[0].name, "anna");
    EXPECT_EQ(r.at("trumps_at_once").holders[0].replay, replay);
    EXPECT_EQ(r.at("trumps_at_once").holders[0].step, 1);
    EXPECT_EQ(r.at("trumps_at_once").holders[0].date, "2026-12-11");
    EXPECT_EQ(r.at("distinct_trumps").holders[0].step, 3);
    EXPECT_EQ(r.at("pick_ups").value, 2);
    EXPECT_EQ(r.at("reflects").value, 1);
    EXPECT_EQ(r.at("durak_trumps").value, 1);        // ben lost with 1 trump
    EXPECT_EQ(r.at("durak_trumps").holders[0].step, 5);
    EXPECT_EQ(r.at("endgame").value, 1);
    EXPECT_EQ(r.at("endgame").holders.size(), 2u);   // both players of the endgame
    EXPECT_EQ(r.at("endgame").holders[0].step, 4);
    EXPECT_EQ(r.count("zero_trump_wins"), 0u);       // anna and cleo held trumps
    EXPECT_EQ(r.at("one_trump_wins").value, 1);      // cleo: only T+1
    EXPECT_EQ(r.at("one_trump_wins").holders[0].name, "cleo");
}

TEST(Records, TiesJoinBetterValuesReplace) {
    Records::configure(tempDir("ties"));
    // game 1: anna 2 trumps at once; game 2: ben 2 too (tie); game 3: cleo 3 (new record)
    auto game = [](ClientID who, std::vector<unsigned> hand) {
        std::map<ClientID, std::vector<unsigned>> hands = {{1, {X}}, {2, {X + 1}}, {3, {X + 2}}};
        hands[who] = hand;
        return recording({frame(0, "deal", hands, 0)});
    };
    Records::update(game(1, {T, T + 1}), std::string(32, '1'), 0, ACCOUNTS);
    Records::update(game(2, {T, T + 1}), std::string(32, '2'), 0, ACCOUNTS);
    Records::update(game(1, {T, T + 1}), std::string(32, '3'), 0, ACCOUNTS); // anna again: holds it already
    const auto& tied = Records::all().at("trumps_at_once");
    EXPECT_EQ(tied.value, 2);
    ASSERT_EQ(tied.holders.size(), 2u);
    EXPECT_EQ(tied.holders[0].name, "anna");
    EXPECT_EQ(tied.holders[0].replay, std::string(32, '1'));
    EXPECT_EQ(tied.holders[1].name, "ben");
    Records::update(game(3, {T, T + 1, T + 2}), std::string(32, '4'), 0, ACCOUNTS);
    const auto& beaten = Records::all().at("trumps_at_once");
    EXPECT_EQ(beaten.value, 3);
    ASSERT_EQ(beaten.holders.size(), 1u);
    EXPECT_EQ(beaten.holders[0].name, "cleo");
}

TEST(Records, StreaksAndWinsWithoutTrumpsOverSeveralGames) {
    Records::configure(tempDir("streaks"));
    // anna never holds a trump and is never the Durak; ben is the Durak 3 times, then wins; a draw changes nothing
    const std::map<ClientID, std::string> two = {{1, "uid-anna"}, {2, "uid-ben"}};
    auto game = [](unsigned ben_card) {
        return recording({frame(0, "deal", {{1, {X}}, {2, {ben_card}}}, 0), frame(1, "play", {{1, {}}, {2, {ben_card}}}, 0)});
    };
    Records::update(game(T), std::string(32, '1'), 2, two);
    Records::update(game(T), std::string(32, '2'), 2, two);
    Records::update(game(T), std::string(32, '3'), 0, two); // draw
    Records::update(game(T), std::string(32, '4'), 2, two);
    const auto& r = Records::all();
    EXPECT_EQ(r.at("loss_streak").value, 3);
    EXPECT_EQ(r.at("loss_streak").holders[0].name, "ben");
    EXPECT_EQ(r.at("loss_streak").holders[0].replay, std::string(32, '4'));
    EXPECT_EQ(r.at("win_streak").value, 3);
    EXPECT_EQ(r.at("zero_trump_wins").value, 3);
    EXPECT_EQ(r.at("one_trump_wins").value, 3);
    Records::update(game(X + 1), std::string(32, '5'), 1, two); // ben wins without trumps: his loss streak ends
    EXPECT_EQ(Records::player("uid-ben")->loss_streak, 0);
    EXPECT_EQ(Records::player("uid-ben")->win_streak, 1);
    EXPECT_EQ(Records::player("uid-anna")->loss_streak, 1);
    EXPECT_EQ(Records::all().at("loss_streak").value, 3); // the record stays
}

TEST(Records, PlayersWithoutAccountAreSkipped) {
    Records::configure(tempDir("guests"));
    Records::update(sampleGame(), std::string(32, 'b'), 2, {{1, ""}, {2, "uid-ben"}, {3, ""}});
    for(const auto& [id, record] : Records::all()) {
        for(const auto& h : record.holders) EXPECT_EQ(h.name, "ben") << id;
    }
}

TEST(Records, SavedLoadedAndPublicWithoutAccounts) {
    const std::string dir = tempDir("files");
    Records::configure(dir);
    Records::update(sampleGame(), std::string(32, 'c'), 2, ACCOUNTS, "2026-12-11");
    const auto before = Records::all();
    Records::configure(dir); // a restart
    EXPECT_EQ(Records::all().size(), before.size());
    EXPECT_EQ(Records::all().at("trumps_at_once").holders[0].name, "anna");
    EXPECT_EQ(Records::player("uid-ben")->loss_streak, 1);

    std::ifstream in(fs::path(dir) / "records.json");
    const std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    EXPECT_EQ(text.find("uid-"), std::string::npos); // no user ids in the public file
    rapidjson::Document doc;
    doc.Parse(text.c_str());
    ASSERT_TRUE(doc.IsObject());
    ASSERT_TRUE(doc["records"].IsArray());
    EXPECT_STREQ(doc["records"][0]["id"].GetString(), "trumps_at_once");
    EXPECT_EQ(doc["records"][0]["holders"][0]["step"].GetInt(), 1);
}

TEST(Records, AnUnreadableFileIsKeptAside) {
    const std::string dir = tempDir("broken");
    std::ofstream(fs::path(dir) / "records-state.json") << "{ not json";
    EXPECT_TRUE(Records::configure(dir));
    EXPECT_TRUE(Records::all().empty());
    EXPECT_TRUE(fs::exists(fs::path(dir) / "records-state.json.broken"));
}

TEST(Records, RecordReplaysSurviveTheCleanup) {
    const std::string dir = tempDir("cleanup");
    const std::string kept(32, 'd'), old(32, 'e');
    Records::configure(dir);
    Records::update(sampleGame(), kept, 2, ACCOUNTS);
    const auto long_ago = fs::file_time_type::clock::now() - std::chrono::hours(24 * (Replays::KEEP_DAYS + 10));
    for(const std::string& id : {kept, old}) {
        std::ofstream(fs::path(dir) / (id + ".json")) << "{}";
        fs::last_write_time(fs::path(dir) / (id + ".json"), long_ago);
    }
    Replays::configure(dir); // runs the cleanup
    EXPECT_TRUE(fs::exists(fs::path(dir) / (kept + ".json")));
    EXPECT_FALSE(fs::exists(fs::path(dir) / (old + ".json")));
    Replays::configure("");
}

TEST(Records, OffWithoutAFolder) {
    EXPECT_FALSE(Records::configure(""));
    Records::update(sampleGame(), std::string(32, 'f'), 2, ACCOUNTS);
    EXPECT_TRUE(Records::all().empty());
}
