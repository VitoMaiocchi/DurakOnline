// The Room, with the network replaced by a stub that keeps every message:
// - the live analysis of watchers (Room::syncLiveAnalysis): who gets the running game, when it pauses,
//   and that the players are told
// - the streaks for the fun facts at the end of a game (games in a row without losing / lost)
// - speedrun: the time for a move (Room::checkMoveTimer)
// - ranked: a player who does not move loses (Room::checkIdlePlayers)
// - a player alone with bots who does not come back (Room::abandonedBy)
// - new cards for everyone (Room::deal): the first move waits for a player with 5 or more cards of one suit
#include <gtest/gtest.h>
#include "../Server/include/room.hpp"
#include "../Server/include/accounts.hpp"
#include "../Server/include/records.hpp"

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iterator>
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
std::vector<OnlineGame> booked; // the ranked results the room wanted to book
bool resultsEnabled() { return true; }
bool recordOnlineGame(const OnlineGame& game) { booked.push_back(game); return true; }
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

void act(Room& room, ClientID client, ClientAction action) {
    ClientActionEvent event;
    event.action = action;
    room.handleAction(client, event);
}

// Everybody is ready, so the game starts. The deal is random: if somebody got 5 cards of one suit, the game waits
// for them. They keep their cards here (ignored from everybody else), so the game always runs afterwards.
void start(Room& room, const std::vector<ClientID>& clients) {
    for(ClientID id : clients) ready(room, id);
    for(ClientID id : clients) act(room, id, CLIENTACTION_KEEP_HAND);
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
    start(room, {1u, 2u, 3u, 4u});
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
    start(room, {1u, 2u, 3u});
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
    start(room, {1u, 2u, 3u, 4u});
    ASSERT_TRUE(room.gameRunning());
    room.leave(4); // counts as the Durak, the game ends
    ASSERT_FALSE(room.gameRunning());
    EXPECT_EQ(lastStreaks(1), (std::map<ClientID, int>{{1, 1}, {2, 1}, {3, 1}})) << "the one who left has no streak";

    // the next game: player 3 loses the connection and does not come back in time
    start(room, {1u, 2u, 3u});
    ASSERT_TRUE(room.gameRunning());
    room.connectionLost(3);
    // not much later: after RANKED_IDLE_SECONDS the attacker, who does not move here, would lose instead
    room.tick(std::chrono::steady_clock::now() + std::chrono::seconds(DurakServer::RANKED_RECONNECT_SECONDS + 1));
    ASSERT_FALSE(room.gameRunning()) << "the game should end when player 3 does not come back";
    EXPECT_EQ(lastStreaks(1), (std::map<ClientID, int>{{1, 2}, {2, 2}, {3, -1}})) << "two games without losing, one loss";
}

// the records (Server/src/records.cpp): a finished ranked game counts, under its replay id; a casual one never
TEST_F(RoomTest, RankedGamesCountForTheRecordsCasualGamesDoNot) {
    ASSERT_TRUE(Records::configure(dir.string()));
    Room casual("CASU", false);
    for(ClientID id : {1u, 2u, 6u}) casual.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    start(casual, {1u, 2u, 6u});
    ASSERT_TRUE(casual.gameRunning());
    casual.leave(6);
    casual.leave(2); // one player left: the game is over
    ASSERT_FALSE(casual.gameRunning());
    EXPECT_TRUE(Records::all().empty()) << "a casual game must not count";

    Room ranked("RANK", true);
    for(ClientID id : {3u, 4u, 5u}) ranked.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    start(ranked, {3u, 4u, 5u});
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

////////////////////
// a player alone with bots does not come back
////////////////////

namespace {
std::chrono::steady_clock::time_point after(std::chrono::steady_clock::time_point start, int seconds) {
    return start + std::chrono::seconds(seconds);
}
constexpr int BOT_ROOM = DurakServer::BOT_ROOM_RECONNECT_SECONDS;
}

TEST_F(RoomTest, ARoomWithOnlyBotsLeftIsAbandonedAfterAWhile) {
    const auto t = std::chrono::steady_clock::now();
    Room room("BOTS", false, false, true); // Learn to play: the bots sit down and the game starts
    room.join(1, "Learner", "");
    ASSERT_TRUE(room.gameRunning());
    EXPECT_EQ(room.abandonedBy(after(t, 1000)), 0u) << "the player is here";

    room.connectionLost(1);
    EXPECT_EQ(room.abandonedBy(after(t, 2000)), 0u) << "the time starts now";
    EXPECT_EQ(room.abandonedBy(after(t, 2000 + BOT_ROOM - 1)), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, 2000 + BOT_ROOM)), 1u);
}

TEST_F(RoomTest, ABriefDisconnectKeepsTheBotGame) {
    const auto t = std::chrono::steady_clock::now();
    Room room("BOTS", false, false, true);
    room.join(1, "Learner", "");
    room.connectionLost(1);
    EXPECT_EQ(room.abandonedBy(t), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, BOT_ROOM - 1)), 0u);
    room.reconnected(1);
    EXPECT_TRUE(room.gameRunning()) << "the same game goes on";
    EXPECT_EQ(room.abandonedBy(after(t, BOT_ROOM)), 0u);

    room.connectionLost(1); // again: the whole time, not the rest of the first one
    EXPECT_EQ(room.abandonedBy(after(t, BOT_ROOM + 1)), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, 2 * BOT_ROOM)), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, 2 * BOT_ROOM + 1)), 1u);
}

