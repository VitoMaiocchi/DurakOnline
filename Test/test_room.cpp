// The Room, with the network replaced by a stub that keeps every message:
// - the live analysis of watchers (Room::syncLiveAnalysis): who gets the running game, when it pauses,
//   and that the players are told
// - the streaks for the fun facts at the end of a game (games in a row without losing / lost)
#include <gtest/gtest.h>
#include "../Server/include/room.hpp"
#include "../Server/include/accounts.hpp"
#include "../Server/include/records.hpp"

#include <filesystem>
#include <rapidjson/document.h>

namespace fs = std::filesystem;

// the stub network: every message the room sends, with its receiver
namespace {
std::vector<std::pair<ClientID, std::unique_ptr<Message>>> sent;
}
namespace Network {
bool sendMessage(std::unique_ptr<Message> message, ClientID id) { sent.emplace_back(id, std::move(message)); return true; }
void holdMessages() {}
void releaseMessages(bool) {}
}
namespace Accounts {
bool resultsEnabled() { return false; }
bool recordOnlineGame(const OnlineGame&) { return false; }
}

namespace {

std::vector<LiveAnalysisUpdate> liveFor(ClientID client) {
    std::vector<LiveAnalysisUpdate> list;
    for(const auto& [id, message] : sent) {
        if(id != client) continue;
        if(auto* live = dynamic_cast<LiveAnalysisUpdate*>(message.get())) list.push_back(*live);
    }
    return list;
}

bool lastLiveAnalysisFlag(ClientID client) {
    bool flag = false;
    for(const auto& [id, message] : sent) {
        if(id != client) continue;
        if(auto* update = dynamic_cast<PlayerUpdate*>(message.get())) flag = update->live_analysis;
    }
    return flag;
}

void ready(Room& room, ClientID client) {
    ClientActionEvent event;
    event.action = CLIENTACTION_READY;
    room.handleAction(client, event);
}

void showCards(Room& room, ClientID client) {
    ClientRoomEditEvent event;
    event.edit = ROOMEDIT_SHOW_CARDS;
    room.edit(client, event);
}

class RoomTest : public ::testing::Test {
protected:
    fs::path dir;
    void SetUp() override {
        dir = fs::temp_directory_path() / ("durak_live_test_" + std::string(::testing::UnitTest::GetInstance()->current_test_info()->name()));
        fs::remove_all(dir);
        ASSERT_TRUE(Replays::configure(dir.string()));
        sent.clear();
    }
    void TearDown() override {
        Replays::configure("");
        fs::remove_all(dir);
        sent.clear();
    }
};

}

// casual: a late joiner gets the game from the deal on, then only the new steps; the players are told
TEST_F(RoomTest, CasualWatcherGetsTheGameSoFarThenNewSteps) {
    Room room("ABCD", false);
    for(ClientID id : {1u, 2u, 3u, 4u}) room.join(id, "P" + std::to_string(id), "");
    for(ClientID id : {1u, 2u, 3u, 4u}) ready(room, id);
    ASSERT_TRUE(room.gameRunning());
    EXPECT_FALSE(lastLiveAnalysisFlag(1)) << "nobody watches yet";

    room.join(5, "Late", "");
    auto live = liveFor(5);
    ASSERT_EQ(live.size(), 1u) << "the watcher should get the game so far once";
    EXPECT_FALSE(live[0].paused);
    rapidjson::Document first;
    first.Parse(live[0].data.c_str());
    ASSERT_TRUE(first.IsObject()) << "the data is not JSON: " << live[0].data;
    EXPECT_EQ(first["from"].GetUint(), 0u);
    EXPECT_EQ(std::string(first["id"].GetString()).size(), 32u);
    EXPECT_FALSE(first.HasMember("durak")) << "a running game has no durak yet";
    ASSERT_GE(first["steps"].Size(), 1u);
    EXPECT_STREQ(first["steps"][0]["move"]["type"].GetString(), "deal");
    EXPECT_TRUE(lastLiveAnalysisFlag(1)) << "the players should be told that somebody sees the analysis";
    EXPECT_TRUE(liveFor(1).empty()) << "a player still in the game must not get the live analysis";

    const unsigned had = first["steps"].Size();
    room.leave(4); // a recorded move ("leave"), the game goes on with three players
    ASSERT_TRUE(room.gameRunning());
    live = liveFor(5);
    ASSERT_EQ(live.size(), 2u) << "the watcher should get the new step";
    rapidjson::Document next;
    next.Parse(live[1].data.c_str());
    EXPECT_EQ(next["from"].GetUint(), had) << "only the steps the watcher does not have yet";
    ASSERT_EQ(next["steps"].Size(), 1u);
    EXPECT_STREQ(next["steps"][0]["move"]["type"].GetString(), "leave");
    EXPECT_STREQ(next["id"].GetString(), first["id"].GetString()) << "the replay id stays the same";
}

