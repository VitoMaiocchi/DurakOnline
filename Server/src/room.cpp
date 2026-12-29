#include "../include/room.hpp"
#include "../include/accounts.hpp"
#include "../include/records.hpp"

#include <Networking/secure_random.hpp>
#include <rapidjson/document.h>
#include <rapidjson/stringbuffer.h>
#include <rapidjson/writer.h>

#include <algorithm>
#include <chrono>
#include <ctime>
#include <optional>
#include <vector>

namespace {
    // accounts that left a ranked game and have not seen the warning yet (kept until the server restarts)
    std::set<std::string> leave_warnings;
    constexpr std::size_t MAX_LEAVE_WARNINGS = 10000;

    // bots get ids far above the ones of real sessions (those count up from 1), so they sit after the
    // players who were there first; the names are picked in this order (the first one not in the room)
    ClientID next_bot_id = 3000000000u;
    const char* const BOT_NAMES[] = {"Bot Ivan", "Bot Olga", "Bot Pavel", "Bot Masha", "Bot Dima", "Bot Katya", "Bot Sasha", "Bot Yuri"};

    // the current time as ISO 8601 in UTC, e.g. 2026-12-05T18:30:00Z
    std::string utcNow() {
        const std::time_t now = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
        std::tm utc{};
        gmtime_r(&now, &utc);
        char buffer[32];
        std::strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &utc);
        return buffer;
    }
}

Room::Room(std::string code, bool ranked, bool open, bool tutorial)
    : code_(std::move(code)), ranked_(ranked), open_(open), tutorial_(tutorial) {}

ClientID Room::clientOfAccount(const std::string& user_id) const {
    if(user_id.empty()) return 0;
    for(const auto& [id, player] : players_) {
        if(player.user_id == user_id) return id;
    }
    return 0;
}

std::vector<std::string> Room::playerNames() const {
    std::vector<std::string> names;
    for(const auto& entry : players_) names.push_back(entry.second.name);
    return names;
}

bool Room::takeLeaveWarning(const std::string& user_id) {
    return !user_id.empty() && leave_warnings.erase(user_id) > 0;
}

bool Room::hasAccount(const std::string& user_id) const {
    if(user_id.empty()) {
        return false;
    }
    for(const auto& entry : players_) {
        if(entry.second.user_id == user_id) {
            return true;
        }
    }
    return false;
}

////////////////////
// messaging helpers
////////////////////

void Room::popup(ClientID client, const std::string& text) {
    PopupNotify message;
    message.message = text;
    sendTo(client, message);
}

void Room::broadcastPopup(const std::string& text) {
    for(const auto& entry : players_) popup(entry.first, text);
}

void Room::sendRoomUpdate(ClientID client) {
    RoomUpdate update;
    update.code = code_;
    update.ranked = ranked_;
    update.deck = deck_size_;
    update.open = open_;
    update.tutorial = tutorial_;
    if(game_ && !stop_votes_.empty()) {
        const auto left = std::chrono::ceil<std::chrono::seconds>(stop_deadline_ - std::chrono::steady_clock::now()).count();
        update.stop_seconds = static_cast<unsigned int>(std::max<long long>(1, left));
        update.stop_voters = stopVoters();
        update.stop_votes = stop_votes_;
    }
    update.speedrun = speedrun_;
    if(game_ && !move_state_.empty()) {
        const auto left = std::chrono::ceil<std::chrono::seconds>(move_deadline_ - std::chrono::steady_clock::now()).count();
        update.move_seconds = static_cast<unsigned int>(std::max<long long>(1, left));
    }
    for(const auto& [id, deadline] : idle_warned_) {
        const auto left = std::chrono::ceil<std::chrono::seconds>(deadline - std::chrono::steady_clock::now()).count();
        update.idle_seconds[id] = static_cast<unsigned int>(std::clamp<long long>(left, 1, DurakServer::RANKED_IDLE_WARNING_SECONDS));
    }
    if(!reshuffle_pending_.empty()) {
        const auto left = std::chrono::ceil<std::chrono::seconds>(reshuffle_deadline_ - std::chrono::steady_clock::now()).count();
        update.reshuffle_seconds = static_cast<unsigned int>(std::max<long long>(1, left));
        update.reshuffle_offer = reshuffle_pending_.count(client) > 0; // only they know that it is them
    }
    sendTo(client, update);
}

void Room::broadcastRoomUpdate() {
    for(const auto& entry : players_) sendRoomUpdate(entry.first);
}

void Room::broadcastPlayerUpdate() {
    PlayerUpdate update;
    for(const auto& [id, player] : players_) {
        update.player_names[id] = player.name;
        if(!player.user_id.empty()) update.accounts.insert(id);
    }
    update.bots = bots_;
    update.watchers = watchers_;
    update.shown_hands = show_cards_;
    update.player_count = players_.size();
    update.durak = last_durak_;
    update.durak_name = last_durak_name_;
    update.live_analysis = game_ && live_watched_;
    update.streaks = streaks_;
    broadcast(update);
}

void Room::broadcastReadyUpdate() {
    ReadyUpdate update;
    update.players = ready_;
    broadcast(update);
}

void Room::broadcastConnectionUpdate() {
    ConnectionUpdate update;
    update.offline = offline_;
    broadcast(update);
}

////////////////////
// membership
////////////////////

void Room::join(ClientID client, const std::string& name, const std::string& user_id) {
    players_[client] = Player{name, client, false, user_id};
    std::cout << "room " << code_ << ": client " << client << " joined" << (game_ ? " (watching)" : "") << std::endl;

    sendRoomUpdate(client);
    GameStateUpdate state;
    state.state = game_ ? GAMESTATE_GAME : GAMESTATE_LOBBY;
    sendTo(client, state);

    if(game_) { // a game is running: watch it, play from the next one on
        watchers_.insert(client);
        syncWatchers();
        broadcastPopup(name + " joined and watches the game. They can play in the next one.");
    }
    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    broadcastConnectionUpdate();
    if(game_) game_->resync(); // the table for the new watcher
    syncLiveAnalysis();         // ... and the game so far, for the live analysis
    if(tutorial_ && !game_ && bots_.empty() && players_.size() == 1) startTutorial(client);
}

// "Learn to play": the bots sit down and the game starts, nobody has to press anything
void Room::startTutorial(ClientID learner) {
    for(int i = 0; i < DurakServer::TUTORIAL_BOTS && !isFull(); i++) addBot(learner);
    ready_.insert(learner);
    broadcastReadyUpdate();
    tryStartGame();
}

