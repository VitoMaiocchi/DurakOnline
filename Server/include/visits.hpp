#pragma once

#include <string>

/*
Counts, per link and day, how many new visitors came and how many of them finished a first game, to see
which advert or post brings players: https://durakonline.ch/?src=search-ads counts for "search-ads",
a visit without ?src= for "direct".

The browser remembers that it was counted (web/js/visits.js) and says so once. Only the numbers are
kept, in DURAK_STATS_DIR/visits.json: no addresses, names or ids. The bug report admins see them in the
app below the bug button. The numbers come from the browsers, so they can be faked: they are for
comparing links, not for paying anybody.
*/
namespace Visits {
    constexpr std::size_t MAX_SOURCES = 100; // links per day, any more count as "other"
    constexpr std::size_t MAX_DAYS = 800;    // older days are dropped

    // returns false (nothing is counted) without a usable folder
    bool start(const std::string& dir);

    // a link name: 1..32 characters a-z 0-9 - _
    bool validSource(const std::string& source);

    // today in UTC unless a day (YYYY-MM-DD) is given
    void countVisitor(const std::string& source, const std::string& day = "");
    void countFirstGame(const std::string& source, const std::string& day = "");

    // { "2026-12-24": { "search-ads": { "visitors": 12, "first_games": 3 }, ... }, ... }
    std::string json();
}