TEST_F(RoomTest, RoomsWithOtherRealPlayersOrWithoutBotsAreNotAbandonedEarly) {
    const auto t = std::chrono::steady_clock::now();
    ClientRoomEditEvent bot;
    bot.edit = ROOMEDIT_ADD_BOT;
    Room room("MIXD", false);
    room.join(1, "A", "");
    room.join(2, "B", "");
    room.edit(1, bot);
    room.connectionLost(1);
    EXPECT_EQ(room.abandonedBy(t), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, 1000)), 0u) << "B is still here";
    room.connectionLost(2);
    EXPECT_EQ(room.abandonedBy(after(t, 2000)), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, 3000)), 0u) << "both offline: they keep the whole reconnect time";
    room.leave(2); // A is alone with the bot from now on, the time starts here
    EXPECT_EQ(room.abandonedBy(after(t, 4000)), 0u);
    EXPECT_EQ(room.abandonedBy(after(t, 4000 + BOT_ROOM)), 1u);

    Room lobby("WAIT", false); // waiting for friends, no bots
    lobby.join(3, "C", "");
    lobby.connectionLost(3);
    EXPECT_EQ(lobby.abandonedBy(t), 0u);
    EXPECT_EQ(lobby.abandonedBy(after(t, 1000)), 0u);
}

////////////////////
// new cards for everyone (5 or more cards of one suit)
////////////////////

namespace {

template<typename M> std::optional<M> last(ClientID client) {
    for(auto it = sent.rbegin(); it != sent.rend(); ++it) { // from the newest: long games send many messages
        if(it->first != client) continue;
        if(auto* m = dynamic_cast<M*>(it->second.get())) return *m;
    }
    return std::nullopt;
}

std::set<unsigned> handOf(ClientID client) {
    std::set<unsigned> hand;
    const auto update = last<CardUpdate>(client);
    if(update) for(const Card& card : update->hand) hand.insert(card.toInt());
    return hand;
}

bool longSuit(ClientID client) {
    std::map<unsigned, int> suits;
    for(unsigned card : handOf(client)) if(++suits[card / 13] >= 5) return true;
    return false;
}

bool waits(ClientID client) { return last<RoomUpdate>(client)->reshuffle_seconds > 0; }
bool offered(ClientID client) { return last<RoomUpdate>(client)->reshuffle_offer; }
std::size_t cardsOnTable(ClientID client) { return last<CardUpdate>(client)->middle_cards.size(); }

// the first attacker plays one card
void attack(Room& room, ClientID attacker) {
    auto event = std::make_unique<PlayCardEvent>();
    event->cards.insert(last<CardUpdate>(attacker)->hand.front());
    event->slot = CARDSLOT_1;
    room.handlePlayCard(attacker, std::move(event));
}

const std::vector<ClientID> EIGHT{1, 2, 3, 4, 5, 6, 7, 8};

// A room whose game waits because exactly one player may ask for new cards. The deals are random (about 1 in
// 13 games with 8 players waits), so games are started until one does; every deal on the way is checked.
std::unique_ptr<Room> waitingRoom(ClientID& holder) {
    for(int i = 0; i < 20000; i++) {
        sent.clear();
        auto room = std::make_unique<Room>("WAIT", false);
        for(ClientID id : EIGHT) room->join(id, "P" + std::to_string(id), "");
        for(ClientID id : EIGHT) ready(*room, id);
        std::vector<ClientID> holders;
        for(ClientID id : EIGHT) if(longSuit(id)) holders.push_back(id);
        for(ClientID id : EIGHT) {
            EXPECT_EQ(waits(id), !holders.empty()) << "the game should wait exactly when a hand has 5 cards of one suit";
            EXPECT_EQ(offered(id), longSuit(id)) << "only who has 5 cards of one suit may ask, and only they are told";
        }
        if(::testing::Test::HasFailure()) return nullptr;
        if(holders.size() != 1) continue;
        holder = holders[0];
        return room;
    }
    ADD_FAILURE() << "no deal with 5 cards of one suit in 20000 games";
    return nullptr;
}

}

// the reason for the wait: the first attacker must not be able to play before the other player could ask
TEST_F(RoomTest, NobodyPlaysWhileAPlayerMayAskForNewCards) {
    ClientID holder = 0;
    auto room = waitingRoom(holder);
    ASSERT_TRUE(room);
    const ClientID attacker = last<BattleStateUpdate>(1)->attackers.front();
    attack(*room, attacker);
    EXPECT_EQ(cardsOnTable(1), 0u) << "the first attacker played although a player may still ask for new cards";

    for(ClientID id : EIGHT) if(id != holder) act(*room, id, CLIENTACTION_KEEP_HAND);
    EXPECT_TRUE(waits(1)) << "only the player with the 5 cards can end the wait";
    act(*room, holder, CLIENTACTION_KEEP_HAND);
    EXPECT_FALSE(waits(1));
    attack(*room, attacker);
    EXPECT_EQ(cardsOnTable(1), 1u) << "after Keep the game should run";

    const auto hand = handOf(holder);
    act(*room, holder, CLIENTACTION_RESHUFFLE);
    EXPECT_EQ(handOf(holder), hand) << "too late: the first card is played";
    EXPECT_EQ(cardsOnTable(1), 1u);
}