void Room::leave(ClientID client) {
    auto it = players_.find(client);
    if(it == players_.end()) return;
    // a player leaves while the game waits for a possible new deal: it goes on with these cards
    if(!reshuffle_pending_.empty() && game_->getCardManager()->getPlayers().count(client)) beginPlay();
    const std::string name = it->second.name;
    const std::string user_id = it->second.user_id;
    const bool was_playing = stillInGame(client);

    players_.erase(it);
    ready_.erase(client);
    show_cards_.erase(client);
    streaks_.erase(client);
    if(watchers_.erase(client)) syncWatchers();
    offline_.erase(client);
    return_deadline_.erase(client);
    std::cout << "room " << code_ << ": client " << client << " left" << std::endl;

    if(players_.size() == bots_.size()) { // only bots are left: they leave too, the room closes
        players_.clear();
        bots_.clear();
        ready_.clear();
        game_.reset();
        return;
    }

    // leaving a ranked game counts as a loss: otherwise a player about to lose could just leave
    if(ranked_ && was_playing) {
        broadcastPopup(name + " left the ranked game and counts as the Durak.");
        forfeit(client, name, user_id);
        broadcastConnectionUpdate();
        return;
    }

    // only if they were still playing: when a player who is out (or a watcher) leaves, the game goes on. Before,
    // that cancelled a ranked game of three, so nobody was the durak and nothing was booked
    if(game_ && was_playing && players_.size() - watchers_.size() < minPlayers()) {
        broadcastPopup(name + " left. Not enough players to continue.");
        backToLobby();
        return;
    }

    broadcastPlayerUpdate();
    broadcastConnectionUpdate();

    if(game_ && was_playing) {
        broadcastPopup(name + " left the game.");
        game_->removePlayer(client);
        Replays::Move move;
        move.type = "leave";
        recordMove(client, move, true);
        checkGameStillPlayable();
    } else {
        broadcastReadyUpdate();
        tryStartGame(); // everybody else might already be ready
    }
}

void Room::connectionLost(ClientID client) {
    const auto it = players_.find(client);
    if(it == players_.end()) {
        return;
    }
    offline_.insert(client);
    if(!game_ && ready_.erase(client)) {
        broadcastReadyUpdate();
    }
    // like on chess sites: a short time to come back, then the ranked game is lost
    if(ranked_ && stillInGame(client) && !return_deadline_.count(client)) {
        const auto seconds = std::chrono::seconds(DurakServer::RANKED_RECONNECT_SECONDS);
        return_deadline_[client] = std::chrono::steady_clock::now() + seconds;
        broadcastPopup(it->second.name + " lost the connection. If they are not back within " +
                       std::to_string(DurakServer::RANKED_RECONNECT_SECONDS) + " seconds, they lose the game.");
    }
    broadcastConnectionUpdate();
}

void Room::reconnected(ClientID client) {
    const auto it = players_.find(client);
    if(it == players_.end()) {
        return;
    }
    offline_.erase(client);
    if(return_deadline_.erase(client) > 0) {
        broadcastPopup(it->second.name + " is back.");
    }
    // the time for their move ran on while they were away: they get a moment to look at the table (once per move,
    // otherwise reloading the page again and again would stop the clock)
    const auto idle = idle_clocks_.find(client);
    if(idle != idle_clocks_.end() && !idle->second.extended) {
        const auto moment = std::chrono::steady_clock::now() + std::chrono::seconds(DurakServer::RANKED_IDLE_WARNING_SECONDS);
        if(idle->second.deadline < moment) idle->second = IdleClock{moment, true};
    }
    updateIdleClocks(std::chrono::steady_clock::now());

    sendRoomUpdate(client);
    GameStateUpdate state;
    state.state = game_ ? GAMESTATE_GAME : GAMESTATE_LOBBY;
    sendTo(client, state);

    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    broadcastConnectionUpdate();
    if(game_) game_->resync();
    // the page may have been reloaded: the live analysis starts again from the deal
    live_sent_.erase(client);
    live_paused_.erase(client);
    syncLiveAnalysis();
    if(takeLeaveWarning(it->second.user_id)) {
        popup(client, LEAVE_WARNING);
    }
}

ClientID Room::abandonedBy(std::chrono::steady_clock::time_point now) {
    const bool alone_with_bots = !bots_.empty() && players_.size() == bots_.size() + 1;
    if(!alone_with_bots || offline_.empty()) { // bots are never offline
        abandoned_since_.reset();
        return 0;
    }
    if(!abandoned_since_) abandoned_since_ = now;
    if(now - *abandoned_since_ < std::chrono::seconds(DurakServer::BOT_ROOM_RECONNECT_SECONDS)) return 0;
    return *offline_.begin();
}

void Room::tick(std::chrono::steady_clock::time_point now) {
    if(!reshuffle_pending_.empty() && now >= reshuffle_deadline_) beginPlay(); // no answer: the cards are kept
    playBots();
    checkStopVote(now);
    checkMoveTimer(now);
    checkIdlePlayers(now);
    for(auto it = return_deadline_.begin(); it != return_deadline_.end(); ++it) {
        if(now < it->second) {
            continue;
        }
        const ClientID client = it->first;
        const auto player = players_.find(client);
        if(player == players_.end() || !stillInGame(client)) {
            return_deadline_.erase(it);
            return; // the others are checked in the next second
        }
        broadcastPopup(player->second.name + " did not come back in time and counts as the Durak.");
        forfeit(client, player->second.name, player->second.user_id); // ends the game and clears return_deadline_
        return;
    }
}

////////////////////
// game flow
////////////////////

void Room::tryStartGame() {
    if(game_) return;
    if(players_.size() < minPlayers()) return;
    if(ready_.size() != players_.size() || !offline_.empty()) return;

    std::cout << "room " << code_ << ": starting a new game" << std::endl;
    current_lineup_.clear();
    for(const auto& entry : players_) current_lineup_.insert(entry.first);
    last_durak_ = 0;
    last_durak_name_.clear();
    game_accounts_.clear();
    return_deadline_.clear();
    clearStopVote();
    if(ranked_) {
        game_ref_ = SecureRandom::hex(16);
        game_started_at_ = utcNow();
        for(const auto& [id, player] : players_) {
            game_accounts_[id] = player.user_id;
        }
    }

    GameStateUpdate update;
    update.state = GAMESTATE_GAME;
    broadcast(update);
    deal();
}

void Room::deal() {
    std::map<ClientID, std::string> names;
    for(ClientID id : current_lineup_) names[id] = players_.at(id).name;
    game_ = std::make_unique<Game>(current_lineup_, names, firstAttacker(current_lineup_), deck_size_);
    move_state_.clear();
    clearIdleClocks();
    resetLiveAnalysis();
    syncWatchers(); // whose hands may be shown (see room.hpp)
    if(!watchers_.empty()) game_->resync(); // joined during the wait for a new deal: they see the new cards too

    reshuffle_pending_.clear();
    for(ClientID id : current_lineup_) {
        if(!bots_.count(id) && game_->getCardManager()->hasLongSuit(id, DurakServer::RESHUFFLE_SUIT_CARDS)) reshuffle_pending_.insert(id);
    }
    if(reshuffle_pending_.empty()) {
        beginPlay();
        return;
    }
    reshuffle_deadline_ = std::chrono::steady_clock::now() +
                          std::chrono::seconds(tutorial_ ? DurakServer::TUTORIAL_RESHUFFLE_SECONDS : DurakServer::RESHUFFLE_SECONDS);
    broadcastRoomUpdate();
}

