#include "../include/room.hpp"
#include "../include/accounts.hpp"

#include <Networking/secure_random.hpp>

#include <chrono>
#include <ctime>
#include <vector>

namespace {
    // accounts that left a ranked game and have not seen the warning yet (kept until the server restarts)
    std::set<std::string> leave_warnings;
    constexpr std::size_t MAX_LEAVE_WARNINGS = 10000;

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

Room::Room(std::string code, bool ranked, bool open) : code_(std::move(code)), ranked_(ranked), open_(open) {}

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
    update.open = open_;
    sendTo(client, update);
}

void Room::broadcastPlayerUpdate() {
    PlayerUpdate update;
    for(const auto& [id, player] : players_) {
        update.player_names[id] = player.name;
        if(!player.user_id.empty()) update.accounts.insert(id);
    }
    update.player_count = players_.size();
    update.durak = last_durak_;
    update.durak_name = last_durak_name_;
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
    std::cout << "room " << code_ << ": client " << client << " joined" << std::endl;

    sendRoomUpdate(client);
    GameStateUpdate lobby;
    lobby.state = GAMESTATE_LOBBY;
    sendTo(client, lobby);

    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    broadcastConnectionUpdate();
}

void Room::leave(ClientID client) {
    auto it = players_.find(client);
    if(it == players_.end()) return;
    const std::string name = it->second.name;
    const std::string user_id = it->second.user_id;
    const bool was_playing = stillInGame(client);

    players_.erase(it);
    ready_.erase(client);
    offline_.erase(client);
    return_deadline_.erase(client);
    std::cout << "room " << code_ << ": client " << client << " left" << std::endl;

    if(players_.empty()) {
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

    if(game_ && players_.size() < DurakServer::MIN_PLAYERS) {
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
        recorder_.record(*game_, client, move, true);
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

    sendRoomUpdate(client);
    GameStateUpdate state;
    state.state = game_ ? GAMESTATE_GAME : GAMESTATE_LOBBY;
    sendTo(client, state);

    broadcastPlayerUpdate();
    broadcastReadyUpdate();
    broadcastConnectionUpdate();
    if(game_) game_->resync();
    if(takeLeaveWarning(it->second.user_id)) {
        popup(client, LEAVE_WARNING);
    }
}

void Room::tick(std::chrono::steady_clock::time_point now) {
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
    if(players_.size() < DurakServer::MIN_PLAYERS) return;
    if(ready_.size() != players_.size() || !offline_.empty()) return;

    std::cout << "room " << code_ << ": starting a new game" << std::endl;
    std::set<ClientID> player_ids;
    std::map<ClientID, std::string> names;
    for(const auto& [id, player] : players_) {
        player_ids.insert(id);
        names[id] = player.name;
    }

    const ClientID first_attacker = firstAttacker(player_ids);
    current_lineup_ = player_ids;
    last_durak_ = 0;
    last_durak_name_.clear();
    game_accounts_.clear();
    return_deadline_.clear();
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
    game_ = std::make_unique<Game>(player_ids, names, first_attacker);
    recorder_.start(*game_, names, ranked_);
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
    broadcastPlayerUpdate();

    const std::string replay = recorder_.finish(durak);
    for(const auto& entry : players_) {
        GameStateUpdate update;
        update.state = entry.first == durak ? GAMESTATE_DURAK_SCREEN : GAMESTATE_GAME_OVER;
        update.replay = replay;
        sendTo(entry.first, update);
    }
    ready_.clear(); // everyone has to press ready again for the next game
    broadcastReadyUpdate();
    game_.reset();
    return_deadline_.clear();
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

// Ends a ranked game with the player who left it as the durak, and remembers to warn them.
void Room::forfeit(ClientID client, const std::string& name, const std::string& user_id) {
    if(!user_id.empty() && leave_warnings.size() < MAX_LEAVE_WARNINGS) {
        leave_warnings.insert(user_id);
    }
    last_durak_name_ = name; // endGame can not look the name up if the player already left the room
    if(game_) {
        Replays::Move move;
        move.type = "forfeit";
        recorder_.record(*game_, client, move, true);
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
    game_.reset();
    return_deadline_.clear();
    ready_.clear();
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

        case CLIENTACTION_OK:
        case CLIENTACTION_PASS_ON:
        case CLIENTACTION_PICK_UP:
            if(!game_ || !game_->getCardManager()->getPlayers().count(client)) return;
            game_->handleClientActionEvent(std::make_unique<ClientActionEvent>(event), client);
            {
                Replays::Move move;
                move.type = event.action == CLIENTACTION_OK ? "ok" : event.action == CLIENTACTION_PICK_UP ? "pick_up" : "pass_on";
                recorder_.record(*game_, client, move);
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
    if(!event || !validatePlayCard(client, *event)) return;

    Replays::Move move;
    move.type = "play";
    for(const Card& card : event->cards) move.cards.push_back(card.toInt());
    move.slot = static_cast<int>(event->slot);
    game_->handleClientCardEvent(std::move(message), client);
    recorder_.record(*game_, client, move);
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

// a chat message goes to everybody in the room, the sender included (their client shows it the same way)
void Room::chat(ClientID client, const std::string& text) {
    if(!players_.count(client)) return;
    ChatNotify message;
    message.player = client;
    message.text = text;
    broadcast(message);
}
