#pragma once

#include <memory>
#include <string>
#include <map>
#include <unordered_set>
#include <set>
#include <list>
#include <vector>
#include <Networking/rapidjson_config.hpp> // must come before any rapidjson header
#include <rapidjson/document.h>
#include <rapidjson/writer.h>
#include <rapidjson/stringbuffer.h>
#include <Networking/util.hpp>

enum MessageType {
    MESSAGETYPE_TEST,
    // Server:* to Client:MasterNode
    MESSAGETYPE_SEND_POPUP, // Server:Battle to Client:MasterNode, notifies the client that the move was illegal
    MESSAGETYPE_CARD_UPDATE, // Server:CardManager to Client:MasterNode, communicates the current status of the cards in play
    MESSAGETYPE_PLAYER_UPDATE, // Server:Game to Client:MasterNode, provides an update on the players in the game
    MESSAGETYPE_BATTLE_STATE_UPDATE, // Server:Battle to Client:MasterNode, contains info on player roles (attackers, defender, idle)
    MESSAGETYPE_AVAILABLE_ACTION_UPDATE, // Server:Battle to Client:MasterNode, tells the client what actions are available
    MESSAGETYPE_GAME_STATE_UPDATE, // Server:* to Client:MasterNode, update game screen (lobby, game, spectator, game over, Durak screen)
    MESSAGETYPE_READY_UPDATE,
    // Client:MasterNode to Server:*
    MESSAGETYPE_PLAYCARD_EVENT, // Client:MasterNode to Server:Server->Game->Battle, informs server that a player is trying to play a card
    MESSAGETYPE_CLIENT_ACTION_EVENT, // Client:MasterNode to Server:Server->Game->Battle, info about which client action was performed
    MESSAGETYPE_CLIENT_CONNECT_EVENT, // Client:MasterNode to Server:Server->Game, info about the player
    MESSAGETYPE_REMOTE_DISCONNECT_EVENT, // Networking to Server/Client: the session is gone for good
    // added for online play (append only, the numbers are part of the protocol)
    MESSAGETYPE_ROOM_UPDATE, // Server to Client: which room (invite code) the client is in
    MESSAGETYPE_CONNECTION_UPDATE, // Server to Client: which players are currently offline (reconnecting)
    MESSAGETYPE_CLIENT_CONNECTION_LOST_EVENT, // Networking to Server only: socket dropped, session may still be resumed
    MESSAGETYPE_CLIENT_RECONNECT_EVENT, // Networking to Server only: session resumed on a new socket
    // Durak Ranked accounts
    MESSAGETYPE_CLIENT_AUTH_EVENT, // Client to Server: sign in with a Durak Ranked access token (empty = sign out)
    MESSAGETYPE_AUTH_UPDATE, // Server to Client: whether the session is signed in, and as whom
    MESSAGETYPE_AUTH_RESULT_EVENT, // Server internal only: result of the background token check
    MESSAGETYPE_TIMER_EVENT, // Server internal only: once per second, for timeouts in the rooms
    // inviting Durak Ranked friends into a room
    MESSAGETYPE_CLIENT_INVITE_EVENT, // Client to Server: invite a friend (their Durak Ranked user id) into my room
    MESSAGETYPE_INVITE_NOTIFY, // Server to Client: a friend invites you into their room
    // open rooms: rooms anyone can find and join from the home screen
    MESSAGETYPE_CLIENT_ROOM_LIST_REQUEST, // Client to Server: send me the list of open rooms
    MESSAGETYPE_ROOM_LIST_UPDATE, // Server to Client: the open rooms that can be joined right now
    // chat in the room (shown as speech bubbles)
    MESSAGETYPE_CLIENT_CHAT_EVENT, // Client to Server: say something to the players in my room
    MESSAGETYPE_CHAT_NOTIFY, // Server to Client: a player in the room said something
    // the bot arena: signed-in players upload their own Durak bots (Server/include/bots.hpp)
    MESSAGETYPE_CLIENT_BOT_UPLOAD_EVENT, // Client to Server: upload (or replace) one of my bots
    MESSAGETYPE_CLIENT_BOT_DELETE_EVENT, // Client to Server: delete one of my bots
    MESSAGETYPE_CLIENT_BOT_LIST_REQUEST, // Client to Server: send me my bots and their reports
    MESSAGETYPE_BOT_LIST_UPDATE, // Server to Client: my bots and their reports
    // which friends are online: only between friends who both list each other (msg_handler.cpp)
    MESSAGETYPE_CLIENT_PRESENCE_EVENT, // Client to Server: my Durak Ranked friends (user ids)
    MESSAGETYPE_PRESENCE_UPDATE, // Server to Client: which of my friends are online, and what they do
    MESSAGETYPE_CLIENT_ROOM_EDIT_EVENT, // Client to Server: add / remove a bot, switch the room casual / ranked
    MESSAGETYPE_LIVE_ANALYSIS_UPDATE, // Server to Client: the running game so far, for the live analysis of watchers
    MESSAGETYPE_CLIENT_BUG_REPORT_EVENT, // Client to Server: one part of a bug report (Server/include/bug_reports.hpp)
    MESSAGETYPE_CLIENT_BUG_REPORT_LIST_REQUEST, // Client to Server: send me the bug reports (only for the bug report admins)
    MESSAGETYPE_BUG_REPORT_LIST_UPDATE, // Server to Client: the bug reports, newest first
    MESSAGETYPE_CLIENT_BUG_REPORT_DELETE_EVENT, // Client to Server: delete a bug report (it is fixed; only the admins)
    MESSAGETYPE_CLIENT_VISIT_EVENT, // Client to Server: a new visitor, or their first finished game (Server/include/visits.hpp)
    MESSAGETYPE_count // keep last
};