void Room::beginPlay() {
    reshuffle_pending_.clear();
    broadcastRoomUpdate(); // the wait (if there was one) is over
    std::map<ClientID, std::string> names;
    for(ClientID id : current_lineup_) names[id] = players_.at(id).name;
    recorder_.start(*game_, names, ranked_, ranked_ ? game_ref_ : ""); // ranked: under its game_ref (Durak Ranked history)
    syncLiveAnalysis(); // for who joined during the wait
    restartMoveTimer(std::chrono::steady_clock::now());
    updateIdleClocks(std::chrono::steady_clock::now());
}

void Room::answerReshuffle(ClientID client, bool reshuffle) {
    if(!reshuffle_pending_.count(client)) return; // not asked, or too late: the game runs
    if(reshuffle) {
        std::cout << "room " << code_ << ": new cards for everyone" << std::endl;
        broadcastPopup(players_.at(client).name + " had " + std::to_string(DurakServer::RESHUFFLE_SUIT_CARDS) +
                       " or more cards of one suit: new cards for everyone.");
        deal();
        return;
    }
    reshuffle_pending_.erase(client);
    if(reshuffle_pending_.empty()) beginPlay();
    else sendRoomUpdate(client); // somebody else may still ask
}

bool Room::waitsForReshuffle(ClientID client) {
    if(reshuffle_pending_.empty()) return false;
    popup(client, "Wait a moment: a player may still ask for new cards.");
    return true;
}

// Seating follows the player ids (turn order), so the same set of players means the same seating.
// A new player, someone who left (and came back with a new id) or a draw: the lowest trump starts.
ClientID Room::firstAttacker(const std::set<ClientID>& players) const {
    if(rematch_durak_ == 0 || players != rematch_lineup_) return 0;
    auto it = players.find(rematch_durak_);
    if(it == players.end()) return 0;
    ++it;
    return it == players.end() ? *players.begin() : *it;
}

void Room::endGame(ClientID durak) {
    std::cout << "room " << code_ << ": game ended, durak is " << durak << std::endl;
    last_durak_ = durak;
    rematch_lineup_ = current_lineup_;
    rematch_durak_ = durak;
    auto durak_it = players_.find(durak);
    if(durak_it != players_.end()) {
        durak_it->second.durak = true;
        last_durak_name_ = durak_it->second.name;
    }
    if(ranked_) {
        recordRankedResult(durak);
    }
    for(ClientID id : current_lineup_) {
        if(!players_.count(id)) continue; // left the room (also a ranked forfeit): their streak is gone
        int& streak = streaks_[id];
        streak = id == durak ? std::min(streak, 0) - 1 : std::max(streak, 0) + 1;
    }
    // the watchers go to the lobby, ready to play the next game
    const std::set<ClientID> watchers = watchers_;
    watchers_.clear();
    syncWatchers();
    broadcastPlayerUpdate();

    // the records (ranked games only): the recording is copied before finish() writes and forgets it
    const bool counts = ranked_ && Records::enabled() && recorder_.active();
    const Replays::Recording recording = counts ? recorder_.recording() : Replays::Recording{};
    const std::string replay = recorder_.finish(durak);
    if(counts && !replay.empty()) Records::update(recording, replay, durak, game_accounts_);
    resetLiveAnalysis();
    for(const auto& entry : players_) {
        if(watchers.count(entry.first)) {
            GameStateUpdate lobby;
            lobby.state = GAMESTATE_LOBBY;
            lobby.replay = replay; // they watched it: they can watch the replay (with the live analysis they saw)
            sendTo(entry.first, lobby);
            popup(entry.first, last_durak_name_.empty() ? "The game is over: nobody is the Durak. You can play the next one."
                                                        : "The game is over: " + last_durak_name_ + " is the Durak. You can play the next one.");
            continue;
        }
        GameStateUpdate update;
        update.state = entry.first == durak ? GAMESTATE_DURAK_SCREEN : GAMESTATE_GAME_OVER;
        update.replay = replay;
        sendTo(entry.first, update);
    }
    ready_.clear(); // everyone has to press ready again for the next game (the bots are always ready)
    readyBots();
    broadcastReadyUpdate();
    game_.reset();
    move_state_.clear();
    clearIdleClocks();
    reshuffle_pending_.clear();
    return_deadline_.clear();
    if(!stop_votes_.empty()) { // the game ended during a vote: the vote is over too
        clearStopVote();
        broadcastRoomUpdate();
    }
}

// A player is still in the game while they hold cards or can still draw some. Players who
// already got rid of all their cards are safe and may leave without losing.
bool Room::stillInGame(ClientID client) const {
    if(!game_) {
        return false;
    }
    CardManager* cards = game_->getCardManager();
    if(!cards->getPlayers().count(client)) {
        return false;
    }
    return cards->getNumberOfCardsOnDeck() > 0 || cards->getNumberOfCardsInHand(client) > 0;
}

// Ends a ranked game with the player who left it (or did not move) as the durak, and remembers to warn who left.
void Room::forfeit(ClientID client, const std::string& name, const std::string& user_id, bool left) {
    if(left && !user_id.empty() && leave_warnings.size() < MAX_LEAVE_WARNINGS) {
        leave_warnings.insert(user_id);
    }
    last_durak_name_ = name; // endGame can not look the name up if the player already left the room
    if(game_) {
        Replays::Move move;
        move.type = "forfeit";
        recordMove(client, move, true);
    }
    endGame(client);
}

// Books a finished ranked game into the Durak Ranked Online rating (in the background, see accounts.hpp).
// Every player of a ranked game is a verified Durak Ranked account (guests cannot join ranked rooms).
// Logs only the game reference, never names or account ids.
void Room::recordRankedResult(ClientID durak) {
    if(durak == 0) {
        std::cout << "ranked game " << game_ref_ << ": draw, nothing to book" << std::endl;
        return;
    }

    Accounts::OnlineGame result;
    result.game_ref = game_ref_;
    result.started_at = game_started_at_;
    result.speedrun = speedrun_; // can not change during a game
    for(const auto& [id, user_id] : game_accounts_) {
        if(user_id.empty()) {
            std::cerr << "ranked game " << game_ref_ << ": a player has no account, not booked" << std::endl;
            return;
        }
        result.players.push_back(user_id);
        if(id == durak) {
            result.durak = user_id;
        }
    }
    if(result.durak.empty()) {
        std::cerr << "ranked game " << game_ref_ << ": the durak did not start the game, not booked" << std::endl;
        return;
    }

    if(!Accounts::resultsEnabled()) {
        std::cout << "ranked game " << game_ref_ << ": finished, not booked (DURAK_RANKED_RESULT_SECRET is not set)" << std::endl;
    } else if(!Accounts::recordOnlineGame(result)) {
        std::cerr << "ranked game " << game_ref_ << ": booking queue is full, the result was NOT booked" << std::endl;
    }
}