// ranked: paused while a player still in the game hides their hand, and by whom; goes on when all show
TEST_F(RoomTest, RankedPausesUntilEveryPlayerShowsTheirHand) {
    Room room("EFGH", true);
    room.join(1, "A", "00000000-0000-0000-0000-000000000001");
    room.join(2, "B", "00000000-0000-0000-0000-000000000002");
    room.join(3, "C", "00000000-0000-0000-0000-000000000003");
    for(ClientID id : {1u, 2u, 3u}) ready(room, id);
    ASSERT_TRUE(room.gameRunning());

    room.join(4, "Late", "00000000-0000-0000-0000-000000000004");
    auto live = liveFor(4);
    ASSERT_EQ(live.size(), 1u);
    EXPECT_TRUE(live[0].paused);
    EXPECT_TRUE(live[0].data.empty()) << "nothing of the game while it is paused";
    EXPECT_EQ(live[0].hiding, (std::vector<ClientID>{1, 2, 3}));
    EXPECT_FALSE(lastLiveAnalysisFlag(1)) << "no notice while nobody sees the analysis";

    showCards(room, 1);
    live = liveFor(4);
    ASSERT_EQ(live.size(), 2u) << "the watcher should learn that only B and C still hide";
    EXPECT_TRUE(live[1].paused);
    EXPECT_EQ(live[1].hiding, (std::vector<ClientID>{2, 3}));

    showCards(room, 2);
    showCards(room, 3);
    live = liveFor(4);
    ASSERT_EQ(live.size(), 4u) << "B shows (still paused by C), then C shows (it goes on)";
    EXPECT_EQ(live[2].hiding, (std::vector<ClientID>{3}));
    EXPECT_FALSE(live[3].paused);
    rapidjson::Document data;
    data.Parse(live[3].data.c_str());
    ASSERT_TRUE(data.IsObject());
    EXPECT_EQ(data["from"].GetUint(), 0u) << "the whole game so far";
    EXPECT_TRUE(lastLiveAnalysisFlag(1));
}

namespace {
std::map<ClientID, int> lastStreaks(ClientID client) {
    std::map<ClientID, int> streaks;
    for(const auto& [id, message] : sent) {
        if(id != client) continue;
        if(auto* update = dynamic_cast<PlayerUpdate*>(message.get())) streaks = update->streaks;
    }
    return streaks;
}
const std::string USER = "00000000-0000-0000-0000-00000000000";
}

// a ranked player who leaves (or does not come back in time) loses the game: the others count one more game
// without losing, the loser one more loss, and a player who left the room has no streak any more
TEST_F(RoomTest, StreaksCountGamesWithoutLosingAndLossesInARow) {
    Room room("STRK", true);
    for(ClientID id : {1u, 2u, 3u, 4u}) room.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    for(ClientID id : {1u, 2u, 3u, 4u}) ready(room, id);
    ASSERT_TRUE(room.gameRunning());
    room.leave(4); // counts as the Durak, the game ends
    ASSERT_FALSE(room.gameRunning());
    EXPECT_EQ(lastStreaks(1), (std::map<ClientID, int>{{1, 1}, {2, 1}, {3, 1}})) << "the one who left has no streak";

    // the next game: player 3 loses the connection and does not come back in time
    for(ClientID id : {1u, 2u, 3u}) ready(room, id);
    ASSERT_TRUE(room.gameRunning());
    room.connectionLost(3);
    room.tick(std::chrono::steady_clock::now() + std::chrono::hours(1));
    ASSERT_FALSE(room.gameRunning()) << "the game should end when player 3 does not come back";
    EXPECT_EQ(lastStreaks(1), (std::map<ClientID, int>{{1, 2}, {2, 2}, {3, -1}})) << "two games without losing, one loss";
}

// the records (Server/src/records.cpp): a finished ranked game counts, under its replay id; a casual one never
TEST_F(RoomTest, RankedGamesCountForTheRecordsCasualGamesDoNot) {
    ASSERT_TRUE(Records::configure(dir.string()));
    Room casual("CASU", false);
    for(ClientID id : {1u, 2u, 6u}) casual.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    for(ClientID id : {1u, 2u, 6u}) ready(casual, id);
    ASSERT_TRUE(casual.gameRunning());
    casual.leave(6);
    casual.leave(2); // one player left: the game is over
    ASSERT_FALSE(casual.gameRunning());
    EXPECT_TRUE(Records::all().empty()) << "a casual game must not count";

    Room ranked("RANK", true);
    for(ClientID id : {3u, 4u, 5u}) ranked.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    for(ClientID id : {3u, 4u, 5u}) ready(ranked, id);
    ASSERT_TRUE(ranked.gameRunning());
    ranked.leave(5); // counts as the Durak, the game ends
    ASSERT_FALSE(ranked.gameRunning());
    const auto& records = Records::all();
    ASSERT_TRUE(records.count("loss_streak"));
    EXPECT_EQ(records.at("loss_streak").holders[0].name, "P5");
    const std::string replay = records.at("loss_streak").holders[0].replay;
    EXPECT_TRUE(fs::exists(dir / (replay + ".json"))) << "the record links to the replay of the game";
    ASSERT_TRUE(records.count("win_streak"));
    EXPECT_EQ(records.at("win_streak").holders.size(), 2u) << "both others won their first game: a tie";
    EXPECT_TRUE(fs::exists(dir / "records.json"));
    Records::configure("");
}