// limits for data coming from clients (validated in fromJson, everything else is rejected)
constexpr size_t MAX_USERNAME_BYTES = 64;   // raw limit, the server additionally enforces 1..20 characters
constexpr size_t MAX_ROOM_CODE_BYTES = 16;
constexpr size_t MAX_CARDS_PER_PLAY = 6;
constexpr size_t MAX_ACCESS_TOKEN_BYTES = 4096; // Supabase access tokens (JWT) are ~1 KB
constexpr size_t MAX_REACTION_BYTES = 16;  // a reaction id: [a-z0-9_], 1..16 characters
constexpr size_t MAX_CHAT_BYTES = 512;      // raw limit, the server additionally enforces 1..120 characters
constexpr size_t MAX_BOT_NAME_BYTES = 64;   // raw limit, the server additionally enforces 1..24 characters
constexpr size_t MAX_BOT_CODE_BYTES = 64 * 1024;
constexpr size_t MAX_PRESENCE_FRIENDS = 500;   // friends in one ClientPresenceEvent
constexpr size_t MAX_BUG_REPORT_PART_BYTES = 64 * 1024; // a bug report comes in parts: each fits a websocket message, escaped
constexpr unsigned MAX_BUG_REPORT_PARTS = 24;            // so a whole report is at most 1.5 MB (with its screenshot)

typedef rapidjson::MemoryPoolAllocator<rapidjson::CrtAllocator> Allocator;

struct Message {
    virtual ~Message() = default; // i dont know if this is needed but like this i dont get errors on Mac
    MessageType messageType;
    std::string toJson() const;
    virtual void fromJson(const rapidjson::Value& obj) = 0;

    protected:
    virtual void getContent(rapidjson::Value &content, Allocator &allocator) const = 0;
};

typedef std::unique_ptr<Message> MessagePtr;

std::unique_ptr<Message> deserialiseMessage(std::string string);

struct TestMessage : public Message {
    TestMessage();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    int x;
    int y;
    std::string string;
};

struct ReadyUpdate : public Message {
    ReadyUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::set<ClientID> players;
};

struct RemoteDisconnectEvent : public Message {
    RemoteDisconnectEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};

// send an error message to the player that the move was illegal
struct PopupNotify : public Message {
    PopupNotify();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string message;
};

// tcard updates to the server and from the server to the client
struct CardUpdate : public Message{
    CardUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
    