TEST_F(RoomTest, NewCardsForEveryone) {
    ClientID holder = 0;
    auto room = waitingRoom(holder);
    ASSERT_TRUE(room);
    std::map<ClientID, std::set<unsigned>> before;
    for(ClientID id : EIGHT) before[id] = handOf(id);

    for(ClientID id : EIGHT) if(id != holder) act(*room, id, CLIENTACTION_RESHUFFLE);
    for(ClientID id : EIGHT) ASSERT_EQ(handOf(id), before[id]) << "a player without 5 cards of one suit changed the deal";

    act(*room, holder, CLIENTACTION_RESHUFFLE);
    EXPECT_EQ(last<PopupNotify>(1)->message.find("P" + std::to_string(holder) + " had 5"), 0u) << last<PopupNotify>(1)->message;
    std::set<unsigned> all;
    int changed = 0;
    bool again = false;
    for(ClientID id : EIGHT) {
        const auto hand = handOf(id);
        EXPECT_EQ(hand.size(), 6u);
        all.insert(hand.begin(), hand.end());
        changed += hand != before[id];
        again = again || longSuit(id);
    }
    EXPECT_EQ(all.size(), 48u) << "a card was dealt twice";
    EXPECT_GE(changed, 7) << "everyone should get new cards";
    EXPECT_EQ(waits(1), again) << "the new deal is checked the same way";
}

// no answer (away, connection lost): the cards are kept after RESHUFFLE_SECONDS
TEST_F(RoomTest, WithoutAnAnswerTheCardsAreKept) {
    ClientID holder = 0;
    auto room = waitingRoom(holder);
    ASSERT_TRUE(room);
    const auto hand = handOf(holder);
    room->connectionLost(holder);
    const auto now = std::chrono::steady_clock::now();
    room->tick(now + std::chrono::seconds(10));
    EXPECT_TRUE(waits(1)) << "they have 15 seconds";
    room->reconnected(holder);
    EXPECT_TRUE(offered(holder)) << "back in time: they can still ask";
    room->tick(now + std::chrono::seconds(16));
    EXPECT_FALSE(waits(1));
    EXPECT_EQ(handOf(holder), hand);
    attack(*room, last<BattleStateUpdate>(1)->attackers.front());
    EXPECT_EQ(cardsOnTable(1), 1u);
}

TEST_F(RoomTest, LeavingEndsTheWaitForNewCards) {
    for(const bool holder_leaves : {true, false}) {
        ClientID holder = 0;
        auto room = waitingRoom(holder);
        ASSERT_TRUE(room);
        const ClientID leaver = holder_leaves ? holder : holder % 8 + 1;
        const ClientID other = leaver % 8 + 1;
        room->leave(leaver);
        ASSERT_TRUE(room->gameRunning());
        EXPECT_FALSE(waits(other)) << "the game should go on after a player left";
        attack(*room, last<BattleStateUpdate>(other)->attackers.front());
        EXPECT_EQ(cardsOnTable(other), 1u);
    }
}

// the recording starts with the cards that are played, not with the ones that were thrown away
TEST_F(RoomTest, TheRecordingStartsAfterTheNewDeal) {
    ClientID holder = 0;
    auto room = waitingRoom(holder);
    ASSERT_TRUE(room);
    room->join(9, "Late", "");
    EXPECT_TRUE(waits(9)) << "a watcher should see why nobody plays";
    EXPECT_TRUE(liveFor(9).empty()) << "the deal may still be thrown away";
    act(*room, holder, CLIENTACTION_RESHUFFLE);
    for(ClientID id : EIGHT) act(*room, id, CLIENTACTION_KEEP_HAND); // if the new deal has 5 of one suit again
    const auto live = liveFor(9);
    ASSERT_EQ(live.size(), 1u);
    rapidjson::Document data;
    data.Parse(live[0].data.c_str());
    ASSERT_TRUE(data.IsObject());
    ASSERT_EQ(data["steps"].Size(), 1u) << "only the deal that is played";
    const auto watched = last<CardUpdate>(9);
    for(ClientID id : EIGHT) {
        std::set<unsigned> recorded, seen;
        for(const auto& card : data["steps"][0]["hands"][std::to_string(id).c_str()].GetArray()) recorded.insert(card.GetUint());
        for(const Card& card : watched->hands.at(id)) seen.insert(card.toInt());
        EXPECT_EQ(recorded, handOf(id));
        EXPECT_EQ(seen, handOf(id)) << "the watcher should see the new cards";
    }
}

// Learn to play: the same offer, but with more time (the introduction covers the table at first)
TEST_F(RoomTest, LearnToPlayOffersNewCardsToo) {
    for(int i = 0; i < 20000; i++) {
        sent.clear();
        Room room("LERN", false, false, true);
        room.join(1, "P1", ""); // the bots sit down and the game starts
        ASSERT_TRUE(room.gameRunning());
        ASSERT_EQ(offered(1), longSuit(1));
        if(!offered(1)) continue;
        const auto now = std::chrono::steady_clock::now();
        for(int t = 0; t < 50; t++) room.tick(now + std::chrono::seconds(t));
        EXPECT_TRUE(offered(1)) << "the learner may still be reading the introduction";
        EXPECT_EQ(cardsOnTable(1), 0u) << "a bot played during the wait";
        const auto before = handOf(1);
        act(room, 1, CLIENTACTION_RESHUFFLE);
        EXPECT_NE(handOf(1), before);
        return;
    }
    FAIL() << "no deal with 5 cards of one suit in 20000 games";
}

