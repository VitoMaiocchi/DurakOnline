#pragma once

#include "replay.hpp"

#include <map>
#include <set>
#include <string>
#include <vector>

/*
Durak Online records: the most extreme things that happened in ranked games ("most trumps in hand at the
same time", "most games lost in a row"), shown in the Records tab of the web client (web/js/records-tab.js).

Only ranked games count: all players are signed in with Durak Ranked and there are no bots. At the end of
a ranked game (Room::endGame) the room hands over a copy of the recording; summarize() computes this game's
numbers from it (all hands after every move are in the recording), update() merges them into the records.

A record is held by everyone tied for it (at most MAX_HOLDERS, in the order they reached it), each with the
replay of the game that set it and the step where it happened (0 = the start of the game). A new best value
replaces the holders. Records over several games (streaks, counts) need the running numbers of each player:
they are kept per Durak Ranked user id.

Two files in the replay folder (records are off when replays are off):
  records.json         public, served as /records.json: per record the value and the holders (names, replays,
                       steps, dates). No user ids.
  records-state.json   private, never served: the same plus the user ids of the holders and the running
                       numbers of every player. The server loads it at start.
The replays of record holders are never removed by the replay cleanup (Replays::keep).
Records never break a game: errors are logged and the game ends as usual.
*/
namespace Records {
    constexpr std::size_t MAX_HOLDERS = 10;

    // the records, in the order of the Records tab (titles: web/js/records-tab.js)
    inline const std::vector<std::string> IDS = {
        "trumps_at_once",  // most trumps in hand at the same time            (step: that moment)
        "distinct_trumps", // most different trumps held in one game (of 13)  (step: when the last new one came)
        "durak_trumps",    // lost with the most trumps in hand               (step: the end)
        "most_cards",      // most cards in hand at once                      (step: that moment)
        "most_cards_kept", // most cards in hand at once, and not the Durak   (step: that moment)
        "pick_ups",        // most pick-ups in one game                       (step: the start)
        "reflects",        // most reflects (pass on) in one game             (step: the start)
        "endgame",         // longest endgame between 2 players, in moves     (step: where the endgame starts)
        "comeback",        // most cards behind in the endgame, not the Durak (step: the moment of the biggest gap)
        "win_streak",      // most games won in a row (won = not the Durak)   (step: the end of the game that reached it)
        "loss_streak",     // most games lost in a row                        (step: the end)
        "zero_trump_wins", // most games won without ever holding a trump     (step: the start)
        "one_trump_wins",  // most games won holding at most 1 trump          (step: the start)
    };

    // one player's numbers in one game
    struct PlayerGame {
        int distinct_trumps = 0, distinct_step = 0; // different trumps held, the step the last new one came
        int trumps_at_once = 0, at_once_step = 0;   // most trumps in the hand at once, the first step with that
        int pick_ups = 0;
        int reflects = 0;
        int end_trumps = 0;                         // trumps in the hand at the end
        int most_cards = 0, most_cards_step = 0;    // most cards in the hand at once, the first step with that
        int behind = 0, behind_step = 0;            // in the endgame: most cards more than the other player, and when
    };
    struct GameSummary {
        std::map<ClientID, PlayerGame> players;
        int last_step = 0;
        int endgame_moves = 0;                  // moves from the start of the endgame to the end (0: none)
        int endgame_step = 0;                   // the first step with an empty deck and exactly 2 players with cards
        std::set<ClientID> endgame_players;
    };

    /** @brief This game's numbers, from its recording. */
    GameSummary summarize(const Replays::Recording& recording);

    struct Holder {
        std::string account; // Durak Ranked user id (only in the private file)
        std::string name;
        std::string replay;
        int step = 0;
        std::string date;    // YYYY-MM-DD
    };
    struct Record {
        int value = 0;
        std::vector<Holder> holders;
    };
    struct PlayerState {
        int win_streak = 0, loss_streak = 0;   // the running streaks (one of them is 0)
        int zero_trump_wins = 0, one_trump_wins = 0;
    };

    /**
     * @brief Loads the records from the folder (the replay folder), and writes the public file. Empty = off.
     * @return false if records are off
     */
    bool configure(const std::string& dir);
    bool enabled();

    /**
     * @brief Merges a finished ranked game into the records and saves them.
     * @param replay the replay id of the game
     * @param durak the Durak, 0 for a draw (a draw counts for neither streak)
     * @param accounts every player who started the game -> Durak Ranked user id (players without one are skipped)
     * @param date YYYY-MM-DD, "" for today (UTC)
     */
    void update(const Replays::Recording& recording, const std::string& replay, ClientID durak,
                const std::map<ClientID, std::string>& accounts, const std::string& date = "");

    /** @brief The current records (empty Record = nobody holds it yet). */
    const std::map<std::string, Record>& all();
    /** @brief The running numbers of a player, nullptr if they never played a ranked game since records began. */
    const PlayerState* player(const std::string& account);
    /** @brief The JSON of the public file. */
    std::string publicJson();
}
