#pragma once

#include "server.hpp"

#include <string>
#include <vector>

/*
Durak Ranked accounts.

Durak Online has no user database of its own: players sign in with their Durak Ranked
account (Supabase Auth). The browser signs in directly at Durak Ranked and gets a short
lived access token (a JWT). It sends that token to this server once per session
(ClientAuthEvent). This module checks it in a background thread:

  1. GET <supabase>/auth/v1/user      Supabase validates signature + expiry and returns the user id
  2. GET <supabase>/rest/v1/profiles  the current public username of that user id

and reports the result back into the normal message queue as an AuthResultEvent, so the
game loop never blocks on the network. Passwords never reach this server, and the token
is not stored or logged; the session simply remembers "client N is user X".

Only the public (publishable / anon) key is needed. The service role key is never used here.

Ranked results: after a ranked game the server books it into the Durak Ranked Online rating
by calling the RPC record_online_game (Durak Ranked migration 202612050001). The call carries
a shared secret (DURAK_RANKED_RESULT_SECRET) that only this server and the Durak Ranked
database (as a SHA-256 hash) know. It runs in its own background thread and is retried if
Durak Ranked can not be reached; the game reference makes sure a game is booked only once.
With DURAK_RESULT_DIR a result is kept in a file (<game reference>.json: account ids, no names, no
secret) until it is booked, so a restart in between does not lose it: start() queues what is left
there. A result that Durak Ranked refuses for good (e.g. it is older than a day) becomes
<game reference>.refused and is not tried again.
*/
namespace Accounts {
    struct Config {
        std::string supabase_url; // e.g. https://abcd.supabase.co (no trailing slash)
        std::string api_key;      // the PUBLIC publishable/anon key of the Durak Ranked project
        std::string signup_url;   // where guests can create an account, e.g. https://durak-ranked.pages.dev
        std::string result_secret; // shared secret for booking ranked results, empty = results are not booked
        std::string result_dir;    // results that are not booked yet, empty = they are lost when the server stops
    };

    // one finished ranked game
    struct OnlineGame {
        std::string game_ref;             // unique id of the game, it is booked only once
        std::vector<std::string> players; // Durak Ranked user ids of everyone who started the game
        std::string durak;                // user id of the durak (the loser)
        std::string started_at;           // start of the game, ISO 8601 in UTC
        bool speedrun = false;            // counts for the Speedrun rating instead of Online and Total
    };

    // validates the config; returns false (accounts stay disabled) if it is incomplete or unsafe
    bool start(const Config& config);
    bool enabled();

    // queues a background check of the token; false if the queue is full (try again later)
    bool requestVerification(ClientID client, const std::string& access_token);

    // the JSON the web client receives as /config.json, and the origin it must be allowed to fetch from
    std::string clientConfigJson();
    std::string apiOrigin();

    bool validUsername(const std::string& name); // Durak Ranked rule: ^[A-Za-z0-9_]{3,22}$

    // true if ranked results are booked (accounts on and a valid result secret)
    bool resultsEnabled();

    // queues the booking of a ranked game (and saves it, see result_dir); false if results are off or the queue is full
    bool recordOnlineGame(const OnlineGame& game);
}
