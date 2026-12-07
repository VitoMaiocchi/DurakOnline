#pragma once

#include <string>
#include <vector>

/*
The bot arena: signed-in players upload their own Durak bots (one C++ or JavaScript file each). The game
server only stores them; it never runs them. The tournament service (arena/, its own container
without network) reads the bots, lets them play and writes a leaderboard and a report per bot.

Folders (both Docker volumes):
  bots dir   <id>/bot.cpp (or bot.js) and <id>/meta.json   written here: { id, name, owner_id, owner_name, uploaded_at }
             C++ bots are compiled to WebAssembly by the arena (arena/compile-cpp.mjs)
  arena dir  leaderboard.json                  written by the arena, served as /arena/leaderboard.json
             reports/<id>.json                 written by the arena, sent only to the owner of the bot

The code of a bot is secret: it is never sent to anybody, not even back to its owner. A bot id is
16 random hex characters. Uploading is off when no bots dir is configured (DURAK_BOTS_DIR).
*/
namespace Bots {
    constexpr std::size_t MAX_BOTS_PER_OWNER = 3;
    constexpr std::size_t MAX_BOTS = 500;      // all owners together
    constexpr std::size_t MAX_NAME_CHARS = 24;

    struct Bot {
        std::string id;
        std::string name;
        std::string owner_id;
        std::string owner_name;
        std::string uploaded_at;
    };

    /** @brief Sets the folders. Empty bots dir = the arena is off. @return false if it can not be used */
    bool configure(const std::string& bots_dir, const std::string& arena_dir);
    bool enabled();

    /** @brief The bots of one Durak Ranked account, oldest first. */
    std::vector<Bot> ofOwner(const std::string& owner_id);

    /**
     * @brief Stores a bot. A bot of the same owner with the same name is replaced.
     * @param error set to a message for the player when the upload is refused
     * @return true if it was stored
     */
    bool upload(const std::string& owner_id, const std::string& owner_name, const std::string& name,
                const std::string& code, std::string& error);

    /** @brief Deletes a bot of this owner. @return false if there is no such bot */
    bool remove(const std::string& owner_id, const std::string& name);

    /** @brief The arena's report of a bot (JSON text), or "" if there is none yet. */
    std::string report(const std::string& bot_id);

    /** @brief A valid bot name: 1..MAX_NAME_CHARS of A-Z a-z 0-9 space _ - . (no space at the ends) */
    bool validName(const std::string& name);
}
