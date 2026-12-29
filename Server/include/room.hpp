#pragma once

#include "server.hpp"
#include "game.hpp"
#include "replay.hpp"

#include <chrono>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

/*
A Room is one table: a lobby with up to MAX_PLAYERS players that can play one
game at a time. It owns everything that used to be global in the server
(clients, ready clients, names, the current game), so many groups can play on
the same server at once. Rooms are identified by a random invite code.
An open room is also listed on the home screen of every player who is not in a room, so
strangers can join it; other rooms can only be joined with the invite code.

A room is either casual (guests welcome) or ranked: only players signed in with a
Durak Ranked account can join a ranked room (checked in msg_handler.cpp). A finished
ranked game is booked into the Durak Ranked Online rating. Leaving a ranked game while
still holding cards counts as a loss: the game ends and the player who left is the durak.
A player who only lost the connection has RANKED_RECONNECT_SECONDS to come back (like on
chess sites); after that the same rule applies. Next time they come back or sign in, they
get a warning that leaving ranked games can get them banned.

Bots: in a casual room the players can fill free seats with bots of the server (Room::edit). A bot
is a player without a connection: always ready, never offline, and it makes one move per second
(tick) with a few rules of thumb (like the example bot "Simple" of the bot arena). It plays its
moves through the same game functions as the players; a move the game does not accept changes
nothing and its messages are never sent (Network::holdMessages). A ranked room can be switched to
casual in the lobby (and back to ranked while all players are signed in and there are no bots).
In a casual room the players can also choose the deck: 52 cards or 36 (6 up to Ace, 2 to 5 players).

Speedrun: a room (casual or ranked) can be switched to it in the lobby. Then there are only
SPEEDRUN_MOVE_SECONDS for every move, on a clock that everybody sees. When the time is up, the server makes
the smallest move for everybody the game waits for (pick up, Done, or attack with the cheapest card).
That is no loss, and they can play on at any time. Ranked speedruns have their own rating at Durak Ranked and
do not count for Online or Total.

Ranked games that are no speedrun: a player who makes no move for RANKED_IDLE_SECONDS while the game waits for
them loses it (they are the durak), so nobody can block a game by walking away. Everybody sees a clock for the
last RANKED_IDLE_WARNING_SECONDS only. Casual rooms without speedrun have no time limit.
When the last real player leaves, the bots leave too and the room closes. A player who is alone with bots and loses
the connection has BOT_ROOM_RECONNECT_SECONDS to come back (abandonedBy), nobody else waits for them.

The game logic (Game/Battle/CardManager) is unchanged; it addresses players by
ClientID, which the networking layer keeps stable across reconnects.

Every move from a client goes through validatePlayCard() first. The game logic
assumes that played cards exist and are in the player's hand (it asserts), so
without this gate a single crafted message could crash the whole server.
*/
class Room {
public:
    Room(std::string code, bool ranked, bool open = false, bool tutorial = false);

    const std::string& code() const { return code_; }
    bool ranked() const { return ranked_; }
    bool open() const { return open_; } // listed on everybody's home screen, anyone can join
    bool tutorial() const { return tutorial_; } // "Learn to play" (see below)
    std::vector<std::string> playerNames() const; // in seating order
    std::string playerName(ClientID client) const; // "" if the client is not in the room
    bool hasAccount(const std::string& user_id) const;
    ClientID clientOfAccount(const std::string& user_id) const; // 0 if the account is not in the room
    bool isOffline(ClientID client) const { return offline_.count(client) > 0; }
    bool isEmpty() const { return players_.empty(); }
    bool isFull() const { return players_.size() >= maxPlayers(); }
    std::size_t maxPlayers() const { return deck_size_ == DurakServer::SMALL_DECK_SIZE ? DurakServer::MAX_PLAYERS_SMALL_DECK : DurakServer::MAX_PLAYERS; }
    unsigned deckSize() const { return deck_size_; }
    bool speedrun() const { return speedrun_; }
    std::size_t minPlayers() const { return ranked_ ? DurakServer::MIN_PLAYERS_RANKED : DurakServer::MIN_PLAYERS; }
    bool gameRunning() const { return game_ != nullptr; }
    bool everyoneOffline() const { return !players_.empty() && offline_.size() >= players_.size() - bots_.size(); }
    /**
     * @brief The only real player of a room with bots, once they have been offline for BOT_ROOM_RECONNECT_SECONDS.
     * The time starts when they are alone with the bots: with another real player in the room it does not run.
     * Called once per second (msg_handler.cpp ends their session, which closes the room).
     * @param now the current time
     * @return 0 while the room is still in use
     */
    ClientID abandonedBy(std::chrono::steady_clock::time_point now);
    bool isBot(ClientID client) const { return bots_.count(client) > 0; }
    bool isWatching(ClientID client) const { return watchers_.count(client) > 0; }
    void announce(const std::string& text) { broadcastPopup(text); } // a notice for everybody in the room