// bots do not play during the wait, and a bot with 5 cards of one suit never makes the game wait
TEST_F(RoomTest, BotsWaitButNeverAsk) {
    int waited = 0;
    for(int i = 0; i < 20000 && waited < 5; i++) {
        sent.clear();
        Room room("BOTS", false);
        room.join(1, "P1", "");
        ClientRoomEditEvent add;
        add.edit = ROOMEDIT_ADD_BOT;
        for(int b = 0; b < 3; b++) room.edit(1, add);
        ready(room, 1);
        ASSERT_TRUE(room.gameRunning());
        ASSERT_EQ(waits(1), longSuit(1)) << "only the human's cards count";
        if(!waits(1)) continue;
        waited++;
        for(int t = 0; t < 5; t++) room.tick(std::chrono::steady_clock::now());
        ASSERT_EQ(cardsOnTable(1), 0u) << "a bot played during the wait";
    }
    EXPECT_EQ(waited, 5);
}

////////////////////
// two players (casual rooms)
////////////////////

namespace {

// The human tries every card and every button until something counts (the room ignores the rest),
// the bots play once per "second". Returns false if the game does not end.
bool playToTheEnd(Room& room, ClientID me) {
    for(int second = 0; second < 2000 && room.gameRunning(); second++) {
        act(room, me, CLIENTACTION_KEEP_HAND);
        const auto cards = last<CardUpdate>(me);
        const std::size_t deck = cards->draw_pile_cards;
        for(const Card& card : cards->hand) {
            for(int slot = 0; slot < 6 && room.gameRunning(); slot++) {
                auto event = std::make_unique<PlayCardEvent>();
                event->cards.insert(card);
                event->slot = static_cast<CardSlot>(slot);
                room.handlePlayCard(me, std::move(event));
            }
        }
        const bool nothing_played = room.gameRunning() && last<CardUpdate>(me)->hand.size() == cards->hand.size()
                                    && last<CardUpdate>(me)->draw_pile_cards == deck;
        if(nothing_played) act(room, me, CLIENTACTION_PICK_UP);
        act(room, me, CLIENTACTION_OK);
        room.tick(std::chrono::steady_clock::now());
    }
    return !room.gameRunning();
}

}

TEST_F(RoomTest, TwoPlayersAndABotPlayToTheEnd) {
    for(int i = 0; i < 30; i++) {
        sent.clear();
        Room room("DUOS", false);
        room.join(1, "P1", "");
        ready(room, 1);
        ASSERT_FALSE(room.gameRunning()) << "nobody to play against";
        ClientRoomEditEvent add;
        add.edit = ROOMEDIT_ADD_BOT;
        room.edit(1, add);
        ASSERT_TRUE(room.gameRunning()) << "a casual game needs two players";
        ASSERT_TRUE(playToTheEnd(room, 1)) << "game " << i << " against one bot never ended";
    }
}

TEST_F(RoomTest, RankedNeedsThreePlayers) {
    Room room("RNKD", true);
    for(ClientID id : {1u, 2u}) room.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    for(ClientID id : {1u, 2u}) ready(room, id);
    EXPECT_FALSE(room.gameRunning()) << "a ranked game started with two players";
    room.join(3, "P3", USER + "3");
    ready(room, 3);
    EXPECT_TRUE(room.gameRunning());
}

// a casual game of three went back to the lobby when one left
TEST_F(RoomTest, ACasualGameOfThreeGoesOnWithTwo) {
    Room room("LEFT", false);
    for(ClientID id : {1u, 2u, 3u}) room.join(id, "P" + std::to_string(id), "");
    start(room, {1u, 2u, 3u});
    room.leave(3);
    ASSERT_TRUE(room.gameRunning());
    const auto roles = last<BattleStateUpdate>(1);
    ASSERT_EQ(roles->attackers.size(), 1u) << "two players: one attacks, one defends";
    attack(room, roles->attackers.front());
    EXPECT_EQ(cardsOnTable(1), 1u);
    room.leave(2);
    EXPECT_FALSE(room.gameRunning()) << "one player left: the game is over";
}

////////////////////
// 36 cards
////////////////////

namespace {

void edit(Room& room, ClientID by, RoomEdit what) {
    ClientRoomEditEvent event;
    event.edit = what;
    room.edit(by, event);
}

// whether somebody was told `text` (part of a notice)
bool told(ClientID client, const std::string& text) {
    for(const auto& [id, message] : sent) {
        const auto* notice = id == client ? dynamic_cast<const PopupNotify*>(message.get()) : nullptr;
        if(notice && notice->message.find(text) != std::string::npos) return true;
    }
    return false;
}

}