    std::map<ClientID, unsigned int> opponent_cards; //Map ClientID to card count 
    unsigned int draw_pile_cards; 
    Card trump_card; //the one that is on the bottom of the pile, can also be NULL
    Suit trump_suit;
    std::map<CardSlot, Card> middle_cards; //map of slot to card
    std::list<Card> hand; //list of cards in hand
    // every player's hand: only for people watching the game and players who are already out
    std::map<ClientID, std::list<Card>> hands;
};

// provides an update on the players in the game
struct PlayerUpdate : public Message {
    PlayerUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::map<ClientID, std::string> player_names;
    unsigned int player_count; 
    ClientID durak; // the playerid of the loser/durak
    std::string durak_name; // name of the durak, also when they already left the room (empty if none)
    std::set<ClientID> accounts; // players signed in with a Durak Ranked account (the others are guests)
    std::set<ClientID> bots;
    std::set<ClientID> watchers; // joined during the running game: they watch it, then play the next one
    bool live_analysis = false; // during a game: somebody watching (or out) sees every hand and the live analysis
    std::map<ClientID, int> streaks; // games in a row in this room: positive = without losing, negative = lost
    std::set<ClientID> shown_hands; // ranked: players who show their hand to watchers (casual: everybody)     // players that are bots of the server (casual rooms only)
};

// contains the meta battle state info
struct BattleStateUpdate : public Message {
    BattleStateUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    ClientID defender; //there is only one defender
    std::list<ClientID> attackers; //list of attackers
    std::list<ClientID> idle; //list of observers/spectators
    std::list<ClientID> done; // attackers whose "Done" counts right now
    bool picked_up = false;   // the defender picked up, the attackers may still throw in
};


// tells the client what actions are available, in order to render the appropriate buttons
struct AvailableActionUpdate : public Message{
    AvailableActionUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    bool pass_on;
    bool ok;
    bool pick_up;
};


// update about the meta game state
// lobby, game, spectator, game over, Durak screen

struct GameStateUpdate : public Message {
    GameStateUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    GameState state; 
    std::string replay; // game over screens: id of the recording of the game ("" = none)
};

//informs server that a player is trying to play a card -> specific slot?
struct PlayCardEvent : public Message {
    PlayCardEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::unordered_set<Card> cards; // can be multiple if multiple cards are played at once, max 4
    CardSlot slot; //place of the card
};

//info about which client action was performed
// buttonclickDone, buttonclickPassOn, buttonclickPickUp
// cardclick, battlefieldclick bruchts nöd das isch client side
struct ClientActionEvent : public Message {
    ClientActionEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    ClientAction action;
};

//info about the player
struct ClientConnectEvent : public Message {
    ClientConnectEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string username;
    std::string room; // invite code of the room to join, empty = create a new room
    bool ranked = false; // only when creating a room: ranked rooms are for signed-in Durak Ranked accounts only
    bool open = false;   // only when creating a room: open rooms are listed on everybody's home screen
    bool tutorial = false; // only when creating a room: "Learn to play", a game against 4 slow bots (Room)
};

// tells the client which room it is in (the invite code)
struct RoomUpdate : public Message {
    RoomUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string code;
    bool ranked = false;
    unsigned int deck = 52; // the cards the room plays with: 52 or 36
    bool open = false;
    bool tutorial = false; // "Learn to play": the client shows hints
    // a vote to end the running game without a result (Room::voteStop); stop_seconds 0 = no vote
    unsigned int stop_seconds = 0;  // left until the vote fails
    std::set<ClientID> stop_voters; // who has to agree
    std::set<ClientID> stop_votes;  // who agreed
    // the game waits with its first move: a player with 5 or more cards of one suit may ask for new cards
    unsigned int reshuffle_seconds = 0; // left to answer, 0 = no wait
    bool reshuffle_offer = false;       // it is the receiver who may ask (the others are not told who it is)
    bool speedrun = false;         // a few seconds for every move, then the server moves (Room::checkMoveTimer)
    unsigned int move_seconds = 0; // left for this move, 0 = no clock runs
    // ranked: players who lose the game if they do not move soon -> seconds left (Room::checkIdlePlayers)
    std::map<ClientID, unsigned int> idle_seconds;
};

