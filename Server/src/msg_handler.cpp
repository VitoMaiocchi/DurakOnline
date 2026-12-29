#include "../include/server.hpp"
#include "../include/room.hpp"
#include "../include/accounts.hpp"
#include "../include/private_themes.hpp"
#include "../include/bots.hpp"
#include "../include/bug_reports.hpp"
#include "../include/visits.hpp"

#include <Networking/secure_random.hpp>
#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>

#include <cctype>
#include <chrono>

/*
Message handler: routes every incoming message to the room of the client.
Joining (creating) rooms and validating names happens here, everything else
is handled by the Room (room.cpp).

Invites: a signed-in player in a room can invite a Durak Ranked friend (ClientInviteEvent). The
server sends the invite to every session of that account that is signed in and not in a room.
The server does not know who is friends with whom; the invited player's web client checks the
friendship with its own Durak Ranked sign-in and ignores invites from anyone else. The answer to
the sender is the same whether the friend is online or not, so invites can not be used to find
out who is online.

Open rooms: whoever creates a room can make it open (ClientConnectEvent.open). Players who are not
in a room can ask for the list of open rooms (ClientRoomListRequest); it only contains open rooms
that are waiting in the lobby and have a free seat, and it is limited per session like the invites.
All other rooms stay unlisted: only the invite code gets you in.

Chat: players in a room can send short messages (ClientChatEvent) that everyone in the room sees as
speech bubbles. During a game a message can be quiet: only the watchers and the players who are out see
it, so they can talk without disturbing (or helping) the players. The text is checked like names (valid UTF-8, no control or text direction characters,
1..MAX_CHAT_CHARS characters), the number of messages per session is limited, and chat is never logged.

Bot arena: signed-in players upload their own bots (ClientBotUploadEvent, at most a few per account)
and get the list of their own bots with the arena's reports (BotListUpdate). The bots are only
stored here (bots.cpp); the arena service runs them. Nobody can download the code of a bot.

Friends online: a signed-in web client sends the user ids of its Durak Ranked friends
(ClientPresenceEvent, from its own friend list). Player A sees whether B is online, waiting in a
room or playing (PresenceUpdate) only if A lists B and B's own client lists A: the server does not
know who is friends with whom, but B's client only lists B's real friends, so a stranger can not
find out whether B is online. Updates are sent when something changes (checked every few seconds).

Bug reports: the bug button of the web client sends a report in parts (ClientBugReportEvent), in order.
They are put together here (a few per session, and a limit on what all sessions together may keep
waiting) and handed to bug_reports.cpp with the server's view of the room. The bug report admins
(signed in, DURAK_BUG_REPORT_ADMINS) get the inbox when they ask (ClientBugReportListRequest), again
after every new report, and delete reports (ClientBugReportDeleteEvent); everybody else gets no answer.

Accounts: a session can sign in with a Durak Ranked account (ClientAuthEvent). The token
is checked in the background (accounts.cpp); once the AuthResultEvent comes back the
session plays under its Durak Ranked username. Guests can play casual rooms only.
Signing in or out is only possible outside of a room, so a player's identity never
changes in the middle of a game.
*/

namespace {
    // no 0/O and 1/I/L so codes can be read out loud and typed without mistakes
    const std::string ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    constexpr size_t ROOM_CODE_LENGTH = 6;

    std::map<std::string, std::unique_ptr<Room>> rooms;
    std::map<std::string, std::string> room_address; // room code -> address of whoever created it (MAX_ROOMS_PER_ADDRESS)
    std::map<ClientID, Room*> client_room;
    std::map<ClientID, int> failed_joins;

    struct Account {
        std::string user_id;
        std::string username;
        std::string created_at; // of the account, see AuthResultEvent
    };
    std::map<ClientID, Account> accounts;   // signed-in sessions
    std::set<ClientID> visits_counted, first_games_counted; // at most one of each per session (visits.hpp)
    std::set<ClientID> auth_pending;        // a token check is running for these sessions

    // sign-in attempts per session: at most AUTH_ATTEMPTS per AUTH_WINDOW
    constexpr int AUTH_ATTEMPTS = 5;
    constexpr std::chrono::seconds AUTH_WINDOW{60};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> auth_attempts;

    // room invites per session: at most INVITES per INVITE_WINDOW
    constexpr int INVITES = 10;
    constexpr std::chrono::seconds INVITE_WINDOW{60};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> invite_attempts;

