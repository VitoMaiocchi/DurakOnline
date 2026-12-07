#pragma once

#include "game.hpp"

#include <array>
#include <map>
#include <optional>
#include <string>
#include <vector>

/*
Game recordings ("replays"). A Recorder belongs to a Room and records the game that is running
there: after every move it takes a snapshot of everything on the table (all hands, the middle, the
deck, the roles, who pressed Done, whether the defender picked up). A move that changed nothing
(an illegal move) is not recorded. When the game ends, the whole recording is written as one JSON
file named after a random id; the players get that id and can watch the replay in the web client.

The id is the only key: 128 random bits, so nobody can guess the replays of other people. A
replay holds the player names and all cards, never account ids.

Files are kept for KEEP_DAYS days and at most MAX_FILES are kept (the oldest go first), so the
disk can never fill up. Recording is off when no directory is configured (DURAK_REPLAY_DIR).
*/
namespace Replays {
    constexpr int KEEP_DAYS = 120;
    constexpr std::size_t MAX_FILES = 20000; // about 1 GB at most

    /**
     * @brief Sets the folder for the recordings and removes old ones. Empty = recording is off.
     * @return false if the folder can not be used (recording stays off)
     */
    bool configure(const std::string& dir);
    bool enabled();

    /** @brief A valid replay id: 32 lowercase hex characters. */
    bool validId(const std::string& id);

    struct Move {
        std::string type;          // deal, play, ok, pick_up, pass_on, leave, forfeit
        std::vector<unsigned> cards; // play: the cards (as Card::toInt)
        int slot = -1;             // play: the slot (0-5 attack, 6-11 defence)
    };

    class Recorder {
    public:
        /** @brief Starts recording a new game (the players in seating order, as the game uses them). */
        void start(Game& game, const std::map<ClientID, std::string>& names, bool ranked);

        /** @brief Records the state after a move, if it changed anything (or always, with force). */
        void record(Game& game, ClientID by, const Move& move, bool force = false);

        /**
         * @brief Writes the recording of the finished game.
         * @param durak the durak, 0 for a draw
         * @param id the replay id to use (32 hex characters): a ranked game uses its game_ref, so that
         *           the Durak Ranked game history can link to it; "" for a new random id
         * @return the replay id, or "" if nothing was written
         */
        std::string finish(ClientID durak, const std::string& id = "");

        /** @brief Forgets the game without writing it (it was cancelled). */
        void discard();

    private:
        struct Snapshot {
            std::map<ClientID, std::vector<unsigned>> hands;
            std::array<int, 12> middle{};
            unsigned deck = 0;
            std::map<ClientID, int> roles;
            bool picked_up = false;
            std::vector<ClientID> done;
            bool operator==(const Snapshot& other) const;
        };
        struct Step {
            ClientID by = 0;
            Move move;
            Snapshot state;
        };

        static Snapshot snapshot(Game& game);

        bool active_ = false;
        bool ranked_ = false;
        std::string started_at_;
        std::map<ClientID, std::string> names_;
        unsigned trump_card_ = 0;
        unsigned trump_suit_ = 0;
        std::vector<Step> steps_;
    };
}