void Room::backToLobby() {
    rematch_durak_ = 0; // a cancelled game: the next one starts with the lowest trump again
    recorder_.discard(); // a cancelled game (not enough players) is not kept
    resetLiveAnalysis();
    watchers_.clear();
    game_.reset();
    move_state_.clear();
    clearIdleClocks();
    reshuffle_pending_.clear();
    return_deadline_.clear();
    clearStopVote();
    broadcastRoomUpdate();
    ready_.clear();
    readyBots();
    GameStateUpdate lobby;
    lobby.state = GAMESTATE_LOBBY;
    broadcast(lobby);
    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    broadcastConnectionUpdate();
}

// after someone left mid game there might be only one player with cards left
void Room::checkGameStillPlayable() {
    endGameIfOver();
}

void Room::handleAction(ClientID client, const ClientActionEvent& event) {
    switch(event.action) {
        case CLIENTACTION_READY:
            if(game_) return;
            ready_.insert(client);
            broadcastReadyUpdate();
            tryStartGame();
            return;

        case CLIENTACTION_LOBBY: {
            if(game_) return; // only used on the game over screens
            ready_.erase(client);
            GameStateUpdate lobby;
            lobby.state = GAMESTATE_LOBBY;
            sendTo(client, lobby);
            broadcastPlayerUpdate();
            broadcastReadyUpdate();
            broadcastConnectionUpdate();
            return;
        }

        case CLIENTACTION_STOP_YES:
        case CLIENTACTION_STOP_NO:
            voteStop(client, event.action == CLIENTACTION_STOP_YES);
            return;

        case CLIENTACTION_RESHUFFLE:
        case CLIENTACTION_KEEP_HAND:
            answerReshuffle(client, event.action == CLIENTACTION_RESHUFFLE);
            return;

        case CLIENTACTION_OK:
        case CLIENTACTION_PASS_ON:
        case CLIENTACTION_PICK_UP:
            if(!game_ || !game_->getCardManager()->getPlayers().count(client)) return;
            if(waitsForReshuffle(client)) return;
            game_->handleClientActionEvent(std::make_unique<ClientActionEvent>(event), client);
            {
                Replays::Move move;
                move.type = event.action == CLIENTACTION_OK ? "ok" : event.action == CLIENTACTION_PICK_UP ? "pick_up" : "pass_on";
                recordMove(client, move);
            }
            endGameIfOver(); // the game can also end with Done / Pick up (e.g. the last defence was the last card)
            return;
    }
}

bool Room::validatePlayCard(ClientID client, const PlayCardEvent& event) {
    // structure, card values and slot range are already validated in PlayCardEvent::fromJson
    if(!game_->getCardManager()->getPlayers().count(client)) return false;
    if(!game_->getCardManager()->hasCardsInHand(client, event.cards)) {
        popup(client, "Illegal move: those cards are not in your hand");
        return false;
    }
    return true;
}

void Room::handlePlayCard(ClientID client, std::unique_ptr<Message> message) {
    if(!game_) return;
    auto* event = dynamic_cast<PlayCardEvent*>(message.get());
    if(!event || !validatePlayCard(client, *event) || waitsForReshuffle(client)) return;

    Replays::Move move;
    move.type = "play";
    for(const Card& card : event->cards) move.cards.push_back(card.toInt());
    move.slot = static_cast<int>(event->slot);
    game_->handleClientCardEvent(std::move(message), client);
    recordMove(client, move);
    endGameIfOver();
}

// The game is over when the deck is empty and at most one player holds cards: that player is the durak.
// If the last players ran out at the same time nobody is (durak 0, a draw). This used to be checked only
// after card plays and with the battle's role map, which missed endings and could name the wrong durak.
void Room::endGameIfOver() {
    if(!game_) return;
    const auto outcome = game_->result();
    if(outcome) endGame(*outcome);
}

// a chat message goes to everybody in the room, the sender included (their client shows it the same way).
// A quiet message (during a game) is hidden from the players who still play: only the watchers and the
// players who are out (no cards left, nothing to draw) get it, and the sender.
// A reaction (TB, 67, ...) travels the same way; the clients show it over the sender's head, not in the chat.
void Room::chat(ClientID client, const std::string& text, bool quiet, const std::string& reaction) {
    if(!players_.count(client)) return;
    ChatNotify message;
    message.player = client;
    message.text = text;
    message.reaction = reaction;
    message.quiet = quiet && game_;
    if(!message.quiet) {
        broadcast(message);
        return;
    }
    CardManager* cards = game_->getCardManager();
    const bool deck_empty = cards->getNumberOfCardsOnDeck() == 0;
    for(const auto& entry : players_) {
        const ClientID id = entry.first;
        const bool playing = cards->getPlayers().count(id) && !watchers_.count(id)
                             && !(deck_empty && cards->getPlayerHand(id).empty());
        if(id == client || !playing) sendTo(id, message);
    }
}

////////////////////
// bots and room settings
////////////////////

void Room::edit(ClientID client, const ClientRoomEditEvent& event) {
    if(!players_.count(client) || bots_.count(client)) return;
    if(event.edit == ROOMEDIT_SHOW_CARDS || event.edit == ROOMEDIT_HIDE_CARDS) { // also during a game
        setShowCards(client, event.edit == ROOMEDIT_SHOW_CARDS);
        return;
    }
    if(event.edit == ROOMEDIT_OPEN || event.edit == ROOMEDIT_PRIVATE) { // also during a game
        setOpen(client, event.edit == ROOMEDIT_OPEN);
        return;
    }
    if(game_) {
        popup(client, "This can only be changed in the lobby, between games.");
        return;
    }
    switch(event.edit) {
        case ROOMEDIT_ADD_BOT: addBot(client); return;
        case ROOMEDIT_REMOVE_BOT: removeBot(client, event.player); return;
        case ROOMEDIT_CASUAL: setRanked(client, false); return;
        case ROOMEDIT_RANKED: setRanked(client, true); return;
        case ROOMEDIT_DECK_52: setDeck(client, DurakServer::DECK_SIZE); return;
        case ROOMEDIT_DECK_36: setDeck(client, DurakServer::SMALL_DECK_SIZE); return;
        case ROOMEDIT_SPEEDRUN_ON: setSpeedrun(client, true); return;
        case ROOMEDIT_SPEEDRUN_OFF: setSpeedrun(client, false); return;
        case ROOMEDIT_SHOW_CARDS:
        case ROOMEDIT_HIDE_CARDS:
        case ROOMEDIT_OPEN:
        case ROOMEDIT_PRIVATE:
        case ROOMEDIT_REMOVE_OFFLINE: // handled by msg_handler.cpp (it ends the session too)
        case ROOMEDIT_count: return;
    }
}

void Room::syncWatchers() {
    if(!game_) return;
    CardManager* cards = game_->getCardManager();
    cards->setWatchers(watchers_);
    cards->setShownHands(ranked_ ? show_cards_ : cards->getPlayers());
}

