#pragma once

#include <string>
#include <vector>

/*
Bug reports.
Every screen of the web client has a bug button (web/js/bug-report.js). One tap takes a screenshot
of the page, the player may add a few words, and the app sends everything needed to recreate the
bug: the screenshot, its state, its last messages with this server, the last taps, the errors of the
page and its HTML. The report comes in parts (ClientBugReportEvent), msg_handler.cpp puts them
together and adds the server's view of the room: every hand of the running game and its recording
so far.

This module writes a report into the bug report folder:
  <id>.jpg          the screenshot                      public: /bug-reports/<id>.jpg
  <id>.json         what the app sent                   public: /bug-reports/<id>.json
  <id>.server.json  the server's view of the room       never served (it shows every hand)
  <id>.summary.json a few lines about it, for the inbox    never served
  <id>.issue        the address of the GitHub issue, once it is open
and opens a GitHub issue for it in a background thread (retried if GitHub can not be reached), so the
game loop never waits for the network. The issue shows the screenshot and links the report.

The GitHub token only needs "Issues: read and write" on the one repository. Without a token the
reports are only written to the folder. The folder keeps the newest MAX_REPORTS reports.

The inbox: the bug report admins (DURAK_BUG_REPORT_ADMINS, Durak Ranked usernames) see every report
in the app when they tap the bug button (listJson), and delete the ones that are fixed (remove).
*/
namespace BugReports {
    struct Config {
        std::string dir;          // the bug report folder, empty = bug reports are off
        std::string github_token; // a token that may open issues in github_repo, empty = no issues
        std::string github_repo;  // owner/name, e.g. VitoMaiocchi/DurakOnline
        std::string public_url;   // where players open the game, e.g. https://durakonline.ch (for the links)
        std::string github_api = "https://api.github.com"; // another address only for tests (a fake GitHub)
        std::vector<std::string> admins; // Durak Ranked usernames that see the inbox
    };

    constexpr std::size_t MAX_REPORTS = 300;
    constexpr int MAX_ISSUES_PER_HOUR = 20; // from all players together: GitHub must not be flooded
    constexpr std::size_t MAX_LISTED = 100;  // reports in the inbox (the newest)

    // validates the config; returns false (bug reports stay off) without a usable folder
    bool start(const Config& config);
    bool enabled();

    /**
     * @brief Writes a report and queues its issue.
     * @param id the id the app chose (32 hex characters), it names the files
     * @param client_json what the app sent: one JSON object, with the screenshot as "screenshot" (a JPEG data URL)
     * @param server_json the server's view (msg_handler.cpp), a JSON object
     * @param reporter the player's name, as the room knows it ("" outside of a room)
     * @param error why it was refused (for the player)
     */
    bool submit(const std::string& id, const std::string& client_json, const std::string& server_json,
                const std::string& reporter, std::string& error);

    // whether a signed-in player (their Durak Ranked username) sees the inbox; never for guests
    bool isAdmin(const std::string& username);
    // the inbox: a JSON array of summaries (id, time, reporter, signed_in, screen, design, window, browser,
    // url, message, room, replay, puzzle, errors, screenshot, issue), newest first
    std::string listJson();
    // deletes a report and all its files; false if there was none
    bool remove(const std::string& id);
}