TEST_F(RoomTest, ACasualRoomPlaysWith36Cards) {
    Room room("DECK", false);
    for(ClientID id : {1u, 2u}) room.join(id, "P" + std::to_string(id), "");
    EXPECT_EQ(last<RoomUpdate>(1)->deck, 52u) << "52 cards are the default";
    ready(room, 1);
    edit(room, 2, ROOMEDIT_DECK_36);
    EXPECT_EQ(last<RoomUpdate>(1)->deck, 36u) << "everybody sees the deck";
    EXPECT_TRUE(last<ReadyUpdate>(1)->players.empty()) << "ready was for 52 cards";
    start(room, {1u, 2u});
    ASSERT_TRUE(room.gameRunning());
    EXPECT_EQ(last<CardUpdate>(1)->draw_pile_cards, 24u);
    for(const Card& card : handOf(1)) EXPECT_GE(card.rank, RANK_SIX);
    edit(room, 1, ROOMEDIT_DECK_52);
    EXPECT_EQ(room.deckSize(), 36u) << "only in the lobby";
}

TEST_F(RoomTest, With36CardsBotsPlayToTheEndAndTheRecordingNamesTheDeck) {
    for(int i = 0; i < 10; i++) {
        sent.clear();
        Room room("DECK", false);
        room.join(1, "P1", "");
        edit(room, 1, ROOMEDIT_DECK_36);
        for(int bot = 0; bot < 1 + i % 4; bot++) edit(room, 1, ROOMEDIT_ADD_BOT);
        ready(room, 1);
        ASSERT_TRUE(room.gameRunning());
        ASSERT_TRUE(playToTheEnd(room, 1)) << "game " << i << " never ended";
    }
    int recordings = 0;
    for(const auto& file : fs::directory_iterator(dir)) {
        std::ifstream in(file.path());
        const std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
        EXPECT_NE(text.find("\"deck\":36,\"players\""), std::string::npos) << file.path();
        recordings++;
    }
    EXPECT_EQ(recordings, 10);
}

TEST_F(RoomTest, With36CardsAtMostFivePlayers) {
    Room room("DECK", false);
    for(ClientID id = 1; id <= 5; id++) room.join(id, "P" + std::to_string(id), "");
    edit(room, 1, ROOMEDIT_DECK_36);
    EXPECT_EQ(room.deckSize(), 36u);
    EXPECT_TRUE(room.isFull()) << "a sixth player would get the last card of the deck";
    edit(room, 1, ROOMEDIT_ADD_BOT);
    EXPECT_EQ(room.playerNames().size(), 5u) << "a bot is a sixth player too";
    edit(room, 1, ROOMEDIT_DECK_52);
    EXPECT_FALSE(room.isFull());
    room.join(6, "P6", "");
    edit(room, 1, ROOMEDIT_DECK_36);
    EXPECT_EQ(room.deckSize(), 52u) << "six players need 52 cards";
    EXPECT_TRUE(told(1, "2 to 5 players"));
}

TEST_F(RoomTest, NeverRankedWith36Cards) {
    Room room("DECK", true);
    for(ClientID id : {1u, 2u, 3u}) room.join(id, "P" + std::to_string(id), USER + std::to_string(id));
    edit(room, 1, ROOMEDIT_DECK_36);
    EXPECT_EQ(room.deckSize(), 52u);
    EXPECT_TRUE(told(1, "Only casual rooms"));
    edit(room, 1, ROOMEDIT_CASUAL);
    edit(room, 1, ROOMEDIT_DECK_36);
    EXPECT_EQ(room.deckSize(), 36u);
    edit(room, 1, ROOMEDIT_RANKED);
    EXPECT_FALSE(room.ranked()) << "a game with 36 cards must not count for the rating";
    EXPECT_TRUE(told(1, "Switch to 52 cards first"));
    edit(room, 1, ROOMEDIT_DECK_52);
    edit(room, 1, ROOMEDIT_RANKED);
    EXPECT_TRUE(room.ranked());
}

////////////////////
// leaving a ranked game after getting rid of all cards
////////////////////

namespace {

// Everybody tries every card and every button once (the room ignores what is not allowed).
// Stops as soon as somebody is out while the game goes on, and returns them (0 = nobody yet).
ClientID playRound(Room& room, const std::vector<ClientID>& clients) {
    const auto out = [&]() -> ClientID {
        if(!room.gameRunning()) return 0;
        const auto cards = last<CardUpdate>(clients.front());
        if(cards->draw_pile_cards > 0) return 0;
        for(ClientID id : clients) if(handOf(id).empty()) return id;
        return 0;
    };
    for(ClientID id : clients) {
        const auto hand = last<CardUpdate>(id)->hand;
        for(const Card& card : hand) {
            for(int slot = 0; slot < 6 && room.gameRunning(); slot++) {
                auto event = std::make_unique<PlayCardEvent>();
                event->cards.insert(card);
                event->slot = static_cast<CardSlot>(slot);
                room.handlePlayCard(id, std::move(event));
                if(const ClientID finished = out()) return finished;
            }
        }
        for(const ClientAction action : {CLIENTACTION_PICK_UP, CLIENTACTION_OK}) {
            if(!room.gameRunning()) return 0;
            act(room, id, action);
            if(const ClientID finished = out()) return finished;
        }
    }
    return 0;
}

}