void Room::setShowCards(ClientID client, bool show) {
    if(show == (show_cards_.count(client) > 0)) return;
    if(show) show_cards_.insert(client);
    else show_cards_.erase(client);
    broadcastPlayerUpdate();
    if(game_) {
        syncWatchers();
        game_->getCardManager()->cardUpdate(); // the watchers see (or stop seeing) the hand right away
        syncLiveAnalysis(); // ... and the live analysis pauses or goes on
    }
}

////////////////////
// live analysis
////////////////////

void Room::recordMove(ClientID by, const Replays::Move& move, bool force) {
    restartMoveTimer(std::chrono::steady_clock::now());
    updateIdleClocks(std::chrono::steady_clock::now());
    if(!game_) return;
    recorder_.record(*game_, by, move, force);
    syncLiveAnalysis();
}

std::set<ClientID> Room::liveViewers() const {
    std::set<ClientID> viewers;
    if(!game_) return viewers;
    const std::set<ClientID>& playing = game_->getCardManager()->getPlayers();
    for(const auto& entry : players_) {
        const ClientID id = entry.first;
        if(bots_.count(id)) continue;
        if(watchers_.count(id) || (playing.count(id) && !stillInGame(id))) viewers.insert(id);
    }
    return viewers;
}

std::vector<ClientID> Room::liveHiding() const {
    std::vector<ClientID> hiding;
    if(!ranked_ || !game_) return hiding;
    for(ClientID id : game_->getCardManager()->getPlayers()) {
        if(stillInGame(id) && !show_cards_.count(id)) hiding.push_back(id);
    }
    return hiding;
}

void Room::syncLiveAnalysis() {
    if(!game_ || !recorder_.active()) return;
    const std::set<ClientID> viewers = liveViewers();
    // forget the viewers who are gone (they get everything again if they come back)
    for(auto it = live_sent_.begin(); it != live_sent_.end();) it = viewers.count(it->first) ? std::next(it) : live_sent_.erase(it);
    for(auto it = live_paused_.begin(); it != live_paused_.end();) it = viewers.count(*it) ? std::next(it) : live_paused_.erase(it);
    if(viewers.empty()) return;

    const std::vector<ClientID> hiding = liveHiding();
    if(!hiding.empty()) {
        const bool changed = hiding != live_hiding_;
        live_hiding_ = hiding;
        for(ClientID viewer : viewers) {
            if(!live_paused_.insert(viewer).second && !changed) continue; // already told
            LiveAnalysisUpdate update;
            update.paused = true;
            update.hiding = hiding;
            sendTo(viewer, update);
        }
        return;
    }

    const std::size_t steps = recorder_.size();
    for(ClientID viewer : viewers) {
        const bool resumed = live_paused_.erase(viewer) > 0;
        const auto sent = live_sent_.find(viewer);
        const std::size_t from = sent == live_sent_.end() ? 0 : sent->second;
        if(sent != live_sent_.end() && from >= steps && !resumed) continue; // nothing new
        LiveAnalysisUpdate update;
        update.data = recorder_.live(from);
        sendTo(viewer, update);
        live_sent_[viewer] = steps;
    }
    if(!live_watched_) { // the players see a notice that somebody can see every hand and the analysis
        live_watched_ = true;
        broadcastPlayerUpdate();
    }
}

void Room::resetLiveAnalysis() {
    live_sent_.clear();
    live_paused_.clear();
    live_hiding_.clear();
    live_watched_ = false;
}

void Room::addBot(ClientID by) {
    if(ranked_) {
        popup(by, "Bots can only play in casual rooms. Switch the room to casual first.");
        return;
    }
    if(isFull()) {
        popup(by, "The room is full.");
        return;
    }
    std::string name = "Bot";
    for(const char* candidate : BOT_NAMES) {
        bool taken = false;
        for(const auto& entry : players_) taken = taken || entry.second.name == candidate;
        if(!taken) { name = candidate; break; }
    }
    const ClientID bot = next_bot_id++;
    players_[bot] = Player{name, bot, false, ""};
    bots_.insert(bot);
    ready_.insert(bot);
    std::cout << "room " << code_ << ": bot " << bot << " added" << std::endl;
    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    broadcastConnectionUpdate();
    tryStartGame(); // everybody else might already be ready
}

void Room::removeBot(ClientID by, ClientID bot) {
    if(!bots_.count(bot)) return;
    (void)by;
    players_.erase(bot);
    bots_.erase(bot);
    ready_.erase(bot);
    std::cout << "room " << code_ << ": bot " << bot << " removed" << std::endl;
    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    tryStartGame();
}

void Room::setRanked(ClientID by, bool ranked) {
    if(ranked == ranked_) return;
    if(ranked) {
        if(deck_size_ != DurakServer::DECK_SIZE) {
            popup(by, "Ranked games are played with 52 cards. Switch to 52 cards first.");
            return;
        }
        if(!bots_.empty()) {
            popup(by, "Remove the bots first: they can not play ranked games.");
            return;
        }
        for(const auto& entry : players_) {
            if(entry.second.user_id.empty()) {
                popup(by, "Everyone has to be signed in with Durak Ranked for a ranked room.");
                return;
            }
        }
    }
    ranked_ = ranked;
    // nobody should start a game in a mode they did not agree to
    ready_.clear();
    readyBots();
    std::cout << "room " << code_ << ": now " << (ranked_ ? "ranked" : "casual") << std::endl;
    const auto who = players_.find(by);
    broadcastPopup((who != players_.end() ? who->second.name : std::string("Someone")) +
                   (ranked_ ? " made the room ranked: the games count for the Durak Ranked rating."
                            : " made the room casual: the games do not count for the rating, guests and bots can join."));
    for(const auto& entry : players_) sendRoomUpdate(entry.first);
    broadcastPlayerUpdate();
    broadcastReadyUpdate();
}

void Room::setDeck(ClientID by, unsigned deck_size) {
    if(deck_size == deck_size_) return;
    if(deck_size == DurakServer::SMALL_DECK_SIZE) {
        if(ranked_) { // the rating is for 52 cards
            popup(by, "Only casual rooms can play with 36 cards. Switch the room to casual first.");
            return;
        }
        if(tutorial_) {
            popup(by, "Learn to play uses 52 cards.");
            return;
        }
        if(players_.size() > DurakServer::MAX_PLAYERS_SMALL_DECK) {
            popup(by, "36 cards are for 2 to 5 players.");
            return;
        }
    }
    deck_size_ = deck_size;
    // nobody should start a game with a deck they did not agree to
    ready_.clear();
    readyBots();
    std::cout << "room " << code_ << ": now " << deck_size_ << " cards" << std::endl;
    const auto who = players_.find(by);
    broadcastPopup((who != players_.end() ? who->second.name : std::string("Someone")) +
                   (deck_size_ == DurakServer::SMALL_DECK_SIZE ? " switched to 36 cards: 6 up to Ace, for 2 to 5 players."
                                                               : " switched to 52 cards: 2 up to Ace."));
    broadcastRoomUpdate();
    broadcastReadyUpdate();
}