    /**
     * @brief Text of the warning for players who left a ranked game (it counted as a loss).
     */
    static constexpr const char* LEAVE_WARNING =
        "You left a ranked game, so it counted as a loss. Players who keep leaving ranked games can be banned.";

    /**
     * @brief Returns true once if this account left a ranked game and was not warned yet.
     * @param user_id Durak Ranked user id
     */
    static bool takeLeaveWarning(const std::string& user_id);

    void join(ClientID client, const std::string& name, const std::string& user_id); // user_id empty = guest
    void leave(ClientID client);          // the player is gone for good (left or reconnect grace expired)
    void connectionLost(ClientID client); // the socket dropped, the player may come back
    void reconnected(ClientID client);    // the player is back, resend everything

    /**
     * @brief Called once per second: ends ranked games of players who did not come back or did not move in time,
     * moves the bots and whoever takes too long in a speedrun.
     * @param now the current time
     */
    void tick(std::chrono::steady_clock::time_point now);

    void handleAction(ClientID client, const ClientActionEvent& event);
    void edit(ClientID client, const ClientRoomEditEvent& event); // add / remove a bot, casual / ranked, deck, speedrun (lobby only)
    // text is already checked (msg_handler.cpp). quiet: only for the people who are not playing (any more)
    void chat(ClientID client, const std::string& text, bool quiet = false, const std::string& reaction = "");
    void handlePlayCard(ClientID client, std::unique_ptr<Message> message);

    // the room as the server sees it, for a bug report (bug_reports.hpp): the players, and the running
    // game's recording so far with every hand, so it is never made public
    std::string bugReportJson() const;

private:
    std::string code_;
    bool ranked_;
    unsigned deck_size_ = DurakServer::DECK_SIZE; // 36 only in casual rooms: the rating is for 52 cards
    bool open_;
    // "Learn to play": the first player gets TUTORIAL_BOTS bots and the game starts right away. The bots
    // wait TUTORIAL_BOT_SECONDS between their moves, so a new player can follow (and read the hints that
    // their app shows). Otherwise a normal casual room: Play again, Leave, adding a friend all work.
    bool tutorial_ = false;
    int bot_pause_ = 0; // ticks until the bots of a tutorial move again
    void startTutorial(ClientID learner);
    std::map<ClientID, Player> players_;
    std::set<ClientID> ready_;
    std::set<ClientID> offline_;
    std::set<ClientID> bots_; // players that are bots (see the top)
    std::optional<std::chrono::steady_clock::time_point> abandoned_since_; // see abandonedBy
    // joined while a game was running: they see it (all hands too) and play from the next game on
    std::set<ClientID> watchers_;
    // ranked: the players who show their hand to watchers and to players who are out (default: hidden,
    // a watcher could tell a player what the others hold); in casual games every hand is shown
    std::set<ClientID> show_cards_;
    void syncWatchers();
    void setShowCards(ClientID client, bool show);
    std::unique_ptr<Game> game_;
    Replays::Recorder recorder_; // records the running game (see replay.hpp)
    // records a move (if it changed anything) and sends it to the live analysis
    void recordMove(ClientID by, const Replays::Move& move, bool force = false);

    // Live analysis: watchers and players who are out get the running game so far (the recording),
    // so their browser can analyse it while it goes on. Only while they may see every hand: in
    // casual rooms always, in ranked rooms while every player still in the game shows their hand
    // (otherwise they are told it is paused, and by whom).
    std::map<ClientID, std::size_t> live_sent_; // viewer -> how many steps they have
    std::set<ClientID> live_paused_;            // viewers who were told it is paused
    std::vector<ClientID> live_hiding_;         // ... and by whom
    bool live_watched_ = false;                 // somebody got the live analysis in this game (players see a notice)
    std::set<ClientID> liveViewers() const;
    std::vector<ClientID> liveHiding() const;   // ranked: players still in the game who hide their hand
    void syncLiveAnalysis();                    // sends every viewer what they do not have yet
    void resetLiveAnalysis();

    // the durak of the last game, shown on the game over screens (also when they already left)
    ClientID last_durak_ = 0;
    // who starts: in a rematch with exactly the same players (and so the same seating) the player after
    // the last durak attacks first, otherwise the lowest trump does (see firstAttacker() in room.cpp)
    std::set<ClientID> current_lineup_;    // players of the running game
    // games in a row in this room: positive = without losing (a draw counts), negative = lost (the Durak).
    // Sent with the player update, for the fun facts at the end of a game (web/js/fun-facts.js)
    std::map<ClientID, int> streaks_;
    std::set<ClientID> rematch_lineup_;    // players of the last finished game
    ClientID rematch_durak_ = 0;           // its durak (0 = draw or no game yet)
    std::string last_durak_name_;