    // open room lists per session: the home screen asks every few seconds, this leaves room for that
    constexpr int ROOM_LISTS = 30;
    constexpr std::chrono::seconds ROOM_LIST_WINDOW{60};
    constexpr size_t MAX_LISTED_ROOMS = 50;
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> room_list_attempts;

    // chat messages per session: at most CHATS per CHAT_WINDOW
    constexpr int CHATS = 5;
    constexpr std::chrono::seconds CHAT_WINDOW{10};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> chat_attempts;

    // bot arena: uploads (and deletes) and list requests per session
    constexpr int BOT_UPLOADS = 10;
    constexpr std::chrono::seconds BOT_UPLOAD_WINDOW{600};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> bot_upload_attempts;
    constexpr int BOT_LISTS = 30;
    constexpr std::chrono::seconds BOT_LIST_WINDOW{60};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> bot_list_attempts;

    // bug reports (see the top): the parts of the report each session is sending, and what they take together
    constexpr int BUG_REPORTS = 3;
    constexpr std::chrono::seconds BUG_REPORT_WINDOW{600};
    constexpr size_t MAX_BUG_REPORT_BYTES_WAITING = 8 * 1024 * 1024; // the server has 256 MB in all
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> bug_report_attempts;
    struct BugReportParts {
        std::string id;
        unsigned parts = 0;
        unsigned received = 0;
        std::string data;
    };
    std::map<ClientID, BugReportParts> bug_report_parts;
    constexpr int BUG_REPORT_LISTS = 30; // inbox requests and deletes of an admin
    constexpr std::chrono::seconds BUG_REPORT_LIST_WINDOW{60};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> bug_report_list_attempts;
    size_t bug_report_bytes = 0;

    void dropBugReportParts(ClientID client) {
        auto it = bug_report_parts.find(client);
        if(it == bug_report_parts.end()) return;
        bug_report_bytes -= it->second.data.size();
        bug_report_parts.erase(it);
    }

    // friends online (see the top): the friends each signed-in session listed, the sessions that lost
    // their connection (they count as offline), and the last update sent to each session
    std::map<ClientID, std::set<std::string>> presence_friends;
    std::set<ClientID> connection_lost;
    std::map<ClientID, std::string> presence_sent;
    constexpr int PRESENCE_EVENTS = 10;
    constexpr std::chrono::seconds PRESENCE_WINDOW{60};
    std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>> presence_attempts;
    constexpr int PRESENCE_EVERY_TICKS = 3; // timer ticks (seconds) between checks for changes
    int presence_ticks = 0;

    void popup(ClientID client, const std::string& text) {
        PopupNotify message;
        message.message = text;
        Network::sendMessage(std::make_unique<PopupNotify>(message), client);
    }

    // limits how often a session can guess room codes
    void rejectJoin(ClientID client, const std::string& reason) {
        popup(client, reason);
        if(++failed_joins[client] >= DurakServer::MAX_FAILED_JOINS) {
            std::cerr << "client " << client << " closed after too many failed joins" << std::endl;
            failed_joins.erase(client);
            Network::closeClient(client);
        }
    }

    std::string normaliseRoomCode(const std::string& input) {
        std::string code;
        for(unsigned char c : input) {
            if(c == ' ' || c == '-') continue;
            code.push_back(static_cast<char>(std::toupper(c)));
        }
        return code;
    }