void Room::setSpeedrun(ClientID by, bool speedrun) {
    if(speedrun == speedrun_ || tutorial_) return; // a new player needs time to read the hints
    speedrun_ = speedrun;
    // nobody should start a game with a clock they did not agree to
    ready_.clear();
    readyBots();
    std::cout << "room " << code_ << ": speedrun " << (speedrun_ ? "on" : "off") << std::endl;
    const auto who = players_.find(by);
    const std::string name = who != players_.end() ? who->second.name : std::string("Someone");
    if(speedrun_) {
        broadcastPopup(name + " switched to speedrun: " + std::to_string(DurakServer::SPEEDRUN_MOVE_SECONDS) + " seconds for every move.");
    } else {
        broadcastPopup(name + " switched speedrun off.");
    }
    broadcastRoomUpdate();
    broadcastReadyUpdate();
}

// an open room is listed on the home screen of everybody who is not in a room (the list is asked for
// by the clients, see handleRoomListRequest in msg_handler.cpp), a private one only takes the invite code
void Room::setOpen(ClientID by, bool open) {
    if(open == open_) return;
    open_ = open;
    std::cout << "room " << code_ << ": now " << (open_ ? "open" : "private") << std::endl;
    const auto who = players_.find(by);
    broadcastPopup((who != players_.end() ? who->second.name : std::string("Someone")) +
                   (open_ ? " opened the room: it is listed under Open rooms and anyone can join."
                          : " made the room private: only people with the invite code can join."));
    for(const auto& entry : players_) sendRoomUpdate(entry.first);
}

// what a move can change, apart from Done: the hands, the table, the deck, the roles and whether the defender picks up
std::string Room::tableFingerprint() {
    CardManager* cards = game_->getCardManager();
    std::string text;
    for(ClientID id : cards->getPlayers()) {
        text += std::to_string(id) + ':';
        for(const Card& card : cards->getPlayerHand(id)) text += std::to_string(card.toInt()) + ',';
        text += ';';
    }
    for(const auto& [attack, defense] : cards->getMiddle()) {
        text += (attack ? std::to_string(attack->toInt()) : "-") + '/' + (defense ? std::to_string(defense->toInt()) : "-") + ' ';
    }
    text += std::to_string(cards->getNumberOfCardsOnDeck());
    if(Battle* battle = game_->getCurrentBattle()) {
        text += battle->pickedUp() ? 'P' : 'p';
        for(const auto& [id, role] : battle->getPlayerRolesMap()) text += std::to_string(id) + '=' + std::to_string(role) + ' ';
    }
    return text;
}

// everything a move can change
std::string Room::gameFingerprint() {
    std::string text = tableFingerprint();
    if(Battle* battle = game_->getCurrentBattle()) {
        text += battle->donePressed(ATTACKER) ? 'A' : 'a';
        text += battle->donePressed(CO_ATTACKER) ? 'C' : 'c';
    }
    return text;
}

// a bot tries a move: it counts (and is recorded) only if the game took it, otherwise nothing is sent
bool Room::tryBotCard(ClientID bot, const Card& card, CardSlot slot) {
    if(!game_) return false;
    const std::string before = gameFingerprint();
    auto event = std::make_unique<PlayCardEvent>();
    event->cards.insert(card);
    event->slot = slot;
    Network::holdMessages();
    game_->handleClientCardEvent(std::move(event), bot);
    const bool moved = gameFingerprint() != before;
    Network::releaseMessages(moved);
    if(!moved) return false;
    Replays::Move move;
    move.type = "play";
    move.cards.push_back(card.toInt());
    move.slot = static_cast<int>(slot);
    recordMove(bot, move);
    endGameIfOver();
    return true;
}

bool Room::tryBotAction(ClientID bot, ClientAction action) {
    if(!game_) return false;
    const std::string before = gameFingerprint();
    auto event = std::make_unique<ClientActionEvent>();
    event->action = action;
    Network::holdMessages();
    game_->handleClientActionEvent(std::move(event), bot);
    const bool moved = gameFingerprint() != before;
    Network::releaseMessages(moved);
    if(!moved) return false;
    Replays::Move move;
    move.type = action == CLIENTACTION_OK ? "ok" : action == CLIENTACTION_PICK_UP ? "pick_up" : "pass_on";
    recordMove(bot, move);
    endGameIfOver();
    return true;
}

// every bot gets one move per second (if it has one)
void Room::playBots() {
    if(!game_ || bots_.empty() || !reshuffle_pending_.empty()) return;
    if(tutorial_) { // slower, and one bot at a time: the learner can follow every move
        if(bot_pause_ > 0) { bot_pause_--; return; }
        for(ClientID bot : std::set<ClientID>(bots_)) {
            if(!game_) return;
            if(game_->getCardManager()->getPlayers().count(bot) && botMove(bot)) { // a move the game took
                bot_pause_ = DurakServer::TUTORIAL_BOT_SECONDS - 1;
                return;
            }
        }
        return;
    }
    const std::set<ClientID> bots = bots_;
    for(ClientID bot : bots) {
        if(!game_) return; // the game ended
        if(game_->getCardManager()->getPlayers().count(bot)) botMove(bot);
    }
}