// tells the clients which players currently have no connection (they may come back)
struct ConnectionUpdate : public Message {
    ConnectionUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::set<ClientID> offline;
};

// generated by the networking layer only, never accepted from a client
struct ClientConnectionLostEvent : public Message {
    ClientConnectionLostEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};

// generated by the networking layer only, never accepted from a client
struct ClientReconnectEvent : public Message {
    ClientReconnectEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};

// true for the message types a client is allowed to send to the server
bool isClientToServerMessage(MessageType type);

// client -> server: sign in with a Durak Ranked (Supabase) access token, empty token = sign out
struct ClientAuthEvent : public Message {
    ClientAuthEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string access_token;
};

// server -> client: the account state of this session
struct AuthUpdate : public Message {
    AuthUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    bool signed_in = false;
    std::string username;
    std::string error; // empty = no error
    std::string theme_key; // opens the private designs (Server/include/private_themes.hpp), empty = not for this player
};

// server internal only: the background token check finished (never accepted from a client)
struct AuthResultEvent : public Message {
    AuthResultEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    bool ok = false;
    bool token_rejected = false; // the token itself was invalid/expired (as opposed to Supabase being unreachable)
    std::string user_id;
    std::string username;
    std::string created_at; // when the account was made, ISO 8601 in UTC, empty = unknown
};

// client -> server: invite a Durak Ranked friend into the room I am in
struct ClientInviteEvent : public Message {
    ClientInviteEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string user_id; // Durak Ranked user id (a UUID, validated in fromJson)
};

// server -> client: a signed-in player invites you into their room. The web client only shows it
// if the sender is really your friend (it checks that with your own Durak Ranked sign-in).
struct InviteNotify : public Message {
    InviteNotify();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string room;         // invite code
    bool ranked = false;
    std::string from_name;    // Durak Ranked username of the sender
    std::string from_user_id; // Durak Ranked user id of the sender
};

// client -> server: asks for the open rooms (no content)
struct ClientRoomListRequest : public Message {
    ClientRoomListRequest();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};

// server -> client: the open rooms that are waiting for players (in the lobby and not full)
struct RoomListUpdate : public Message {
    RoomListUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    struct Entry {
        std::string code;
        bool ranked = false;
        bool playing = false; // a game is running: whoever joins watches it first
        unsigned int deck = 52;       // 52 or 36 cards
        bool speedrun = false;
        unsigned int max_players = 0; // of this room (fewer with 36 cards)
        std::vector<std::string> players; // names, in seating order
    };
    std::vector<Entry> rooms;
    unsigned int max_players = 0;
};

// client -> server: a chat message to the players in my room
struct ClientChatEvent : public Message {
    ClientChatEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string text;
    bool quiet = false; // only for the people who are not playing (any more): finished players and watchers
    // optional: a reaction (a short id like "tb" or "67") instead of a message. It pops up over the sender's
    // head like a bubble but is not part of the chat. The client knows the ids; the server only checks the form.
    std::string reaction;
};

// server -> client: a player in the room said something
struct ChatNotify : public Message {
    ChatNotify();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    ClientID player = 0;
    std::string text;
    bool quiet = false; // was sent to the finished players and watchers only (see ClientChatEvent)
    std::string reaction; // not empty: a reaction, not a message (see ClientChatEvent); text is then the same id
};

// client -> server: upload one of my bots (the same name replaces it)
struct ClientBotUploadEvent : public Message {
    ClientBotUploadEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string name;
    std::string code;
};

// client -> server: delete one of my bots
struct ClientBotDeleteEvent : public Message {
    ClientBotDeleteEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string name;
};

// client -> server: send me my bots
struct ClientBotListRequest : public Message {
    ClientBotListRequest();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};

// server -> client: the bots of the signed-in player, with the arena's report of each
struct BotListUpdate : public Message {
    BotListUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    struct Entry {
        std::string name;
        std::string uploaded_at; // UTC, ISO 8601
        std::string report;      // the arena's report as JSON text, empty while the bot waits for its games
    };
    std::vector<Entry> bots;
    unsigned int max_bots = 0;
};