// The room had fewer than three players then, so it went back to the lobby: no Durak and no rating. A player who
// was out could save a friend who was about to lose.
TEST_F(RoomTest, ARankedGameGoesOnWhenAPlayerWhoIsOutLeaves) {
    int tested = 0;
    for(int i = 0; i < 200 && tested < 20; i++) {
        sent.clear();
        Accounts::booked.clear();
        Room room("SAFE", true);
        std::vector<ClientID> clients{1, 2, 3};
        for(ClientID id : clients) room.join(id, "P" + std::to_string(id), USER + std::to_string(id));
        start(room, clients);
        ClientID finished = 0;
        for(int round = 0; round < 1000 && room.gameRunning() && !finished; round++) finished = playRound(room, clients);
        if(!finished) continue; // two players got out at once: the game is over already
        tested++;

        room.leave(finished);
        ASSERT_TRUE(room.gameRunning()) << "the game was cancelled because a player who was out left";
        clients.erase(std::find(clients.begin(), clients.end(), finished));
        for(int round = 0; round < 1000 && room.gameRunning(); round++) playRound(room, clients);
        ASSERT_FALSE(room.gameRunning()) << "the game of the last two never ended";
        if(Accounts::booked.empty()) continue; // a draw is not booked
        ASSERT_EQ(Accounts::booked.size(), 1u);
        EXPECT_EQ(Accounts::booked[0].players.size(), 3u) << "the player who left still counts";
        EXPECT_NE(Accounts::booked[0].durak, USER + std::to_string(finished)) << "leaving after getting out is safe";
    }
    EXPECT_EQ(tested, 20);
}

// the last two of a ranked game: whoever leaves with cards still loses
TEST_F(RoomTest, LeavingWithCardsStillLosesAfterAPlayerWhoWasOutLeft) {
    for(int i = 0; i < 200; i++) {
        sent.clear();
        Accounts::booked.clear();
        Room room("LOSE", true);
        const std::vector<ClientID> clients{1, 2, 3};
        for(ClientID id : clients) room.join(id, "P" + std::to_string(id), USER + std::to_string(id));
        start(room, clients);
        ClientID finished = 0;
        for(int round = 0; round < 1000 && room.gameRunning() && !finished; round++) finished = playRound(room, clients);
        if(!finished) continue;
        room.leave(finished);
        ASSERT_TRUE(room.gameRunning());
        const ClientID quitter = finished == 1 ? 2 : 1;
        room.leave(quitter);
        EXPECT_FALSE(room.gameRunning());
        ASSERT_EQ(Accounts::booked.size(), 1u);
        EXPECT_EQ(Accounts::booked[0].durak, USER + std::to_string(quitter));
        return;
    }
    FAIL() << "nobody got out in 200 games";
}

// "P picked up" was announced even when the game refused it, for example from a player who is not the defender
TEST_F(RoomTest, OnlyARealPickUpIsAnnounced) {
    Room room("PICK", false);
    const std::vector<ClientID> clients{1, 2, 3, 4};
    for(ClientID id : clients) room.join(id, "P" + std::to_string(id), "");
    start(room, clients);
    const auto roles = last<BattleStateUpdate>(1);
    const ClientID defender = roles->defender;
    const std::vector<ClientID> attackers(roles->attackers.begin(), roles->attackers.end());
    act(room, defender, CLIENTACTION_PICK_UP); // nothing to pick up yet
    attack(room, attackers.front());
    for(ClientID id : clients) if(id != defender) act(room, id, CLIENTACTION_PICK_UP);
    for(ClientID id : attackers) EXPECT_FALSE(told(id, "picked up")) << "a refused pick up was announced";

    act(room, defender, CLIENTACTION_PICK_UP);
    for(ClientID id : attackers) EXPECT_TRUE(told(id, "P" + std::to_string(defender) + " picked up"));
    sent.clear();
    act(room, defender, CLIENTACTION_PICK_UP); // pressed twice
    for(ClientID id : attackers) EXPECT_FALSE(told(id, "picked up")) << "announced twice";
}

namespace {
std::vector<std::string> popupsFor(ClientID client) {
    std::vector<std::string> texts;
    for(const auto& [id, message] : sent) {
        if(id != client) continue;
        if(auto* popup = dynamic_cast<PopupNotify*>(message.get())) texts.push_back(popup->message);
    }
    return texts;
}

int countWith(const std::vector<std::string>& texts, const std::string& part) {
    return static_cast<int>(std::count_if(texts.begin(), texts.end(), [&part](const std::string& text) { return text.find(part) != std::string::npos; }));
}

const std::string ACCOUNT = "00000000-0000-0000-0000-00000000000";
}

void speedrun(Room& room, ClientID by, bool on = true) {
    ClientRoomEditEvent event;
    event.edit = on ? ROOMEDIT_SPEEDRUN_ON : ROOMEDIT_SPEEDRUN_OFF;
    room.edit(by, event);
}

RoomUpdate lastRoomUpdate(ClientID client) {
    RoomUpdate last;
    for(const auto& [id, message] : sent) {
        if(id != client) continue;
        if(auto* update = dynamic_cast<RoomUpdate*>(message.get())) last = *update;
    }
    return last;
}

