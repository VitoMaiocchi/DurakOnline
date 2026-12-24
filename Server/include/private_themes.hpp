#pragma once

#include <string>
#include <vector>

/*
Designs (web/themes/<id>/) that only chosen players may see, e.g. because their pictures belong to
somebody else. DURAK_PRIVATE_THEMES names the designs. Chosen are the players in DURAK_PRIVATE_THEME_USERS
(their Durak Ranked usernames) and everybody whose account was made before DURAK_PRIVATE_THEME_BEFORE.

A chosen player who signs in gets a random key (AuthUpdate::theme_key). The web client keeps it as a
cookie (web/js/theme.js), because the browser itself loads the stylesheets and pictures. The network
layer sends the files of these designs only with a valid key (Network::allowPrivateThemes); everybody
else gets "404 Not Found", and the list of designs does not name them. The keys end with the server.
*/
namespace PrivateThemes {
    // accounts_before: UTC time like "2026-12-24T12:40:00Z", "" = only the usernames
    void configure(const std::vector<std::string>& themes, const std::vector<std::string>& usernames, const std::string& accounts_before);

    // the key of a signed-in player, the same one until the server stops; "" if they are not chosen
    std::string keyFor(const std::string& user_id, const std::string& username, const std::string& created_at);
}