// client -> server: my Durak Ranked friends. A player's status is only shown to friends who
// list each other, so nobody can find out whether a stranger is online.
struct ClientPresenceEvent : public Message {
    ClientPresenceEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::vector<std::string> friends; // user ids
};

// server -> client: the friends that are online now (friends not in the list are offline)
struct PresenceUpdate : public Message {
    PresenceUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    struct Entry {
        std::string user_id;
        std::string status; // "online" (on the home screen), "room" (waiting in a room), "playing"
        std::string room;   // the code of their room ("" on the home screen or in "Learn to play"), to join them
    };
    std::vector<Entry> friends;
};

// client -> server: change the room in the lobby (Room::edit in room.cpp)
enum RoomEdit {
    ROOMEDIT_ADD_BOT,    // a bot takes a free seat (casual rooms)
    ROOMEDIT_REMOVE_BOT, // `player` is the bot
    ROOMEDIT_CASUAL,     // the room becomes casual
    ROOMEDIT_RANKED,     // the room becomes ranked (only without guests and bots)
    ROOMEDIT_SHOW_CARDS, // ranked: watchers (and players who are out) may see my hand (also during a game)
    ROOMEDIT_HIDE_CARDS, // ranked: they may not (the default)
    ROOMEDIT_OPEN,       // the room is listed under Open rooms, anyone can join (also during a game)
    ROOMEDIT_PRIVATE,    // only the invite code lets people in (also during a game)
    ROOMEDIT_REMOVE_OFFLINE, // lobby only: `player` lost the connection and blocks the start; they leave the room
    ROOMEDIT_DECK_52,    // the room plays with 52 cards (the default)
    ROOMEDIT_DECK_36,    // ... with 36 cards, 6 up to Ace (casual rooms with at most 5 players)
    ROOMEDIT_SPEEDRUN_ON,  // a few seconds for every move (casual and ranked)
    ROOMEDIT_SPEEDRUN_OFF, // no time limit (the default)
    ROOMEDIT_count
};
struct ClientRoomEditEvent : public Message {
    ClientRoomEditEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    RoomEdit edit = ROOMEDIT_ADD_BOT;
    ClientID player = 0;
};

// server -> client: the running game so far, for the live analysis of people who watch it (watchers
// and players who are out, Room::syncLiveAnalysis). Only sent while they may see every hand.
struct LiveAnalysisUpdate : public Message {
    LiveAnalysisUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string data;            // JSON text (Replays::Recorder::live): the head and the new steps, "" with paused
    bool paused = false;         // ranked: a player still in the game hides their hand, nothing is sent
    std::vector<ClientID> hiding; // ... who
};

// client -> server: part `part` of `parts` of a bug report; the parts of one report come in order and
// together are one JSON object (the report and its screenshot, see web/js/bug-report.js)
struct ClientBugReportEvent : public Message {
    ClientBugReportEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string id;     // 32 hex characters, chosen by the client, the same in every part
    unsigned part = 0;
    unsigned parts = 1;
    std::string data;
};

// client -> server: a bug report admin (DURAK_BUG_REPORT_ADMINS) asks for the bug reports; others get no answer
struct ClientBugReportListRequest : public Message {
    ClientBugReportListRequest();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};

// server -> client: the bug reports, newest first (BugReports::listJson), only sent to the admins
struct BugReportListUpdate : public Message {
    BugReportListUpdate();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string data; // JSON text: an array of summaries
    std::string visits; // JSON text: visitors and first games per link and day (Server/include/visits.hpp)
};

// client -> server: count me for the link I came by (once as a visitor, once for my first finished game)
struct ClientVisitEvent : public Message {
    ClientVisitEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string source; // the name of the link (?src=...)
    bool first_game = false;
};

// client -> server: a bug report admin deletes a report (fixed, or nothing to fix)
struct ClientBugReportDeleteEvent : public Message {
    ClientBugReportDeleteEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);

    std::string id; // 32 hex characters
};

// server internal only: sent once per second by the server's timer thread (never accepted from a client)
struct TimerEvent : public Message {
    TimerEvent();
    void getContent(rapidjson::Value &content, Allocator &allocator) const;
    void fromJson(const rapidjson::Value& obj);
};