// speedrun: everybody sees the clock; when the time is up the server moves for who the game waits for
TEST_F(RoomTest, SpeedrunMovesForAPlayerWhoTakesTooLong) {
    Room room("FAST", true);
    for(ClientID id : {1u, 2u, 3u}) room.join(id, "P" + std::to_string(id), ACCOUNT + std::to_string(id));
    speedrun(room, 2);
    EXPECT_TRUE(lastRoomUpdate(1).speedrun);
    EXPECT_EQ(lastRoomUpdate(1).move_seconds, 0u) << "no clock in the lobby";
    start(room, {1u, 2u, 3u});
    ASSERT_TRUE(room.gameRunning());
    const auto begin = std::chrono::steady_clock::now();
    const auto at = [&begin](int seconds) { return begin + std::chrono::seconds(seconds); };
    for(ClientID id : {1u, 2u, 3u}) {
        EXPECT_EQ(lastRoomUpdate(id).move_seconds, static_cast<unsigned>(DurakServer::SPEEDRUN_MOVE_SECONDS)) << "player " << id;
    }
    sent.clear();
    room.tick(at(DurakServer::SPEEDRUN_MOVE_SECONDS - 1));
    EXPECT_TRUE(sent.empty()) << "nothing happens while there is time";

    room.tick(at(DurakServer::SPEEDRUN_MOVE_SECONDS));
    for(ClientID id : {1u, 2u, 3u}) {
        EXPECT_EQ(countWith(popupsFor(id), "took too long"), 1) << "only the attacker had to move; told to player " << id;
        EXPECT_GT(lastRoomUpdate(id).move_seconds, 0u) << "the clock starts again for player " << id;
    }
    EXPECT_TRUE(room.gameRunning()) << "too slow is no loss";

    sent.clear();
    room.tick(at(2 * DurakServer::SPEEDRUN_MOVE_SECONDS - 1));
    EXPECT_TRUE(popupsFor(1).empty()) << "the next move has the whole time again";
}

// nobody ever does anything: every situation of a game must have a move for somebody, or it would hang here
TEST_F(RoomTest, SpeedrunGameEndsEvenIfNobodyMoves) {
    for(int game = 0; game < 20; game++) {
        Accounts::booked.clear();
        Room room("IDLE", true);
        const std::vector<ClientID> players = {1u, 2u, 3u, 4u};
        for(ClientID id : players) room.join(id, "P" + std::to_string(id), ACCOUNT + std::to_string(id));
        speedrun(room, 1);
        start(room, players);
        ASSERT_TRUE(room.gameRunning());
        auto now = std::chrono::steady_clock::now();
        for(int round = 0; room.gameRunning(); round++) {
            ASSERT_LT(round, 3000) << "the game does not end";
            sent.clear();
            now += std::chrono::seconds(DurakServer::SPEEDRUN_MOVE_SECONDS + 1);
            room.tick(now);
            ASSERT_GT(countWith(popupsFor(1), "took too long"), 0) << "the server found no move, the game hangs";
        }
        EXPECT_LE(Accounts::booked.size(), 1u); // none if it was a draw
    }
}

// every other room has no such clock, ranked or casual, and also not after speedrun was switched off again
// (ranked: until somebody is about to lose, see RankedPlayerWhoDoesNotMoveLoses)
TEST_F(RoomTest, NoMoveTimerWithoutSpeedrun) {
    for(const bool ranked : {false, true}) {
        Room room("CALM", ranked);
        for(ClientID id : {1u, 2u, 3u}) room.join(id, "P" + std::to_string(id), ACCOUNT + std::to_string(id));
        speedrun(room, 1);
        speedrun(room, 2, false);
        start(room, {1u, 2u, 3u});
        ASSERT_TRUE(room.gameRunning());
        EXPECT_EQ(lastRoomUpdate(1).move_seconds, 0u);
        const auto begin = std::chrono::steady_clock::now();
        sent.clear();
        const int end = ranked ? DurakServer::RANKED_IDLE_SECONDS - DurakServer::RANKED_IDLE_WARNING_SECONDS : 2000;
        for(int seconds = 1; seconds < end; seconds += 10) room.tick(begin + std::chrono::seconds(seconds));
        EXPECT_TRUE(sent.empty()) << (ranked ? "ranked" : "casual");
    }
}

// nobody starts with a clock they did not agree to, and it can not change during a game
TEST_F(RoomTest, SpeedrunNeedsEverybodyReadyAgain) {
    Room room("AGREE", false);
    for(ClientID id : {1u, 2u}) room.join(id, "P" + std::to_string(id), "");
    ready(room, 1);
    speedrun(room, 2);
    ready(room, 2);
    EXPECT_FALSE(room.gameRunning()) << "player 1 was ready for a game without a clock";
    start(room, {1u, 2u});
    ASSERT_TRUE(room.gameRunning());
    speedrun(room, 1, false);
    EXPECT_TRUE(room.speedrun());
}

// a ranked speedrun is booked for its own rating, every other ranked game is not
TEST_F(RoomTest, RankedSpeedrunIsBookedAsSpeedrun) {
    for(const bool fast : {false, true}) {
        Accounts::booked.clear();
        Room room("RATED", true);
        for(ClientID id : {1u, 2u, 3u}) room.join(id, "P" + std::to_string(id), ACCOUNT + std::to_string(id));
        if(fast) speedrun(room, 1);
        start(room, {1u, 2u, 3u});
        ASSERT_TRUE(room.gameRunning());
        room.leave(3); // still playing: counts as the durak
        ASSERT_EQ(Accounts::booked.size(), 1u);
        EXPECT_EQ(Accounts::booked[0].speedrun, fast);
    }
}