    // the current ranked game, for booking its result
    std::string game_ref_;
    std::string game_started_at_;
    std::map<ClientID, std::string> game_accounts_; // every player who started the game -> Durak Ranked user id
    // ranked game: players who lost the connection -> when they lose the game if they are not back
    std::map<ClientID, std::chrono::steady_clock::time_point> return_deadline_;

    // speedrun: the time for the next move (see the top). It starts again whenever the game changes
    bool speedrun_ = false;
    std::string move_state_; // the game (gameFingerprint) when the time started, empty = no clock runs
    std::chrono::steady_clock::time_point move_deadline_;
    void restartMoveTimer(std::chrono::steady_clock::time_point now); // if the game changed: everybody gets the new time
    void checkMoveTimer(std::chrono::steady_clock::time_point now);
    std::set<ClientID> waitingFor() const; // the players who have to do something before the game can go on
    bool moveFor(ClientID client);         // the smallest move for them, true if the game took it

    // ranked, no speedrun: when each player the game waits for loses if they do not move (see the top). The time
    // starts again when the table changes, but not when another player only presses Done
    struct IdleClock {
        std::chrono::steady_clock::time_point deadline;
        bool extended = false; // got a little more time after a lost connection, only once per move
    };
    std::map<ClientID, IdleClock> idle_clocks_;
    std::string idle_table_; // the game (tableFingerprint) when the clocks started
    std::map<ClientID, std::chrono::steady_clock::time_point> idle_warned_; // whose clock everybody sees
    void updateIdleClocks(std::chrono::steady_clock::time_point now);
    void checkIdlePlayers(std::chrono::steady_clock::time_point now);
    void clearIdleClocks();

    // Ending the game together: when every player of the game who is here agrees within
    // STOP_VOTE_SECONDS, the game ends without a result (nobody is the durak, no Elo, no replay), e.g. to
    // start again with someone who is waiting. One "no" or the time running out and the game goes on.
    std::set<ClientID> stop_votes_; // who agreed (empty = no vote running)
    std::chrono::steady_clock::time_point stop_deadline_;
    std::chrono::steady_clock::time_point stop_blocked_until_; // after a failed vote, a short pause
    std::set<ClientID> stopVoters() const;
    void voteStop(ClientID client, bool yes);
    void checkStopVote(std::chrono::steady_clock::time_point now);
    void clearStopVote();
    void broadcastRoomUpdate();

    // New cards: a player who was dealt RESHUFFLE_SUIT_CARDS or more cards of one suit may ask for a new deal
    // (new hands, new trump). Only then the game waits with its first move, until they answered or the
    // time is up: otherwise the first attacker could play before they can ask. The recording starts after the
    // wait (beginPlay), so a deal that was thrown away is in no replay and no statistic.
    std::set<ClientID> reshuffle_pending_; // who may still ask (empty = no wait, the game runs)
    std::chrono::steady_clock::time_point reshuffle_deadline_;
    void deal();      // (re)starts the game with new cards, then waits or begins
    void beginPlay(); // the first move may be played
    void answerReshuffle(ClientID client, bool reshuffle);
    bool waitsForReshuffle(ClientID client); // true (and they are told) while nobody may play yet

    template<typename M> void sendTo(ClientID client, const M& message) {
        Network::sendMessage(std::make_unique<M>(message), client);
    }
    template<typename M> void broadcast(const M& message) {
        for(const auto& entry : players_) sendTo(entry.first, message);
    }
    void popup(ClientID client, const std::string& text);
    void broadcastPopup(const std::string& text);

    void sendRoomUpdate(ClientID client);
    void broadcastPlayerUpdate();
    void broadcastReadyUpdate();
    void broadcastConnectionUpdate();

    void tryStartGame();
    ClientID firstAttacker(const std::set<ClientID>& players) const;
    void endGame(ClientID durak);
    void recordRankedResult(ClientID durak);
    bool stillInGame(ClientID client) const;
    void forfeit(ClientID client, const std::string& name, const std::string& user_id, bool left = true);
    void backToLobby();
    void checkGameStillPlayable();
    void endGameIfOver();

    bool validatePlayCard(ClientID client, const PlayCardEvent& event);

    // bots (room.cpp)
    void addBot(ClientID by);
    void removeBot(ClientID by, ClientID bot);
    void setRanked(ClientID by, bool ranked);
    void setOpen(ClientID by, bool open);
    void setDeck(ClientID by, unsigned deck_size);
    void setSpeedrun(ClientID by, bool speedrun);
    void readyBots() { ready_.insert(bots_.begin(), bots_.end()); }
    void playBots();
    bool botMove(ClientID bot);
    bool tryBotCard(ClientID bot, const Card& card, CardSlot slot);
    bool tryBotAction(ClientID bot, ClientAction action);
    std::string tableFingerprint(); // the hands, the table, the deck and the roles
    std::string gameFingerprint();  // ... and who pressed Done
};
