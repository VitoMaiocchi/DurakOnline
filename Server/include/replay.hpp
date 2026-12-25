#pragma once

#include "game.hpp"

#include <array>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

/*
Game recordings ("replays"). A Recorder belongs to a Room and records the game that is running
there: after every move it takes a snapshot of everything on the table (all hands, the middle, the
deck, the roles, who pressed Done, whether the defender picked up). A move that changed nothing
(an illegal move) is not recorded. When the game ends, the whole recording is written as one JSON
file named after a random id; the players get that id and can watch the replay in the web client.
While the game runs, watchers and players who are out get the recording so far (live(), for their
live analysis, see Room::syncLiveAnalysis); the id is fixed when the game starts for that reason.

The id is the only key: 128 random bits, so nobody can guess the replays of other people. A
replay holds the player names and all cards, never account ids.

Files are kept for KEEP_DAYS days and at most MAX_FILES are kept (the oldest go first), so the
disk can never fill up. Replays that hold a record (records.hpp) are kept for ever. Recording is off when no directory is configured (DURAK_REPLAY_DIR).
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

    /** @brief One step of a recording, as far as the records need it (Server/src/records.cpp). */
    struct Frame {
        ClientID by = 0;
        std::string move;                                // the move type, as in Move
        std::map<ClientID, std::vector<unsigned>> hands; // every hand after the move (cards as Card::toInt)
        unsigned deck = 0;                               // cards left in the deck
    };
    /** @brief A copy of a whole recording: step i is step i of the replay file. */
    struct Recording {
        unsigned trump_suit = 0;
        std::map<ClientID, std::string> names;
        std::vector<Frame> steps;
    };

    /**
     * @brief Replays that are never removed by the cleanup (they hold a record, see records.hpp).
     * Replaces the previous list.
     */
    void keep(const std::set<std::string>& ids);

    class Recorder {
    public:
        /**
         * @brief Starts recording a new game (the players in seating order, as the game uses them).
         * @param id the replay id to use (32 hex characters): a ranked game uses its game_ref, so that
         *           the Durak Ranked game history can link to it; "" for a new random id. The id is
         *           fixed now (not at the end), so the live analysis of watchers can be kept under
         *           the id the replay will have.
         */
        void start(Game& game, const std::map<ClientID, std::string>& names, bool ranked, const std::string& id = "");

        /** @brief Records the state after a move, if it changed anything (or always, with force). */
        void record(Game& game, ClientID by, const Move& move, bool force = false);

        /**
         * @brief Writes the recording of the finished game.
         * @param durak the durak, 0 for a draw
         * @return the replay id, or "" if nothing was written
         */
        std::string finish(ClientID durak);

        /** @brief Whether a game is being recorded right now. */
        bool active() const { return active_; }
        /** @brief The id the replay of the running game will have ("" when nothing is recorded). */
        const std::string& id() const { return id_; }
        /** @brief How many steps are recorded so far (the deal is the first). */
        std::size_t size() const { return steps_.size(); }

        /**
         * @brief The running game so far, for the live analysis of watchers (Room::syncLiveAnalysis):
         * the same JSON as the replay file, without the end (no ended_at, no durak), with the steps
         * from `from` on and "from": the number of the first step in the list.
         */
        std::string live(std::size_t from) const;

        /** @brief A copy of the running game's recording (for the records; take it before finish). */
        Recording recording() const;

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
        // the JSON of the replay file: the head (everything before "durak") and the steps from `from` on
        template<typename Writer> void writeHead(Writer& w, bool finished) const;
        template<typename Writer> void writeSteps(Writer& w, std::size_t from) const;

        bool active_ = false;
        std::string id_;
        bool ranked_ = false;
        std::string started_at_;
        std::map<ClientID, std::string> names_;
        unsigned deck_size_ = 52;
        unsigned trump_card_ = 0;
        unsigned trump_suit_ = 0;
        std::vector<Step> steps_;
    };
}