namespace {
// a ranked game of three that just started
void startRanked(Room& room) {
    for(ClientID id : {1u, 2u, 3u}) room.join(id, "P" + std::to_string(id), ACCOUNT + std::to_string(id));
    start(room, {1u, 2u, 3u});
}
constexpr int QUIET = DurakServer::RANKED_IDLE_SECONDS - DurakServer::RANKED_IDLE_WARNING_SECONDS;
}

// nothing to see at first, then a clock for everybody, then the player who did not move is the durak
TEST_F(RoomTest, RankedPlayerWhoDoesNotMoveLoses) {
    Accounts::booked.clear();
    for(int id = 1; id <= 3; id++) Room::takeLeaveWarning(ACCOUNT + std::to_string(id)); // left over from other tests
    Room room("SLOW", true);
    startRanked(room);
    ASSERT_TRUE(room.gameRunning());
    const auto begin = std::chrono::steady_clock::now();
    const auto at = [&begin](int seconds) { return begin + std::chrono::seconds(seconds); };
    sent.clear();
    for(int seconds = 1; seconds < QUIET; seconds++) room.tick(at(seconds));
    EXPECT_TRUE(sent.empty()) << "nobody is told about the time yet";

    room.tick(at(QUIET));
    ASSERT_EQ(lastRoomUpdate(1).idle_seconds.size(), 1u) << "only the attacker has to move";
    const ClientID slow = lastRoomUpdate(1).idle_seconds.begin()->first;
    for(ClientID id : {1u, 2u, 3u}) {
        ASSERT_EQ(lastRoomUpdate(id).idle_seconds.count(slow), 1u) << "player " << id << " should see the clock";
        EXPECT_EQ(lastRoomUpdate(id).idle_seconds.at(slow), static_cast<unsigned>(DurakServer::RANKED_IDLE_WARNING_SECONDS));
    }
    sent.clear();
    room.tick(at(DurakServer::RANKED_IDLE_SECONDS - 1));
    EXPECT_TRUE(sent.empty());
    ASSERT_TRUE(room.gameRunning());

    room.tick(at(DurakServer::RANKED_IDLE_SECONDS));
    EXPECT_FALSE(room.gameRunning());
    for(ClientID id : {1u, 2u, 3u}) EXPECT_EQ(countWith(popupsFor(id), "did not move for 2 minutes"), 1) << "player " << id;
    ASSERT_EQ(Accounts::booked.size(), 1u);
    EXPECT_EQ(Accounts::booked[0].durak, ACCOUNT + std::to_string(slow));
    EXPECT_EQ(Accounts::booked[0].players.size(), 3u);
    EXPECT_FALSE(Room::takeLeaveWarning(ACCOUNT + std::to_string(slow))) << "they did not leave";
}

// a move in the last seconds is in time: the clock goes away and the next player has the whole time
TEST_F(RoomTest, RankedMoveStopsTheClock) {
    Room room("MOVE", true);
    startRanked(room);
    const auto begin = std::chrono::steady_clock::now();
    const auto at = [&begin](int seconds) { return begin + std::chrono::seconds(seconds); };
    room.tick(at(DurakServer::RANKED_IDLE_SECONDS - 1));
    ASSERT_EQ(lastRoomUpdate(1).idle_seconds.size(), 1u);
    const ClientID attacker = lastRoomUpdate(1).idle_seconds.begin()->first;
    auto event = std::make_unique<PlayCardEvent>();
    event->cards.insert(*last<CardUpdate>(attacker)->hand.begin());
    event->slot = CARDSLOT_1;
    room.handlePlayCard(attacker, std::move(event));
    EXPECT_TRUE(lastRoomUpdate(attacker).idle_seconds.empty());
    room.tick(at(QUIET - 1));
    EXPECT_TRUE(lastRoomUpdate(attacker).idle_seconds.empty());
    room.tick(at(QUIET + 1));
    ASSERT_EQ(lastRoomUpdate(1).idle_seconds.size(), 1u);
    EXPECT_NE(lastRoomUpdate(1).idle_seconds.begin()->first, attacker) << "now the defender has to move";
}

// a lost connection has its own time, and everybody was told how long: the clock does not end the game earlier
TEST_F(RoomTest, RankedOfflinePlayerHasTheReconnectTime) {
    Room room("GONE", true);
    startRanked(room);
    const auto begin = std::chrono::steady_clock::now();
    room.tick(begin + std::chrono::seconds(QUIET));
    ASSERT_EQ(lastRoomUpdate(1).idle_seconds.size(), 1u);
    const ClientID slow = lastRoomUpdate(1).idle_seconds.begin()->first;
    room.connectionLost(slow);
    sent.clear();
    room.tick(begin + std::chrono::seconds(DurakServer::RANKED_IDLE_SECONDS + 1));
    EXPECT_FALSE(room.gameRunning());
    EXPECT_EQ(countWith(popupsFor(slow == 1 ? 2 : 1), "did not come back in time"), 1);
    EXPECT_EQ(countWith(popupsFor(slow == 1 ? 2 : 1), "did not move"), 0);
}