// The rules of thumb of the example bot "Simple" (web/js/arena/bots/simple.js): defend with the
// cheapest card that beats the attack (pick up rather than waste high trumps early), attack with the
// cheapest card, throw in cheap cards (any card at the end of the game), then press Done.
bool Room::botMove(ClientID bot) {
    // between two rounds there is no battle: the attacker's first card starts the next one (Game creates
    // it). Waiting for a battle here hung the game whenever a bot had to start the next attack.
    Battle* battle = game_->getCurrentBattle();
    CardManager* cards = game_->getCardManager();
    const auto roles = battle ? battle->getPlayerRolesMap() : game_->getPlayerRoles();
    const auto role_it = roles.find(bot);
    if(role_it == roles.end()) return false;
    const PlayerRole role = role_it->second;

    std::vector<Card> hand = cards->getPlayerHand(bot);
    if(hand.empty()) return false;
    const Suit trump = cards->getTrump();
    auto worth = [trump](const Card& card) { return static_cast<int>(card.rank) + (card.suit == trump ? 13 : 0); };
    std::sort(hand.begin(), hand.end(), [&worth](const Card& a, const Card& b) { return worth(a) < worth(b); });

    const auto middle = cards->getMiddle();
    bool table_empty = true;
    bool open = false; // an attack that is not beaten yet
    std::set<Rank> ranks_on_table;
    for(const auto& [attack, defense] : middle) {
        if(attack) { table_empty = false; ranks_on_table.insert(attack->rank); }
        if(defense) ranks_on_table.insert(defense->rank);
        if(attack && !defense) open = true;
    }
    const bool late_game = cards->getNumberOfCardsOnDeck() == 0;
    if(!battle && !table_empty) return false; // can not happen: the table is cleared when a round ends

    if(role == DEFENDER) {
        if(!open || battle->pickedUp()) return false;
        if(tryBotAction(bot, CLIENTACTION_PASS_ON)) return true; // reflecting only shows a trump
        // every open attack needs a card; if one can not be beaten, pick up
        std::set<int> used;
        std::optional<std::pair<Card, CardSlot>> first;
        bool high_trump = false;
        for(std::size_t slot = 0; slot < middle.size() && slot < 6; slot++) {
            if(!middle[slot].first || middle[slot].second) continue;
            std::optional<Card> beat;
            for(const Card& card : hand) {
                if(!used.count(card.toInt()) && cards->compareCards(*middle[slot].first, card)) { beat = card; break; }
            }
            if(!beat) return tryBotAction(bot, CLIENTACTION_PICK_UP);
            used.insert(beat->toInt());
            high_trump = high_trump || (beat->suit == trump && beat->rank >= RANK_JACK);
            if(!first) first = std::make_pair(*beat, static_cast<CardSlot>(slot));
        }
        if(high_trump && cards->getNumberOfCardsOnDeck() > 8 && tryBotAction(bot, CLIENTACTION_PICK_UP)) return true;
        if(first && tryBotCard(bot, first->first, first->second)) return true;
        // the rules above did not find a move the game takes: any card on any open attack, else pick up
        for(std::size_t slot = 0; slot < middle.size() && slot < 6; slot++) {
            if(!middle[slot].first || middle[slot].second) continue;
            for(const Card& card : hand) if(tryBotCard(bot, card, static_cast<CardSlot>(slot))) return true;
        }
        return tryBotAction(bot, CLIENTACTION_PICK_UP);
    }

    if(role != ATTACKER && role != CO_ATTACKER) return false;
    if(table_empty) {
        if(role != ATTACKER) return false;
        for(const Card& card : hand) if(tryBotCard(bot, card, CARDSLOT_1)) return true; // the cheapest the game takes
        return false;
    }
    // throw in: cheap cards of a rank on the table (any card at the end of the game)
    for(const Card& card : hand) {
        if(!ranks_on_table.count(card.rank)) continue;
        if(!late_game && (card.suit == trump || card.rank >= RANK_JACK)) continue;
        if(tryBotCard(bot, card, CARDSLOT_1)) return true;
    }
    // nothing more to give: Done, once the defender is finished (or picks up)
    if((!open || battle->pickedUp()) && !battle->donePressed(role)) return tryBotAction(bot, CLIENTACTION_OK);
    return false;
}

////////////////////
// speedrun: the time for a move (see room.hpp)
////////////////////

std::set<ClientID> Room::waitingFor() const {
    std::set<ClientID> waiting;
    if(!game_) return waiting;
    Battle* battle = game_->getCurrentBattle(); // none between two rounds: the attacker's first card starts the next
    CardManager* cards = game_->getCardManager();
    bool table_empty = true;
    bool open = false; // an attack that is not beaten yet
    for(const auto& [attack, defense] : cards->getMiddle()) {
        if(attack) table_empty = false;
        if(attack && !defense) open = true;
    }
    for(const auto& [id, role] : battle ? battle->getPlayerRolesMap() : game_->getPlayerRoles()) {
        if(!players_.count(id) || cards->getNumberOfCardsInHand(id) == 0) continue;
        if(!battle || table_empty) {
            if(role == ATTACKER) waiting.insert(id);
        } else if(open && !battle->pickedUp()) {
            if(role == DEFENDER) waiting.insert(id);
        } else if((role == ATTACKER || role == CO_ATTACKER) && !battle->donePressed(role)) {
            waiting.insert(id);
        }
    }
    return waiting;
}

bool Room::moveFor(ClientID client) {
    // the game refuses what does not fit: only a defender can pick up, only an attacker is done
    if(tryBotAction(client, CLIENTACTION_PICK_UP) || tryBotAction(client, CLIENTACTION_OK)) return true;
    CardManager* cards = game_->getCardManager();
    std::vector<Card> hand = cards->getPlayerHand(client);
    const Suit trump = cards->getTrump();
    auto worth = [trump](const Card& card) { return static_cast<int>(card.rank) + (card.suit == trump ? 13 : 0); };
    std::sort(hand.begin(), hand.end(), [&worth](const Card& a, const Card& b) { return worth(a) < worth(b); });
    for(const Card& card : hand) {
        if(tryBotCard(client, card, CARDSLOT_1)) return true;
    }
    return false;
}

void Room::restartMoveTimer(std::chrono::steady_clock::time_point now) {
    if(!speedrun_ || !game_ || !reshuffle_pending_.empty()) return;
    const std::string state = gameFingerprint();
    if(state == move_state_) return;
    move_state_ = state;
    move_deadline_ = now + std::chrono::seconds(DurakServer::SPEEDRUN_MOVE_SECONDS);
    broadcastRoomUpdate(); // the clock on everybody's screen
}

// once per second
void Room::checkMoveTimer(std::chrono::steady_clock::time_point now) {
    restartMoveTimer(now); // usually done right after the move
    if(move_state_.empty() || now < move_deadline_) return;
    move_state_.clear(); // the time starts again, also if no move was possible
    for(ClientID id : waitingFor()) {
        if(!game_) return; // the last move ended the game
        if(!waitingFor().count(id)) continue; // the move for somebody else ended the round
        const std::string name = players_.at(id).name;
        if(!moveFor(id)) continue;
        std::cout << "room " << code_ << ": moved for client " << id << " (too slow)" << std::endl;
        broadcastPopup(name + " took too long: the server moved for them.");
    }
    move_state_.clear();
    restartMoveTimer(now);
}

////////////////////
// ranked: who does not move loses (see room.hpp)
////////////////////

void Room::clearIdleClocks() {
    idle_clocks_.clear();
    idle_table_.clear();
    idle_warned_.clear();
}

// after every move and once per second: a clock for everybody the game waits for, and who has to be warned
void Room::updateIdleClocks(std::chrono::steady_clock::time_point now) {
    if(!ranked_ || speedrun_ || !game_ || !reshuffle_pending_.empty()) return;
    const std::string table = tableFingerprint();
    if(table != idle_table_) { // somebody moved: a new situation, the whole time again
        idle_table_ = table;
        idle_clocks_.clear();
    }
    const std::set<ClientID> waiting = waitingFor();
    for(auto it = idle_clocks_.begin(); it != idle_clocks_.end();) it = waiting.count(it->first) ? std::next(it) : idle_clocks_.erase(it);
    for(ClientID id : waiting) idle_clocks_.try_emplace(id, IdleClock{now + std::chrono::seconds(DurakServer::RANKED_IDLE_SECONDS)});

    std::map<ClientID, std::chrono::steady_clock::time_point> warned;
    for(const auto& [id, clock] : idle_clocks_) {
        if(offline_.count(id)) continue; // they have RANKED_RECONNECT_SECONDS to come back, everybody was told
        if(clock.deadline - now <= std::chrono::seconds(DurakServer::RANKED_IDLE_WARNING_SECONDS)) warned[id] = clock.deadline;
    }
    if(warned == idle_warned_) return;
    idle_warned_ = warned;
    broadcastRoomUpdate(); // the clock on everybody's screen (or it goes away)
}

