#pragma once
#define NETWORKTYPE_SERVER
#include <Networking/network.hpp>
#include <Networking/message.hpp>

#include <set>
#include <map>
#include <memory>
#include <string>
#include <iostream>
#include <algorithm>


struct Player{
    std::string name;
    ClientID player_id;
    bool durak = false;
    std::string user_id; // Durak Ranked account (Supabase user id), empty for guests
};

namespace DurakServer{
    // Minimum number of players required to start a game (casual / ranked)
    constexpr size_t MIN_PLAYERS = 2;
    constexpr size_t MIN_PLAYERS_RANKED = 3;
    //maximum number of players that can play the game
    constexpr size_t MAX_PLAYERS = 8;
    // the decks: 52 cards (2 up to Ace), or 36 (6 up to Ace, casual rooms only)
    constexpr unsigned DECK_SIZE = 52;
    constexpr unsigned SMALL_DECK_SIZE = 36;
    // with 6 players all 36 cards would be dealt: no draw pile and no trump card
    constexpr size_t MAX_PLAYERS_SMALL_DECK = 5;
    // maximum number of rooms that can exist at the same time. Measured with the limits of the live container (256 MB,
    // 1024 threads): 400 rooms with 7 bots each and 800 connections take about 200 MB; somewhere above 800 rooms it runs out
    constexpr size_t MAX_ROOMS = 400;
    // once this many rooms exist, one address (see Network::clientAddress) can only create a room while it has fewer
    // than MAX_ROOMS_PER_ADDRESS: a few computers can not take every room, a school or cafe is only limited when it is full
    constexpr size_t BUSY_ROOMS = MAX_ROOMS / 2;
    constexpr size_t MAX_ROOMS_PER_ADDRESS = 10;
    // failed join attempts (wrong code, bad name...) before the session is closed
    constexpr int MAX_FAILED_JOINS = 5;
    // length of the player names in characters
    constexpr size_t MAX_NAME_CHARS = 20;
    // length of a chat message in characters
    constexpr size_t MAX_CHAT_CHARS = 120;
    // seconds a player who lost the connection has to come back to a ranked game before they lose it
    constexpr int RANKED_RECONNECT_SECONDS = 60;
    // a room where only bots are left with one offline player closes after this long (Room::abandonedBy), so closed
    // tabs do not fill the server. Rooms with other real players keep the seat for DURAK_RECONNECT_GRACE
    constexpr int BOT_ROOM_RECONNECT_SECONDS = 30;
    // ranked games (not speedruns): a player the game waits for this long loses it (Room::checkIdlePlayers). Nobody
    // sees that time until the last seconds, then everybody sees a clock. The same numbers in web/js/protocol.js
    constexpr int RANKED_IDLE_SECONDS = 120;
    constexpr int RANKED_IDLE_WARNING_SECONDS = 30;
    // speedrun rooms: the game waits this long for a move, then the server moves for whoever it waits for
    // (Room::checkMoveTimer)
    constexpr int SPEEDRUN_MOVE_SECONDS = 15; // the same number in web/js/protocol.js
    // time the players have to agree to end a game without a result (Room::voteStop), and the pause after a failed vote
    // "Learn to play" (Room): bots in the game, and seconds between two bot moves (else one per second)
    constexpr int TUTORIAL_BOTS = 4;
    constexpr int TUTORIAL_BOT_SECONDS = 2;
    constexpr int STOP_VOTE_SECONDS = 60;
    constexpr int STOP_VOTE_PAUSE_SECONDS = 15;
    // a player dealt this many cards of one suit may ask for new cards for everyone, and the time they have for it
    constexpr int RESHUFFLE_SUIT_CARDS = 5;
    constexpr int RESHUFFLE_SECONDS = 15;
    constexpr int TUTORIAL_RESHUFFLE_SECONDS = 60; // Learn to play: the introduction covers the table at first
}

// entry point for every message coming from the networking layer (msg_handler.cpp)
void handleMessage(std::unique_ptr<Message> msg_r, ClientID client);