    // decodes one UTF-8 code point, returns false on invalid / overlong encodings
    bool nextCodePoint(const std::string& s, size_t& i, uint32_t& cp) {
        const unsigned char c = s[i];
        size_t len;
        if(c < 0x80) { cp = c; len = 1; }
        else if((c & 0xE0) == 0xC0) { cp = c & 0x1F; len = 2; }
        else if((c & 0xF0) == 0xE0) { cp = c & 0x0F; len = 3; }
        else if((c & 0xF8) == 0xF0) { cp = c & 0x07; len = 4; }
        else return false;
        if(i + len > s.size()) return false;
        for(size_t k = 1; k < len; ++k) {
            const unsigned char cc = s[i + k];
            if((cc & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (cc & 0x3F);
        }
        static const uint32_t min_value[] = {0, 0, 0x80, 0x800, 0x10000};
        if(cp < min_value[len] || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
        i += len;
        return true;
    }

    // a reaction id (web/js/app.js REACTIONS): 1..MAX_REACTION_BYTES of a-z, 0-9 and _. The clients
    // only show the ids they know, so new reactions need no server change.
    bool validReaction(const std::string& id) {
        if(id.empty() || id.size() > MAX_REACTION_BYTES) return false;
        for(char c : id) {
            if(!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
        }
        return true;
    }

    // names and chat are shown to other players: valid UTF-8, 1..max_chars characters, no control or
    // text direction characters (those can be used to fake other players' names)
    bool sanitiseText(const std::string& input, std::string& name, size_t max_chars) {
        const size_t begin = input.find_first_not_of(" \t");
        if(begin == std::string::npos) return false;
        const size_t end = input.find_last_not_of(" \t");
        name = input.substr(begin, end - begin + 1);

        size_t chars = 0;
        for(size_t i = 0; i < name.size();) {
            uint32_t cp;
            if(!nextCodePoint(name, i, cp)) return false;
            if(cp < 0x20 || (cp >= 0x7F && cp <= 0x9F)) return false;               // control characters
            if((cp >= 0x200B && cp <= 0x200F) || (cp >= 0x202A && cp <= 0x202E) ||
               (cp >= 0x2066 && cp <= 0x2069) || cp == 0xFEFF) return false;         // zero width / bidi overrides
            ++chars;
        }
        return chars >= 1 && chars <= max_chars;
    }

    bool sanitiseName(const std::string& input, std::string& name) {
        return sanitiseText(input, name, DurakServer::MAX_NAME_CHARS);
    }

    // drops everything the handler keeps about a session (not its room)
    void forgetClient(ClientID client) {
        failed_joins.erase(client);
        accounts.erase(client);
        auth_pending.erase(client);
        auth_attempts.erase(client);
        visits_counted.erase(client);
        first_games_counted.erase(client);
        invite_attempts.erase(client);
        room_list_attempts.erase(client);
        chat_attempts.erase(client);
        bot_upload_attempts.erase(client);
        bot_list_attempts.erase(client);
        presence_friends.erase(client);
        connection_lost.erase(client);
        presence_sent.erase(client);
        presence_attempts.erase(client);
        bug_report_attempts.erase(client);
        bug_report_list_attempts.erase(client);
        dropBugReportParts(client);
    }

    size_t roomsFrom(const std::string& address) {
        size_t count = 0;
        for(const auto& entry : room_address) {
            if(entry.second == address) count++;
        }
        return count;
    }

    void handleConnect(ClientID client, const ClientConnectEvent& event) {
        if(client_room.count(client)) {
            popup(client, "You are already in a room.");
            return;
        }

        if(auth_pending.count(client)) {
            popup(client, "Still checking your account, one moment please.");
            return;
        }

        // signed-in players always play under their Durak Ranked username
        const auto account = accounts.find(client);
        const bool signed_in = account != accounts.end();
        std::string name;
        if(signed_in) name = account->second.username;
        else if(!sanitiseName(event.username, name)) {
            return rejectJoin(client, "Please enter a name with 1 to 20 characters.");
        }
        const std::string user_id = signed_in ? account->second.user_id : "";

        Room* room = nullptr;
        std::string code = normaliseRoomCode(event.room);
        if(code.empty()) {
            if(event.ranked && !signed_in && !event.tutorial) {
                popup(client, "Sign in with your Durak Ranked account to create a ranked room. Guests can play casual rooms.");
                return;
            }
            if(rooms.size() >= DurakServer::MAX_ROOMS) return rejectJoin(client, "The server is full. Please try again later.");
            const std::string address = Network::clientAddress(client);
            if(rooms.size() >= DurakServer::BUSY_ROOMS && roomsFrom(address) >= DurakServer::MAX_ROOMS_PER_ADDRESS) {
                popup(client, "The server is busy and there are already many rooms from your network. Join one of them or try again later.");
                return;
            }
            do {
                code = SecureRandom::fromAlphabet(ROOM_CODE_LENGTH, ROOM_CODE_ALPHABET);
            } while(rooms.count(code));
            // a tutorial is always casual and private: one learner and the bots
            const bool ranked = event.ranked && !event.tutorial;
            const bool open = event.open && !event.tutorial;
            room = (rooms[code] = std::make_unique<Room>(code, ranked, open, event.tutorial)).get();
            room_address[code] = address;
            std::cout << "room " << code << " created (" << (ranked ? "ranked" : "casual")
                      << (open ? ", open" : "") << (event.tutorial ? ", tutorial" : "") << ")" << std::endl;
        } else {
            auto it = rooms.find(code);
            if(it == rooms.end()) return rejectJoin(client, "Room not found. Check the invite code.");
            room = it->second.get();
            // not counted as failed joins: the code was right (and from the open room list a room
            // can easily fill up or start between seeing it and clicking it)
            // during a game a new player watches it and plays from the next game on (Room::join)
            if(room->isFull()) {
                popup(client, "This room is full.");
                return;
            }
            if(room->ranked() && !signed_in) {
                popup(client, "This is a ranked room: sign in with your Durak Ranked account to join. Guests can play casual rooms.");
                return;
            }
            if(signed_in && room->hasAccount(user_id)) {
                const ClientID old = room->clientOfAccount(user_id);
                if(room->gameRunning()) { // replacing a player in the game would make them leave it
                    popup(client, "Your account is in this game already (another tab or device).");
                    return;
                }
                if(!room->isOffline(old)) {
                    popup(client, "Your account is already in this room (another tab or device).");
                    return;
                }
                // the old session lost its connection (closed tab, phone asleep, Leave while offline):
                // it would block the seat for the whole reconnect grace period, so this session takes over.
                // Only in the lobby, see above.
                std::cout << "room " << code << ": client " << client << " replaces offline client " << old << std::endl;
                client_room.erase(old);
                room->leave(old);
                forgetClient(old);
                Network::closeClient(old); // no RemoteDisconnectEvent follows, everything is cleaned up here
            }
        }

        failed_joins.erase(client);
        client_room[client] = room;
        room->join(client, name, user_id);
    }

    Room* roomOf(ClientID client) {
        auto it = client_room.find(client);
        return it == client_room.end() ? nullptr : it->second;
    }

    // In the lobby, a player whose connection is gone blocks the start for the whole reconnect grace
    // period (DURAK_RECONNECT_GRACE). Anybody else in the room may remove them, like a bot. Not during a
    // game (ranked games have their own deadline, RANKED_RECONNECT_SECONDS). The session ends like when a
    // new session of the same account takes over (handleConnect): if they come back, they start on the
    // home screen and can join again.
    void removeOffline(ClientID client, ClientID target) {
        Room* room = roomOf(client);
        if(!room || target == client || roomOf(target) != room) return;
        if(room->gameRunning() || room->isOffline(client) || !room->isOffline(target) || room->isBot(target)) return;
        const std::string name = room->playerName(target);
        std::cout << "room " << room->code() << ": client " << client << " removed offline client " << target << std::endl;
        client_room.erase(target);
        room->leave(target);
        forgetClient(target);
        Network::closeClient(target); // no RemoteDisconnectEvent follows, everything is cleaned up here
        room->announce(name + " lost the connection and was removed from the room.");
    }

    void closeIfEmpty(Room* room) {
        if(!room->isEmpty()) return;
        std::cout << "room " << room->code() << " closed" << std::endl;
        const std::string code = room->code(); // the room is gone after erase()
        room_address.erase(code);
        rooms.erase(code);
    }

    // A player who is alone with bots and does not come back (Room::abandonedBy): the room is free for others, long
    // before the reconnect grace period ends. The session ends too, like in removeOffline: if they do come back
    // later, their app starts on the home screen instead of waiting for a room that is gone.
    void closeAbandonedRooms(std::chrono::steady_clock::time_point now) {
        std::vector<std::pair<ClientID, Room*>> abandoned;
        for(const auto& entry : rooms) {
            if(const ClientID client = entry.second->abandonedBy(now)) abandoned.emplace_back(client, entry.second.get());
        }
        for(const auto& [client, room] : abandoned) {
            std::cout << "room " << room->code() << ": only bots left, client " << client << " did not come back" << std::endl;
            client_room.erase(client);
            room->leave(client);
            forgetClient(client);
            Network::closeClient(client); // no RemoteDisconnectEvent follows, everything is cleaned up here
            closeIfEmpty(room);
        }
    }

    void sendAuthUpdate(ClientID client, const std::string& error = "") {
        AuthUpdate update;
        auto it = accounts.find(client);
        update.signed_in = it != accounts.end();
        if(update.signed_in) {
            update.username = it->second.username;
            update.theme_key = PrivateThemes::keyFor(it->second.user_id, it->second.username, it->second.created_at);
        }
        update.error = error;
        Network::sendMessage(std::make_unique<AuthUpdate>(update), client);
    }

    // at most `limit` attempts per `window` for one session
    bool allowAttempt(std::map<ClientID, std::pair<int, std::chrono::steady_clock::time_point>>& attempts,
                      ClientID client, int limit, std::chrono::seconds window) {
        const auto now = std::chrono::steady_clock::now();
        auto& [count, since] = attempts[client];
        if(count == 0 || now - since > window) {
            count = 0;
            since = now;
        }
        return ++count <= limit;
    }

    bool allowAuthAttempt(ClientID client) {
        return allowAttempt(auth_attempts, client, AUTH_ATTEMPTS, AUTH_WINDOW);
    }

    void handleInvite(ClientID client, const ClientInviteEvent& event) {
        Room* room = roomOf(client);
        const auto sender = accounts.find(client);
        if(!room || sender == accounts.end()) {
            return; // only signed-in players in a room can invite
        }
        if(!allowAttempt(invite_attempts, client, INVITES, INVITE_WINDOW)) {
            popup(client, "Too many invites. Wait a minute.");
            return;
        }
        if(event.user_id == sender->second.user_id) {
            return;
        }
        if(room->hasAccount(event.user_id)) {
            popup(client, "Your friend is already in this room.");
            return;
        }

        InviteNotify invite;
        invite.room = room->code();
        invite.ranked = room->ranked();
        invite.from_name = sender->second.username;
        invite.from_user_id = sender->second.user_id;
        for(const auto& [other, account] : accounts) {
            if(other != client && account.user_id == event.user_id && !roomOf(other)) {
                Network::sendMessage(std::make_unique<InviteNotify>(invite), other);
            }
        }
        // the same answer whether the friend is online or not (see the comment at the top)
        popup(client, "Invite sent. Your friend sees it if Durak Online is open; otherwise send them the invite link.");
    }

    void handleChat(ClientID client, const ClientChatEvent& event) {
        Room* room = roomOf(client);
        if(!room) return;
        // a reaction: only its id goes on (as the text too, for clients that don't know reactions yet)
        const bool reaction = !event.reaction.empty();
        std::string text;
        if(reaction) {
            if(!validReaction(event.reaction)) return;
            text = event.reaction;
        } else if(!sanitiseText(event.text, text, DurakServer::MAX_CHAT_CHARS)) return;
        if(!allowAttempt(chat_attempts, client, CHATS, CHAT_WINDOW)) {
            popup(client, "You are sending messages too fast. Wait a few seconds.");
            return;
        }
        room->chat(client, text, event.quiet, reaction ? event.reaction : "");
    }

    // the bot arena (Server/include/bots.hpp): only for signed-in players, each sees only their own bots
    const Account* arenaAccount(ClientID client) {
        if(!Bots::enabled()) {
            popup(client, "The bot arena is not available on this server.");
            return nullptr;
        }
        const auto account = accounts.find(client);
        if(account == accounts.end()) {
            popup(client, "Sign in with your Durak Ranked account to use the bot arena.");
            return nullptr;
        }
        return &account->second;
    }

    void sendBotList(ClientID client, const std::string& user_id) {
        BotListUpdate update;
        update.max_bots = Bots::MAX_BOTS_PER_OWNER;
        for(const Bots::Bot& bot : Bots::ofOwner(user_id)) {
            update.bots.push_back(BotListUpdate::Entry{bot.name, bot.uploaded_at, Bots::report(bot.id)});
        }
        Network::sendMessage(std::make_unique<BotListUpdate>(update), client);
    }

    void handleBotUpload(ClientID client, const ClientBotUploadEvent& event) {
        const Account* account = arenaAccount(client);
        if(!account) return;
        if(!allowAttempt(bot_upload_attempts, client, BOT_UPLOADS, BOT_UPLOAD_WINDOW)) {
            popup(client, "Too many uploads. Please wait a few minutes.");
            return;
        }
        std::string error;
        if(!Bots::upload(account->user_id, account->username, event.name, event.code, error)) {
            popup(client, error);
            return;
        }
        popup(client, "Bot uploaded. Its games start in a moment.");
        sendBotList(client, account->user_id);
    }

    void handleBotDelete(ClientID client, const ClientBotDeleteEvent& event) {
        const Account* account = arenaAccount(client);
        if(!account) return;
        if(!allowAttempt(bot_upload_attempts, client, BOT_UPLOADS, BOT_UPLOAD_WINDOW)) {
            popup(client, "Too many changes. Please wait a few minutes.");
            return;
        }
        if(Bots::remove(account->user_id, event.name)) popup(client, "Bot deleted.");
        sendBotList(client, account->user_id);
    }

    void handleBotListRequest(ClientID client) {
        const Account* account = arenaAccount(client);
        if(!account) return;
        if(!allowAttempt(bot_list_attempts, client, BOT_LISTS, BOT_LIST_WINDOW)) return;
        sendBotList(client, account->user_id);
    }

    /////////////////////////
    // friends online
    /////////////////////////

    // what a session is doing, for its friends: "playing", "watching", "room" or "online"
    std::string sessionStatus(ClientID client) {
        const auto room = client_room.find(client);
        if(room == client_room.end()) return "online";
        if(!room->second->gameRunning()) return "room";
        return room->second->isWatching(client) ? "watching" : "playing";
    }

    // the code of a session's room, so that its friends can join it (GitHub issue #37). Friends could get it
    // with an invite anyway; "Learn to play" rooms are only for the one who learns.
    std::string sessionRoom(ClientID client) {
        const auto room = client_room.find(client);
        if(room == client_room.end() || room->second->tutorial()) return "";
        return room->second->code();
    }

    // the friends of this session that are online and list this session's account too
    PresenceUpdate presenceFor(ClientID client) {
        PresenceUpdate update;
        const auto me = accounts.find(client);
        const auto mine = presence_friends.find(client);
        if(me == accounts.end() || mine == presence_friends.end()) return update;
        static const std::map<std::string, int> rank = {{"online", 1}, {"room", 2}, {"watching", 3}, {"playing", 4}};
        std::map<std::string, PresenceUpdate::Entry> status; // friend's user id -> status (of their busiest session)
        for(const auto& [other, account] : accounts) {
            if(other == client || connection_lost.count(other) || !mine->second.count(account.user_id)) continue;
            const auto theirs = presence_friends.find(other);
            if(theirs == presence_friends.end() || !theirs->second.count(me->second.user_id)) continue; // not mutual
            const std::string now = sessionStatus(other);
            auto& known = status[account.user_id];
            if(known.status.empty() || rank.at(now) > rank.at(known.status)) known = {account.user_id, now, sessionRoom(other)};
        }
        for(const auto& [user_id, entry] : status) update.friends.push_back(entry);
        return update;
    }

    // sends the update if it changed since the last one (or always, when forced)
    void sendPresence(ClientID client, bool force = false) {
        if(connection_lost.count(client)) return;
        const PresenceUpdate update = presenceFor(client);
        const std::string text = update.toJson();
        auto& sent = presence_sent[client];
        if(!force && text == sent) return;
        sent = text;
        Network::sendMessage(std::make_unique<PresenceUpdate>(update), client);
    }

    void sendAllPresence() {
        for(const auto& [client, friends] : presence_friends) sendPresence(client);
    }

    void handlePresence(ClientID client, const ClientPresenceEvent& event) {
        if(!accounts.count(client)) return; // only signed-in players have friends
        if(!allowAttempt(presence_attempts, client, PRESENCE_EVENTS, PRESENCE_WINDOW)) return;
        presence_friends[client] = std::set<std::string>(event.friends.begin(), event.friends.end());
        sendPresence(client, true);
        sendAllPresence(); // the friends who list this player see them right away
    }

    void handleRoomListRequest(ClientID client) {
        if(roomOf(client)) return; // the list is for the home screen only
        if(!allowAttempt(room_list_attempts, client, ROOM_LISTS, ROOM_LIST_WINDOW)) return;

        RoomListUpdate update;
        update.max_players = DurakServer::MAX_PLAYERS;
        for(const auto& [code, room] : rooms) {
            if(update.rooms.size() >= MAX_LISTED_ROOMS) break;
            // a room whose players all lost the connection is not worth joining (they may never come back)
            // a room with a running game is listed too: whoever joins watches it first (Room::join)
            if(!room->open() || room->isFull() || room->isEmpty() || room->everyoneOffline()) continue;
            RoomListUpdate::Entry entry;
            entry.code = code;
            entry.ranked = room->ranked();
            entry.playing = room->gameRunning();
            entry.deck = room->deckSize();
            entry.speedrun = room->speedrun();
            entry.max_players = room->maxPlayers();
            entry.players = room->playerNames();
            update.rooms.push_back(entry);
        }
        Network::sendMessage(std::make_unique<RoomListUpdate>(update), client);
    }

    void handleAuth(ClientID client, const ClientAuthEvent& event) {
        if(!Accounts::enabled()) return sendAuthUpdate(client, "Accounts are not available on this server.");
        if(roomOf(client)) return sendAuthUpdate(client, "Leave the room to sign in or out.");

        if(event.access_token.empty()) { // sign out: play as a guest again
            accounts.erase(client);
            auth_pending.erase(client);
            presence_friends.erase(client);
            presence_sent.erase(client);
            return sendAuthUpdate(client);
        }
        if(auth_pending.count(client)) return; // one check at a time, the result is on its way
        if(!allowAuthAttempt(client)) return sendAuthUpdate(client, "Too many sign-in attempts. Wait a minute.");
        if(!Accounts::requestVerification(client, event.access_token)) {
            return sendAuthUpdate(client, "Sign-in is busy right now. Please try again.");
        }
        auth_pending.insert(client);
    }

    void handleAuthResult(ClientID client, const AuthResultEvent& result) {
        if(!auth_pending.erase(client)) return; // signed out, left or gone in the meantime
        if(roomOf(client)) return sendAuthUpdate(client); // joined a room as guest meanwhile: keep it that way
        if(!result.ok) {
            accounts.erase(client);
            return sendAuthUpdate(client, result.token_rejected
                ? "Your sign-in is no longer valid. Please sign in again."
                : "Could not reach Durak Ranked to check your account. Please try again.");
        }
        accounts[client] = Account{result.user_id, result.username, result.created_at};
        std::cout << "client " << client << " signed in with a Durak Ranked account" << std::endl;
        sendAuthUpdate(client);
        if(Room::takeLeaveWarning(result.user_id)) {
            popup(client, Room::LEAVE_WARNING);
        }
    }
}

namespace {
    bool isBugReportAdmin(ClientID client) {
        auto account = accounts.find(client);
        return account != accounts.end() && BugReports::isAdmin(account->second.username);
    }

    void sendBugReportList(ClientID client) {
        BugReportListUpdate update;
        update.data = BugReports::listJson();
        update.visits = Visits::json();
        Network::sendMessage(std::make_unique<BugReportListUpdate>(update), client);
    }

    void handleBugReport(ClientID client, Room* room, const ClientBugReportEvent& event) {
        if(!BugReports::enabled()) {
            if(event.part == 0) popup(client, "Bug reports are off on this server.");
            return;
        }
        if(event.part == 0) {
            dropBugReportParts(client); // a report that never finished
            if(!allowAttempt(bug_report_attempts, client, BUG_REPORTS, BUG_REPORT_WINDOW)) {
                popup(client, "You reported a few bugs just now. Please wait a few minutes.");
                return;
            }
            bug_report_parts[client] = BugReportParts{event.id, event.parts, 0, ""};
        }
        auto it = bug_report_parts.find(client);
        if(it == bug_report_parts.end()) return; // its first part was refused
        BugReportParts& report = it->second;
        if(event.id != report.id || event.parts != report.parts || event.part != report.received) {
            dropBugReportParts(client);
            return;
        }
        if(bug_report_bytes + event.data.size() > MAX_BUG_REPORT_BYTES_WAITING) {
            dropBugReportParts(client);
            popup(client, "The bug report could not be sent right now. Please try again in a moment.");
            return;
        }
        report.data += event.data;
        bug_report_bytes += event.data.size();
        if(++report.received < report.parts) return;

        const std::string id = report.id;
        const std::string data = std::move(report.data);
        dropBugReportParts(client);

        // the server's view: who sent it, and the room
        rapidjson::Document server;
        server.SetObject();
        auto& a = server.GetAllocator();
        server.AddMember("client", client, a);
        auto account = accounts.find(client);
        server.AddMember("signed_in", account != accounts.end(), a);
        if(account != accounts.end()) {
            server.AddMember("username", rapidjson::Value(account->second.username.c_str(), a), a);
            server.AddMember("user_id", rapidjson::Value(account->second.user_id.c_str(), a), a);
        }
        server.AddMember("rooms", static_cast<uint64_t>(rooms.size()), a);
        std::string reporter = account != accounts.end() ? account->second.username : "";
        if(room) {
            if(reporter.empty()) reporter = room->playerName(client);
            const std::string room_json = room->bugReportJson();
            rapidjson::Document room_doc(&a);
            if(!room_doc.Parse(room_json.c_str(), room_json.size()).HasParseError()) {
                rapidjson::Value copy(room_doc, a);
                server.AddMember("room", copy, a);
            }
        }
        rapidjson::StringBuffer buffer;
        rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
        server.Accept(writer);

        std::string error;
        if(BugReports::submit(id, data, std::string(buffer.GetString(), buffer.GetSize()), reporter, error)) {
            popup(client, "Bug reported. Thanks!");
            // the admins who are online see it right away
            for(const auto& [other, other_account] : accounts) {
                if(BugReports::isAdmin(other_account.username)) sendBugReportList(other);
            }
        } else {
            popup(client, error);
        }
    }

    void handleBugReportList(ClientID client) {
        if(!isBugReportAdmin(client)) return; // no answer: a player can not even tell that there is an inbox
        if(!allowAttempt(bug_report_list_attempts, client, BUG_REPORT_LISTS, BUG_REPORT_LIST_WINDOW)) return;
        sendBugReportList(client);
    }

    void handleBugReportDelete(ClientID client, const ClientBugReportDeleteEvent& event) {
        if(!isBugReportAdmin(client)) return;
        if(!allowAttempt(bug_report_list_attempts, client, BUG_REPORT_LISTS, BUG_REPORT_LIST_WINDOW)) return;
        BugReports::remove(event.id);
        sendBugReportList(client);
    }
}

void handleMessage(std::unique_ptr<Message> msg_r, ClientID client){
    Room* room = roomOf(client);

    switch (msg_r->messageType) {
        case MESSAGETYPE_CLIENT_CONNECT_EVENT:
            handleConnect(client, *dynamic_cast<ClientConnectEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_ACTION_EVENT:
            if(room) room->handleAction(client, *dynamic_cast<ClientActionEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_PLAYCARD_EVENT:
            if(room) room->handlePlayCard(client, std::move(msg_r));
            break;

        case MESSAGETYPE_CLIENT_CONNECTION_LOST_EVENT:
            connection_lost.insert(client);
            if(room) room->connectionLost(client);
            break;

        case MESSAGETYPE_CLIENT_RECONNECT_EVENT:
            connection_lost.erase(client);
            presence_sent.erase(client); // the page may have been reloaded: it needs the whole list again
            if(Accounts::enabled()) sendAuthUpdate(client); // a reloaded page needs to know it is still signed in
            if(room) room->reconnected(client);
            break;

        case MESSAGETYPE_CLIENT_AUTH_EVENT:
            handleAuth(client, *dynamic_cast<ClientAuthEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_INVITE_EVENT:
            handleInvite(client, *dynamic_cast<ClientInviteEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_ROOM_LIST_REQUEST:
            handleRoomListRequest(client);
            break;

        case MESSAGETYPE_CLIENT_CHAT_EVENT:
            handleChat(client, *dynamic_cast<ClientChatEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_BOT_UPLOAD_EVENT:
            handleBotUpload(client, *dynamic_cast<ClientBotUploadEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_BOT_DELETE_EVENT:
            handleBotDelete(client, *dynamic_cast<ClientBotDeleteEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_BOT_LIST_REQUEST:
            handleBotListRequest(client);
            break;

        case MESSAGETYPE_CLIENT_ROOM_EDIT_EVENT: {
            const auto& edit = *dynamic_cast<ClientRoomEditEvent*>(msg_r.get());
            if(edit.edit == ROOMEDIT_REMOVE_OFFLINE) removeOffline(client, edit.player);
            else if(room) room->edit(client, edit);
            break;
        }

        case MESSAGETYPE_CLIENT_PRESENCE_EVENT:
            handlePresence(client, *dynamic_cast<ClientPresenceEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_BUG_REPORT_EVENT:
            handleBugReport(client, room, *dynamic_cast<ClientBugReportEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_CLIENT_VISIT_EVENT: {
            const auto& visit = *dynamic_cast<ClientVisitEvent*>(msg_r.get());
            if(!visit.first_game) {
                if(visits_counted.insert(client).second) Visits::countVisitor(visit.source);
            } else if(room && first_games_counted.insert(client).second) { // the end screen is still in the room
                Visits::countFirstGame(visit.source);
            }
            break;
        }

        case MESSAGETYPE_CLIENT_BUG_REPORT_LIST_REQUEST:
            handleBugReportList(client);
            break;

        case MESSAGETYPE_CLIENT_BUG_REPORT_DELETE_EVENT:
            handleBugReportDelete(client, *dynamic_cast<ClientBugReportDeleteEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_AUTH_RESULT_EVENT:
            handleAuthResult(client, *dynamic_cast<AuthResultEvent*>(msg_r.get()));
            break;

        case MESSAGETYPE_REMOTE_DISCONNECT_EVENT:
            forgetClient(client);
            if(!room) break;
            client_room.erase(client);
            room->leave(client);
            closeIfEmpty(room); // destroys the room, do not use it afterwards
            break;

        case MESSAGETYPE_TIMER_EVENT: {
            const auto now = std::chrono::steady_clock::now();
            for(auto& entry : rooms) {
                entry.second->tick(now);
            }
            closeAbandonedRooms(now);
            if(++presence_ticks >= PRESENCE_EVERY_TICKS) {
                presence_ticks = 0;
                sendAllPresence();
            }
            break;
        }

        default:
            // the networking layer only lets client->server types through, anything else is ignored
            break;
    }
}