// once per second
void Room::checkIdlePlayers(std::chrono::steady_clock::time_point now) {
    updateIdleClocks(now); // usually done right after the move
    if(!game_) return;
    // there is only one durak: whoever the game waited for first, and of two attackers the first one
    Battle* battle = game_->getCurrentBattle();
    const auto roles = battle ? battle->getPlayerRolesMap() : game_->getPlayerRoles();
    ClientID loser = 0;
    for(const auto& [id, clock] : idle_clocks_) {
        if(now < clock.deadline || offline_.count(id)) continue;
        const auto role = roles.find(id);
        if(loser == 0 || clock.deadline < idle_clocks_.at(loser).deadline ||
           (clock.deadline == idle_clocks_.at(loser).deadline && role != roles.end() && role->second == ATTACKER)) loser = id;
    }
    if(loser == 0) return;
    const Player player = players_.at(loser);
    std::cout << "room " << code_ << ": client " << loser << " did not move in time" << std::endl;
    broadcastPopup(player.name + " did not move for " + std::to_string(DurakServer::RANKED_IDLE_SECONDS / 60) + " minutes and counts as the Durak.");
    forfeit(loser, player.name, player.user_id, false); // ends the game
}

////////////////////
// ending a game together (see room.hpp)
////////////////////

// everybody who plays (or played) this game and is here: not the bots, not the watchers, not who is
// offline (they can not answer; a ranked player who does not come back loses anyway)
std::set<ClientID> Room::stopVoters() const {
    std::set<ClientID> voters;
    if(!game_) return voters;
    for(ClientID id : game_->getCardManager()->getPlayers()) {
        if(players_.count(id) && !bots_.count(id) && !watchers_.count(id) && !offline_.count(id)) voters.insert(id);
    }
    return voters;
}

void Room::clearStopVote() {
    stop_votes_.clear();
}

void Room::voteStop(ClientID client, bool yes) {
    if(!game_ || !stopVoters().count(client)) return;
    const auto now = std::chrono::steady_clock::now();
    const std::string name = players_.at(client).name;

    if(!yes) {
        if(stop_votes_.empty()) return;
        clearStopVote();
        stop_blocked_until_ = now + std::chrono::seconds(DurakServer::STOP_VOTE_PAUSE_SECONDS);
        broadcastPopup(name + " wants to play on: the game continues.");
        broadcastRoomUpdate();
        return;
    }

    if(stop_votes_.empty()) { // a new vote
        if(now < stop_blocked_until_) {
            popup(client, "The last vote just failed. Wait a few seconds before asking again.");
            return;
        }
        stop_deadline_ = now + std::chrono::seconds(DurakServer::STOP_VOTE_SECONDS);
        stop_votes_.insert(client);
        std::cout << "room " << code_ << ": vote to end the game" << std::endl;
        for(const auto& entry : players_) {
            if(entry.first == client) continue;
            popup(entry.first, name + " wants to end the game without a result (nobody loses Elo). Everyone has " +
                               std::to_string(DurakServer::STOP_VOTE_SECONDS) + " seconds to agree.");
        }
    } else if(!stop_votes_.insert(client).second) {
        return; // agreed already
    }
    checkStopVote(now);
    if(!stop_votes_.empty()) broadcastRoomUpdate();
}

// called after every vote and once per second: everybody agreed, or the time is up
void Room::checkStopVote(std::chrono::steady_clock::time_point now) {
    if(stop_votes_.empty()) return;
    if(!game_) {
        clearStopVote();
        return;
    }
    const std::set<ClientID> voters = stopVoters();
    // who left or went offline does not count any more (and their earlier "yes" neither)
    const std::size_t votes_before = stop_votes_.size();
    for(auto it = stop_votes_.begin(); it != stop_votes_.end();) {
        if(voters.count(*it)) ++it;
        else it = stop_votes_.erase(it);
    }
    if(stop_votes_.empty()) {
        broadcastRoomUpdate();
        return;
    }
    if(stop_votes_.size() != votes_before) broadcastRoomUpdate();
    if(std::includes(stop_votes_.begin(), stop_votes_.end(), voters.begin(), voters.end())) {
        std::cout << "room " << code_ << ": game ended by agreement, no result" << std::endl;
        broadcastPopup("Everybody agreed: the game ends without a result. Nobody loses Elo.");
        backToLobby(); // no durak, nothing booked, the replay is dropped; watchers join the lobby
        return;
    }
    if(now >= stop_deadline_) {
        clearStopVote();
        stop_blocked_until_ = now + std::chrono::seconds(DurakServer::STOP_VOTE_PAUSE_SECONDS);
        broadcastPopup("Not everybody agreed in time: the game continues.");
        broadcastRoomUpdate();
    }
}

std::string Room::playerName(ClientID client) const {
    auto it = players_.find(client);
    return it == players_.end() ? "" : it->second.name;
}

std::string Room::bugReportJson() const {
    rapidjson::Document doc;
    doc.SetObject();
    auto& a = doc.GetAllocator();
    doc.AddMember("code", rapidjson::Value(code_.c_str(), a), a);
    doc.AddMember("ranked", ranked_, a);
    doc.AddMember("open", open_, a);
    doc.AddMember("tutorial", tutorial_, a);
    doc.AddMember("game_running", gameRunning(), a);
    rapidjson::Value players(rapidjson::kArrayType);
    for(const auto& [id, player] : players_) {
        rapidjson::Value entry(rapidjson::kObjectType);
        entry.AddMember("id", id, a);
        entry.AddMember("name", rapidjson::Value(player.name.c_str(), a), a);
        entry.AddMember("signed_in", !player.user_id.empty(), a);
        entry.AddMember("bot", isBot(id), a);
        entry.AddMember("watching", isWatching(id), a);
        entry.AddMember("offline", isOffline(id), a);
        entry.AddMember("ready", ready_.count(id) > 0, a);
        entry.AddMember("shows_cards", show_cards_.count(id) > 0, a);
        players.PushBack(entry, a);
    }
    doc.AddMember("players", players, a);
    if(recorder_.active()) {
        doc.AddMember("replay_id", rapidjson::Value(recorder_.id().c_str(), a), a);
        // the recording so far: the deal (every hand) and every move since, as in a replay file
        rapidjson::Document recording(&a);
        const std::string live = recorder_.live(0);
        if(!recording.Parse(live.c_str(), live.size()).HasParseError()) {
            rapidjson::Value copy(recording, a);
            doc.AddMember("recording", copy, a);
        }
    }
    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
    doc.Accept(writer);
    return std::string(buffer.GetString(), buffer.GetSize());
}
