#include "../include/battle.hpp"
#include "Networking/util.hpp"
#include "../include/server.hpp"

const std::set<ClientID>& Battle::audience() const {
    return card_manager_ptr_->getPlayers();
}

Battle::Battle(BattleType btype, std::map<ClientID, PlayerRole> players, CardManager &card_manager, std::set<ClientID> finished_players) : 
                                    btype_(btype), players_bs_(players), card_manager_ptr_(&card_manager),
                                    finished_players_(finished_players), curr_attacks_(0){
    
    switch(btype_) {
        case BATTLETYPE_FIRST:
            first_battle_ = true;
            break;
        case BATTLETYPE_NORMAL:
            first_battle_ = false;
            break;
        case BATTLETYPE_ENDGAME:
            first_battle_ = false;
            // here it should set a flag so that if the second to last player plays his last card/s
            // then the battle and game should end (not while there are cards to draw: games of two players)
            move_could_end_game_ = deckIsEmpty();
            break;
        default:
            first_battle_ = false;
            break;
    }

    phase_ = BATTLEPHASE_FIRST_ATTACK;

    // max_attacks_ = first battle ? 5 : 6;
    if(first_battle_){
        max_attacks_ = 5;
    }
    // if in the endgame, where players have less than 6 cards on hand
    else if(card_manager_ptr_->getPlayerHand(getCurrentDefender()).size() < 6){
        max_attacks_ = card_manager_ptr_->getPlayerHand(getCurrentDefender()).size();
    } else {
        max_attacks_ = 6;
    }
    battle_done_ = false;

    BattleStateUpdate bsu_msg;
    // set the first attacker pointer to the one that attacks first
    // while iterating prepare the message BattleStateUpdate to send to the client
    // we first iterate through to set the first attacker
    for(ClientID c : audience()){
        if(players_bs_.find(c) != players_bs_.end()){
            if(players_bs_[c] == ATTACKER){
                // was a pointer to a local variable (dangling); now owned by the battle
                first_attacker_storage_ = std::make_shared<std::pair<const ClientID, PlayerRole>>(c, players_bs_[c]);
                first_attacker_ = first_attacker_storage_.get();
                bsu_msg.attackers.push_front(c);
                attack_order_.push_front(c);
            } else if(players_bs_[c] == DEFENDER){
                bsu_msg.defender = c;
            } else if(players_bs_[c] == CO_ATTACKER){
                bsu_msg.attackers.push_back(c);
                attack_order_.push_back(c);
            } else if(players_bs_[c] == IDLE || players_bs_[c] == FINISHED){
                bsu_msg.idle.push_back(c);
            }
        } else{
            bsu_msg.idle.push_back(c);
        }
    }
    // then we iterate through another time to ensure the co attacker is appended to the list and does not come in front of the attacker

    for(ClientID c : audience()){
        Network::sendMessage(std::make_unique<BattleStateUpdate>(bsu_msg), c); //maybe make function to broadcast to all
    }
    for(ClientID c : card_manager_ptr_->getWatchers()){
        Network::sendMessage(std::make_unique<BattleStateUpdate>(bsu_msg), c);
    }

    updateAvailableAction();

};

Battle::~Battle() = default;

void sendPopup(std::string message, ClientID clientID) {
    PopupNotify popup;
    popup.message = message;
    Network::sendMessage(std::make_unique<PopupNotify>(popup), clientID);
}

void Battle::sendBattleStateUpdate(){
    if(players_bs_.size() == 0) return;

    BattleStateUpdate bsu_msg;
    bsu_msg.defender = 0;
    // set the first attacker pointer to the one that attacks first
    // while iterating prepare the message BattleStateUpdate to send to the client
    // we first iterate through to set the first attacker
    for(ClientID c : audience()){
        if(players_bs_.find(c) != players_bs_.end()){
            if(players_bs_[c] == ATTACKER){
                bsu_msg.attackers.push_front(c);
            }else if(players_bs_[c] == DEFENDER){
                bsu_msg.defender = c;
            }else if(players_bs_[c] == CO_ATTACKER){
                bsu_msg.attackers.push_back(c);
            }else if(players_bs_[c] == IDLE || players_bs_[c] == FINISHED){
                bsu_msg.idle.push_back(c);
            }
        } else{
            bsu_msg.idle.push_back(c);
        }
    }

    // dont send if there is no defender left (this is the case at the end of the game)
    if(bsu_msg.defender == 0) return; 

    // what has been done this round stays visible on the seats as long as it counts
    for(const auto& [id, role] : players_bs_) {
        if((role == ATTACKER || role == CO_ATTACKER) && donePressed(role)) bsu_msg.done.push_back(id);
    }
    bsu_msg.picked_up = pickedUp();

    for(ClientID c : audience()){
        Network::sendMessage(std::make_unique<BattleStateUpdate>(bsu_msg), c); // maybe make function to broadcast to all
    }
    for(ClientID c : card_manager_ptr_->getWatchers()){
        Network::sendMessage(std::make_unique<BattleStateUpdate>(bsu_msg), c);
    }
}

void Battle::broadcastPopup(const std::string& message) {
    PopupNotify popup;
    popup.message = message;
    for(ClientID client : audience()) {
        Network::sendMessage(std::make_unique<PopupNotify>(popup), client);
    }
    for(ClientID client : card_manager_ptr_->getWatchers()) {
        Network::sendMessage(std::make_unique<PopupNotify>(popup), client);
    }
}

std::string Battle::getClientName(ClientID clientID) const {
    auto it = player_names_.find(clientID);
    return it == player_names_.end() ? "A player" : it->second;
}

void Battle::resendState() {
    sendBattleStateUpdate();
    updateAvailableAction();
}

bool Battle::attackedWithMaxCards(){
    // bool return_b = std::all_of(card_manager_ptr_->getMiddle().begin(), card_manager_ptr_->getMiddle().begin() + max_attacks_, 
    //         [](const std::pair<std::optional<Card>, std::optional<Card>>& pair) { 
    //             return pair.first.has_value(); 
    //         });
    auto number_cardsinhand = card_manager_ptr_->getNumberOfCardsInHand(getCurrentDefender());
    bool return_b = false;

    if(curr_attacks_ == max_attacks_){
        return_b = true;
    } else return_b = false;

    return return_b;
}

// The defender can not be given more cards than they can beat (max_attacks_). Without this check
// a too large attack was silently ignored.
bool Battle::fitsMaxAttacks(std::size_t cards, ClientID player_id) {
    if(curr_attacks_ + static_cast<int>(cards) <= max_attacks_) {
        return true;
    }

    const int left = std::max(0, max_attacks_ - curr_attacks_);
    std::string message;
    if(left == 0) {
        message = "The defender can not take any more cards.";
    } else if(left == 1) {
        message = "The defender can only take 1 more card.";
    } else {
        message = "The defender can only take " + std::to_string(left) + " more cards.";
    }
    sendPopup(message, player_id);
    return false;
}

// After the defender picked up, attackers may still throw in cards of a rank that is on the table.
// The battle stays in POST_PICKUP: the defender does not have to press "Pick up" again, the attackers
// press Done (or the table becomes full) and then the defender takes everything.
void Battle::throwInAfterPickUp(std::vector<Card> &cards, ClientID player_id, CardSlot slot) {
    if(!fitsMaxAttacks(cards.size(), player_id)) {
        return;
    }
    // isValidMove sends a popup that explains why a card can not be thrown in
    for(const Card& card : cards) {
        if(!isValidMove(card, player_id, slot)) {
            return;
        }
    }
    for(const Card& card : cards) {
        attack(player_id, card);
    }
    phase_ = BATTLEPHASE_POST_PICKUP;
    if(attackedWithMaxCards()) {
        tryPickUp();
    }
}

void Battle::attackerCardEvent(std::vector<Card> &cards, ClientID player_id, CardSlot slot) {
    if(phase_ == BATTLEPHASE_POST_PICKUP) {
        throwInAfterPickUp(cards, player_id, slot);
        return;
    }
    if(!fitsMaxAttacks(cards.size(), player_id)) {
        return;
    }
    // if only 1 card with which is being attacked, check if valid move
    if(cards.size() == 1 && isValidMove(cards.at(0), player_id, slot) && !pickUp_){
        // if valid move then attack with this card
        attack(player_id, cards.at(0));
        // sendAvailableActionUpdate(0, player_id);
        // sendAvailableActionUpdate(0, getCurrentDefender());
        phase_ = BATTLEPHASE_OPEN;
        return;
    }
    // else if more than one card is being played at the same time
    // also checks for if the max_attacks are reached
    // tp place multiple cards we need to check if they exist in the middle
    else if(cards.size() > 1 && (cards.size() + curr_attacks_ <= max_attacks_) && !pickUp_){
        std::vector<std::pair<std::optional<Card>, std::optional<Card>>> field = card_manager_ptr_->getMiddle();
        
        // we will iterate through the middle with std::find
        if(curr_attacks_ > 0){
            Rank targetrank = cards[0].rank;
            auto it = std::find_if(field.begin(), field.end(), 
                    [&targetrank](const std::pair<std::optional<Card>,std::optional<Card>>& pair){
                        return (pair.first.has_value() && pair.first->rank == targetrank) || 
                            (pair.second.has_value() && pair.second->rank == targetrank);
                    });
            if(it == field.end()){
                PopupNotify err_msg;
                err_msg.message = "Illegal Move: 'the selected cards do not match in rank'";
                Network::sendMessage(std::make_unique<PopupNotify>(err_msg), player_id);
                return;
            }

            for(size_t i = 1; i < cards.size(); ++i){

                // we will iterate through the middle with std::find
                Rank targetrank = cards[i].rank;
                auto it = std::find_if(field.begin(), field.end(), 
                        [&targetrank](const std::pair<std::optional<Card>,std::optional<Card>>& pair){
                            return (pair.first.has_value() && pair.first->rank == targetrank) || 
                                (pair.second.has_value() && pair.second->rank == targetrank);
                        });
                if(it == field.end()){
                    PopupNotify err_msg;
                    err_msg.message = "Illegal Move: 'the selected cards do not match in rank'";
                    Network::sendMessage(std::make_unique<PopupNotify>(err_msg), player_id);
                    return;
                }
            }
        }
        else if(curr_attacks_ == 0){
            for(size_t i = 1; i < cards.size(); ++i){
                if(cards[i].rank != cards[i - 1].rank){
                    PopupNotify err_msg;
                    err_msg.message = "Illegal Move: 'the selected cards do not match in rank'";
                    Network::sendMessage(std::make_unique<PopupNotify>(err_msg), player_id);
                    return;
                }
            }
        }
        // now place all attacks on the field
        for(size_t i = 0; i < cards.size(); ++i){
            attack(player_id, cards.at(i));
            phase_ = BATTLEPHASE_OPEN;
        }
        return;
    }
    // to throw in cards after the defender has picked them up
    else if(phase_ == BATTLEPHASE_POST_PICKUP && !ok_msg_[ATTACKER]){
        if(cards.size() + curr_attacks_ <= max_attacks_){
            for(size_t i = 0; i < cards.size(); ++i){
                Rank targetrank = cards[i].rank;
                auto it = std::find_if(picked_up_cards_.begin(), picked_up_cards_.end(),
                    [&targetrank](const std::pair<std::optional<Card>,std::optional<Card>>& pair){
                        return  (pair.first.has_value() && pair.first->rank == targetrank) || 
                            (pair.second.has_value() && pair.second->rank == targetrank);
                    });
                if(it == picked_up_cards_.end()){
                    // send illegal move msg
                    return;
                }
            }
            // place the cards but without calling attack from battle
            // we call attack from card manager and then pick up for the defender
            for(size_t i = 0; i < cards.size(); ++i){
                card_manager_ptr_->attackCard(cards[i], player_id);
                card_manager_ptr_->pickUp(getCurrentDefender());
            }
        }
    }
    else if(ok_msg_[ATTACKER]){
        // illegal move msg
        return;
    }
}

void Battle::coAttackerCardEvent(std::vector<Card> &cards, ClientID player_id, CardSlot slot) {
    if(phase_ == BATTLEPHASE_POST_PICKUP) {
        throwInAfterPickUp(cards, player_id, slot);
        return;
    }
    // coattacker can only start attacking once the attacker placed at least one card
    // we just check the amount of current attacks 
    if(curr_attacks_ == 0) {
        PopupNotify err_msg;
        err_msg.message = "Illegal Move: 'You are only co-attacker and you cannot start the attack'";
        Network::sendMessage(std::make_unique<PopupNotify>(err_msg), player_id);
        return;
    }
    if(!fitsMaxAttacks(cards.size(), player_id)) {
        return;
    }

    if(curr_attacks_ > 0 && !pickUp_ && cards.size() == 1){
        // if only one card is being attacked with
        if(isValidMove(cards.at(0), player_id, slot)){
            //if valid move then attack with this card
            attack(player_id, cards.at(0));
            phase_ = BATTLEPHASE_OPEN;

            return;
        }
    }
    // else if more than one card is being played at the same time
    // also checks for if the max_attacks are reached
    // tp place multiple cards we need to check if they exist in the middle
    else if(cards.size() > 1 && (cards.size() + curr_attacks_ <= max_attacks_) && !pickUp_){
        std::vector<std::pair<std::optional<Card>, std::optional<Card>>> field = card_manager_ptr_->getMiddle();
        
        // we will iterate through the middle with std::find
        Rank targetrank = cards[0].rank;
        auto it = std::find_if(field.begin(), field.end(), 
                [&targetrank](const std::pair<std::optional<Card>,std::optional<Card>>& pair){
                    return (pair.first.has_value() && pair.first->rank == targetrank) || 
                        (pair.second.has_value() && pair.second->rank == targetrank);
                });
        if(it == field.end()){
            PopupNotify err_msg;
            err_msg.message = "Illegal Move: 'the selected cards do not match in rank'";
            Network::sendMessage(std::make_unique<PopupNotify>(err_msg), player_id);
            return;
        }


        for(size_t i = 1; i < cards.size(); ++i){

            // we will iterate through the middle with std::find
            Rank targetrank = cards[i].rank;
            auto it = std::find_if(field.begin(), field.end(), 
                    [&targetrank](const std::pair<std::optional<Card>,std::optional<Card>>& pair){
                        return (pair.first.has_value() && pair.first->rank == targetrank) || 
                            (pair.second.has_value() && pair.second->rank == targetrank);
                    });

            if(it == field.end()){
                PopupNotify err_msg;
                err_msg.message = "Illegal Move: 'the selected cards do not match in rank'";
                Network::sendMessage(std::make_unique<PopupNotify>(err_msg), player_id);
                return;
            }
        }
        // now place all attacks on the field
        for(size_t i = 0; i < cards.size(); ++i){
            attack(player_id, cards.at(i));
            phase_ = BATTLEPHASE_OPEN;
        }
        return;
    }
    else if(phase_ == BATTLEPHASE_POST_PICKUP && !ok_msg_[CO_ATTACKER]){
        if(cards.size() + curr_attacks_ <= max_attacks_){
            for(size_t i = 0; i < cards.size(); ++i){
                Rank targetrank = cards[i].rank;
                auto it = std::find_if(picked_up_cards_.begin(), picked_up_cards_.end(),
                    [&targetrank](const std::pair<std::optional<Card>,std::optional<Card>>& pair){
                        return  (pair.first.has_value() && pair.first->rank == targetrank) || 
                            (pair.second.has_value() && pair.second->rank == targetrank);
                    });
                if(it == picked_up_cards_.end()){
                    // send illegal move msg
                    return;
                }
            }
            // place the cards but without calling attack from battle
            // we call attack from card manager and then pick up for the defender
            for(size_t i = 0; i < cards.size(); ++i){
                card_manager_ptr_->attackCard(cards[i], player_id);
                card_manager_ptr_->pickUp(getCurrentDefender());
            }

        }
    }
    else if(ok_msg_[CO_ATTACKER]){
        // illegal move msg
        return;
    }
}

bool checkIdenticalSuit(std::unordered_set<Card> &cards, ClientID clientID) {
    const Suit suit = cards.begin()->suit;
    for(Card c : cards) if(c.suit != suit) {
        sendPopup("Can not play cards of different suits", clientID);
        return true;
    }
    return false;
}

bool checkIdenticalRank(std::unordered_set<Card> &cards, ClientID clientID){
    const Rank rank = cards.begin()->rank;
    for(Card c : cards)if(c.rank != rank){
        sendPopup("Can not play cards of different rank", clientID);
        return true;
    }
    return false;
}

// the player after the defender becomes the defender when the attack is passed on
bool Battle::nextDefenderCanTake(std::size_t attacks, ClientID defender) {
    const ClientID next_defender = nextInOrder(defender);
    if(next_defender == defender) {
        return false;
    }
    return card_manager_ptr_->getNumberOfCardsInHand(next_defender) >= attacks;
}

bool Battle::topSlotsClear() {
    for(uint i = 6; i<12; i++) if(card_manager_ptr_->getMiddleSlot(i).has_value()) return false;
    return true;
}

bool Battle::passOnRankMatch(Rank rank) {
    for(uint i = 0; i<6; i++) {
        if(!card_manager_ptr_->getMiddleSlot(i).has_value()) continue;
        if(card_manager_ptr_->getMiddleSlot(i).value().rank != rank) return false;
    }
    return true;
}

void Battle::defenderCardEvent(std::unordered_set<Card> &cards, ClientID clientID, CardSlot slot) {
    switch (phase_) {
        case BATTLEPHASE_FIRST_ATTACK:
            sendPopup("Can not place card. Waiting for first attack.", clientID);
            return;
        case BATTLEPHASE_DONE:
            return;
        case BATTLEPHASE_POST_PICKUP:
            sendPopup("You already picked up. You can not place any more cards.", clientID);
            return;
        case BATTLEPHASE_DEFENDED:
            sendPopup("Everything is defended. Can not place any more cards.", clientID);
            return;
        case BATTLEPHASE_OPEN:
            // if the defender has previously pressed pick up
            // he should not be able to defend anymore
            if(previous_phase_ == BATTLEPHASE_POST_PICKUP){
                sendPopup("You already picked up. You can't defend anymore", clientID);
                return;
            }
            break;
    } // BATTLE STATE OPEN:

    uint s = (uint) slot;
    if(card_manager_ptr_->getMiddleSlot(s%6).has_value()) { // SLOT is not empty
        if(cards.size() > 1) {
            sendPopup("You can only defend with one card per slot.", clientID);
            return;
        }
        if(isValidMove(*cards.begin(), clientID, slot)) {
            defend(clientID, *cards.begin(), slot);
            if(successfulDefend()) phase_ = BATTLEPHASE_DEFENDED;
        }
        else sendPopup("Invalid defend.", clientID);
        return;
    }

    //Slot is empty: try to pass on
    if(checkIdenticalRank(cards, clientID)) return;

    if(!topSlotsClear()) {
        sendPopup("You already defended a card. Pass on is not possilbe", clientID);
        return;
    }

    if(!passOnRankMatch(cards.begin()->rank)) {
        sendPopup("Can not pass on: Ranks don't match", clientID);
        return;
    }

    if(first_battle_) {
        sendPopup("Can not pass on: First battle", clientID);
        return;
    }

    if(!nextDefenderCanTake(static_cast<std::size_t>(curr_attacks_) + cards.size(), clientID)) {
        sendPopup("Can not pass on: " + getClientName(nextInOrder(clientID)) + " does not have enough cards", clientID);
        return;
    }
    
    if(!passOn(cards, clientID, slot)) {
        sendPopup("Can not pass on.", clientID);
        return;
    }
    // inform all clients except the one passing on, that said player has done so
    for(ClientID c : audience()) {
        if(c == clientID){
            sendPopup("You passed on.", c);
        } else {
            sendPopup(getClientName(clientID) + " passed on.", c);
        }
    }
    phase_ = BATTLEPHASE_OPEN;
}

bool Battle::handleCardEvent(std::vector<Card> &cards, ClientID player_id, CardSlot slot){
    if(cards.size() == 0) return false;


    
    // calls isvalidmove and gives the message parameters with the function,
    // here we should handle the list and maybe break it down? by card, then we can call isValidMove multiple 
    // times and check if each card is valid, and if yes, then we give to go


    // set initial player role to IDLE
    PlayerRole role = IDLE;

    // check if the key exists in the map
    if (players_bs_.find(player_id) == players_bs_.end()) {
        return false; // or handle error
    }
    // access the role with the key player_id
    role = players_bs_[player_id];

    auto card_set = std::unordered_set<Card>(cards.begin(), cards.end());

    // attacker or coattacker
    switch (role) {
        case ATTACKER:
            attackerCardEvent(cards, player_id, slot);
            break;
        case CO_ATTACKER:
            coAttackerCardEvent(cards, player_id, slot);
            break;
        case DEFENDER:
            defenderCardEvent(card_set, player_id, slot);
            break;
        case IDLE:
            sendPopup("You are idle and can not place cards", player_id);
            break;
        case FINISHED:
            sendPopup("You are finished and can not place cards", player_id);
            break;
    }
    autoDoneForEmptyHands();
    sendBattleStateUpdate();
    updateAvailableAction();
    card_manager_ptr_->cardUpdate();
    return false;
}

// has every attacker pressed Done? In the first round of a two player game there is no co-attacker
bool Battle::attackersDone() {
    return ok_msg_[ATTACKER] && (ok_msg_[CO_ATTACKER] || players_bs_.size() == 2);
}

bool Battle::deckIsEmpty() const {
    return card_manager_ptr_->getNumberOfCardsOnDeck() == 0;
}

void Battle::tryPickUp() {
    switch(btype_){
        case BATTLETYPE_FIRST:
        case BATTLETYPE_NORMAL:
            // either both attacker and co attacker press done or the middle is full
            if(attackersDone() || attackedWithMaxCards()){
                card_manager_ptr_->pickUp(getCurrentDefender());
                card_manager_ptr_->clearMiddle();
                card_manager_ptr_->distributeNewCards(firstAttacker(), players_bs_);
                movePlayerRoles();
                movePlayerRoles(); // loses right to attack when picking up

                // das isch alles chli goofy
                curr_attacks_ = 0;
                ok_msg_[ATTACKER] = false;
                ok_msg_[CO_ATTACKER] = false;
                phase_ = BATTLEPHASE_FIRST_ATTACK;
                first_battle_ = false;
                battle_done_ = true;
            }
            return;
        case BATTLETYPE_ENDGAME:
            // either the attacker presses done or the middle is full
            if(ok_msg_[ATTACKER] || attackedWithMaxCards()){
                card_manager_ptr_->pickUp(getCurrentDefender());
                card_manager_ptr_->clearMiddle();
                card_manager_ptr_->distributeNewCards(firstAttacker(), players_bs_);
                movePlayerRoles();
                movePlayerRoles(); // loses right to attack when picking up (1v1: same attacker again)
                // why only called once?
                // das isch alles chli goofy
                curr_attacks_ = 0;
                ok_msg_[ATTACKER] = false;
                phase_ = BATTLEPHASE_FIRST_ATTACK;
                first_battle_ = false;
                battle_done_ = true;
            }
            return;
        default:
            return;
    }
}

void sendReadyUpdate(ClientID client){
    ReadyUpdate rupdate;
    rupdate.players.insert(client);
    Network::sendMessage(std::make_unique<ReadyUpdate>(rupdate), client);
}

void Battle::autoDoneForEmptyHands() {
    if(phase_ != BATTLEPHASE_POST_PICKUP && phase_ != BATTLEPHASE_DEFENDED) return;

    // doneEvent can end the battle and move the roles, so collect the players first
    std::vector<ClientID> empty_handed;
    for(const auto& [id, role] : players_bs_) {
        if(role != ATTACKER && role != CO_ATTACKER) continue;
        if(ok_msg_[role]) continue;
        if(card_manager_ptr_->getPlayerHand(id).empty()) empty_handed.push_back(id);
    }
    // the round may end here and clear the table: send the table first, so that everyone sees the
    // card that was just placed (otherwise the last beating card never reached the clients)
    bool table_sent = false;
    auto sendTableOnce = [&]() {
        if(table_sent) return;
        table_sent = true;
        card_manager_ptr_->cardUpdate();
    };

    for(ClientID id : empty_handed) {
        if(battle_done_) return;
        sendTableOnce();
        doneEvent(id);
    }

    // everything is beaten and no card can be added any more (the defender has no cards left or the
    // table is at the limit): the round ends without anyone having to press Done
    if(battle_done_ || phase_ != BATTLEPHASE_DEFENDED) return;
    if(!card_manager_ptr_->getPlayerHand(getCurrentDefender()).empty() && curr_attacks_ < max_attacks_) return;
    std::vector<ClientID> attackers;
    for(const auto& [id, role] : players_bs_) {
        if((role == ATTACKER || role == CO_ATTACKER) && !ok_msg_[role]) attackers.push_back(id);
    }
    for(ClientID id : attackers) {
        if(battle_done_) return;
        sendTableOnce();
        doneEvent(id);
    }
}

void Battle::doneEvent(ClientID clientID) {
    // only the attackers have a Done button; anything else (e.g. a modified client) is ignored
    auto role_it = players_bs_.find(clientID);
    if(role_it == players_bs_.end() || (role_it->second != ATTACKER && role_it->second != CO_ATTACKER)) return;
    // and only once everything is beaten or the defender picked up (when the app shows the button):
    // a Done on an empty table or during the defence used to be stored and counted later
    if(phase_ != BATTLEPHASE_DEFENDED && phase_ != BATTLEPHASE_POST_PICKUP) return;

    if(players_bs_[clientID] == ATTACKER)    {ok_msg_[ATTACKER] = true; sendReadyUpdate(clientID);}
    if(players_bs_[clientID] == CO_ATTACKER) {ok_msg_[CO_ATTACKER] = true; sendReadyUpdate(clientID);}
    if(btype_ == BATTLETYPE_NORMAL || btype_ == BATTLETYPE_FIRST) {
        if(phase_ == BATTLEPHASE_DEFENDED) {
            if(attackersDone()){
                card_manager_ptr_->clearMiddle();
                card_manager_ptr_->distributeNewCards(firstAttacker(), players_bs_);
                movePlayerRoles(); 
                
                curr_attacks_ = 0;
                ok_msg_[ATTACKER] = false;
                ok_msg_[CO_ATTACKER] = false;
                phase_ = BATTLEPHASE_FIRST_ATTACK;
                if(BATTLETYPE_NORMAL) first_battle_ = false;
                else if(BATTLETYPE_FIRST) first_battle_ = true;
                battle_done_ = true;
                sendBattleStateUpdate(); // inform all clients of their new roles (after the reset: nobody is done)

                return;
            }
            else return;
        }
        if(phase_ == BATTLEPHASE_POST_PICKUP) tryPickUp();
    } else if(btype_ == BATTLETYPE_ENDGAME){
        switch(phase_){
            case BATTLEPHASE_DEFENDED:
                if(ok_msg_[ATTACKER]){
                    card_manager_ptr_->clearMiddle();
                    card_manager_ptr_->distributeNewCards(firstAttacker(), players_bs_);
                    movePlayerRoles();

                    curr_attacks_ = 0;
                    ok_msg_[ATTACKER] = false;
                    phase_ = BATTLEPHASE_FIRST_ATTACK;
                    first_battle_ = false;
                    battle_done_ = true;
                    sendBattleStateUpdate(); // inform all clients of their new roles (after the reset: nobody is done)
                }
                return; // a missing break used to fall through into the pick up case
            case BATTLEPHASE_POST_PICKUP:
                // was: tryPickUp() followed by a second clear/distribute/rotate, which also let a defender
                // who sent "Done" throw away the cards they had to pick up
                tryPickUp();
                return;
            default:
                sendPopup("some done event functionality missing", clientID);
                return;
        }
    }
}

std::optional<Card> Battle::getReflectCard(ClientID clientID) {
    // find, not operator[]: a player who already finished was added back as an attacker
    const auto role_it = players_bs_.find(clientID);
    if(role_it == players_bs_.end() || role_it->second != DEFENDER) return std::nullopt;
    // only against an open attack: reflecting after picking up froze the game
    if(phase_ != BATTLEPHASE_OPEN) return std::nullopt;
    if(first_battle_) return std::nullopt;
    if(!topSlotsClear()) return std::nullopt;
    if(!nextDefenderCanTake(static_cast<std::size_t>(curr_attacks_), clientID)) return std::nullopt;
    
    std::vector<Card> hand = card_manager_ptr_->getPlayerHand(clientID); 
    Suit trump = card_manager_ptr_->getTrump();
    for(Card card : hand) {
        if(card.suit != trump) continue;
        if(!passOnRankMatch(card.rank)) continue;
        return card;
    }
    return std::nullopt;
}

void Battle::reflectEvent(ClientID clientID) {
    auto card = getReflectCard(clientID);
    if(!card.has_value()) return;
    // send popup to all clients except the one reflecting, that he has done so
    for(ClientID c : audience()) {
        if(c == clientID){
            sendPopup("You reflected.", c);
        } else {
            sendPopup(getClientName(clientID) + " reflected.", c);
        }
    }
    movePlayerRoles(); // (UpdatePickUpOrder was called here: its result is unused and it could throw)
}

void Battle::pickupEvent(ClientID clientID) {
    const auto role_it = players_bs_.find(clientID); // find: do not add a finished player back
    if(role_it == players_bs_.end() || role_it->second != DEFENDER || phase_ != BATTLEPHASE_OPEN) return;
    phase_ = BATTLEPHASE_POST_PICKUP;
    previous_phase_ = BATTLEPHASE_POST_PICKUP; // this is set to check against in the next battlephase
    tryPickUp();
}

void Battle::handleActionEvent(ClientID player_id, ClientAction action){
    std::string message = "";
    switch(action){
        case CLIENTACTION_PASS_ON:
            reflectEvent(player_id);
            break;
        case CLIENTACTION_OK: {
            // only an attacker's Done counts; announce nothing for a stale or foreign Done
            const auto role_it = players_bs_.find(player_id);
            const bool attacker = role_it != players_bs_.end() && (role_it->second == ATTACKER || role_it->second == CO_ATTACKER)
                                  && (phase_ == BATTLEPHASE_DEFENDED || phase_ == BATTLEPHASE_POST_PICKUP);
            doneEvent(player_id);
            if(attacker) {
                message = getClientName(player_id) + " pressed done.";
                broadcastPopup(message);
            }
            break;
        }
        case CLIENTACTION_PICK_UP: {
            // announce nothing if the pick up is refused (not the defender, nothing to pick up, pressed twice)
            const auto role_it = players_bs_.find(player_id);
            if(role_it == players_bs_.end() || role_it->second != DEFENDER || phase_ != BATTLEPHASE_OPEN) break;
            // if the max amount of attacks are reached (i.e. no more cards can be thrown in)
            // it should not wait for attacker and co-attacker pressing done
            if(attackedWithMaxCards()) {
                pickupEvent(player_id);
                message = getClientName(player_id) + " picked up all cards.";
                for(auto it : players_bs_) {
                    if(it.second == ATTACKER || it.second == CO_ATTACKER) {
                        sendPopup(message, it.first);    
                    }
                }
                break;
            } //else anyways?
            pickupEvent(player_id);
            message = getClientName(player_id) + " picked up. You can now throw in or press done.";
            for(auto it : players_bs_) {
                if(it.second == ATTACKER || it.second == CO_ATTACKER) {
                    sendPopup(message, it.first);    
                }
            }
            break;
        }
        case CLIENTACTION_READY:
            std::cerr << "ready message should not reach into battle" << std::endl;
            break;
        default:
            std::cerr << "unknown action" << std::endl;
            break;
    }
    autoDoneForEmptyHands();
    sendBattleStateUpdate();
    updateAvailableAction();
    card_manager_ptr_->cardUpdate();
    return;
}

void Battle::updateAvailableAction() {

    for(auto bs : players_bs_) {
        const ClientID id = bs.first;
        const PlayerRole role = bs.second;

        AvailableActionUpdate update;
        update.ok = false;
        if(phase_ == BATTLEPHASE_POST_PICKUP || phase_ == BATTLEPHASE_DEFENDED) {
            if(role == ATTACKER && !ok_msg_[ATTACKER]) update.ok = true;
            if(role == CO_ATTACKER && !ok_msg_[CO_ATTACKER]) update.ok = true;
        }
        
        update.pass_on = false;
        if(role == DEFENDER && phase_ == BATTLEPHASE_OPEN) 
            if(getReflectCard(id).has_value()) update.pass_on = true;
        
        update.pick_up = false;
        if(role == DEFENDER && phase_ == BATTLEPHASE_OPEN)
            update.pick_up = true;
        // send available action update
        Network::sendMessage(std::make_unique<AvailableActionUpdate>(update), id);
    }

    // players who are out are no longer in the battle: without this they kept the buttons of their
    // last role (e.g. Pick up after beating the last attack with their last card)
    AvailableActionUpdate none;
    none.ok = false;
    none.pass_on = false;
    none.pick_up = false;
    for(ClientID id : audience()) {
        if(!players_bs_.count(id)) Network::sendMessage(std::make_unique<AvailableActionUpdate>(none), id);
    }
}

bool Battle::successfulDefend(){
    for(uint i = 0; i<6; i++)
        if(card_manager_ptr_->getMiddleSlot(i).has_value()
            // If theres a card on the bottom slot, make sure there is also a card on the top slot
            && !card_manager_ptr_->getMiddleSlot(i+6).has_value())
                return false;
    return true;
}

bool Battle::passOn(std::unordered_set<Card>& cards, ClientID player_id, CardSlot slot){

    // check if valid move
    // this should happen before the player roles are moved
    // max_attacks_ still belongs to the passing player here (their own hand size), so it must not
    // limit the pass on: with a single card left it equals curr_attacks_ and blocked the last card.
    // The next defender's hand is checked by nextDefenderCanTake, here only the 6 slots are checked.
    if(curr_attacks_ + cards.size() > 6) return false;
    if(!isValidMove(*cards.begin(), player_id, slot)){
        // PopupNotify popup;
        // popup.message = "Illegal Move: "
        return false; //if the move is not valid
    }
    if(cards.size() == 1){
        if(!isValidMove(*cards.begin(), player_id, slot)){
            // PopupNotify popup;
            // popup.message = "Illegal Move: "
            return false; //if the move is not valid
        }
    }
    if(cards.size() > 1){
        for(auto c : cards){
            if(!isValidMove(c, player_id, slot)){
                return false;
            }
        }
    }


        // moves player roles one up/next
        // if(findRole(ATTACKER));
        movePlayerRoles();
        // This function should only be calles when there are 3 or more active players
        // if(card_manager_ptr_->getNumberActivePlayers() >= 3){
        //     UpdatePickUpOrder();
        // }

        // player_bs_[player_id] is now attacker
        for(auto& c : cards){
            attack(player_id, c);
        }

        // check if everything worked
        std::vector<std::pair<std::optional<Card>, std::optional<Card>>> middle = card_manager_ptr_->getMiddle();
        for(auto slotM : middle){
            // FINISHED: the last card was passed on and that ended the game
            if(slotM.first == *cards.begin() && (players_bs_[player_id] == ATTACKER || players_bs_[player_id] == FINISHED)){
                return true;
            }
        }
    return false;
}

bool Battle::isValidMove( const Card &card, ClientID player_id, CardSlot slot){
    // initialize the error message which will be sent if an invalid move is found
    PopupNotify err_message;

    // if its an attacker
    // check if its the first card being played? if yes check if only one card is played
    // if yes then true
    // else if its two or more cards at the same time check that all of the cards are the same number
    // else if the card is the same number as one of the cards in the middle then it is ok to play

    // get the defenders hand to check how many cards can be played, this is a second check to ensure
    // when an attack was passed on that the defender can defend all cards
    std::size_t defender_card_amount = card_manager_ptr_->getPlayerHand(getCurrentDefender()).size();
    // check if the card is in the players hand 
    const std::vector<Card>& player_hand = card_manager_ptr_->getPlayerHand(player_id);
    if(std::find(player_hand.begin(), player_hand.end(), card) == player_hand.end()){
        err_message.message = "Illegal move: 'card was not found in your hand'";
        Network::sendMessage(std::make_unique<PopupNotify>(err_message), player_id);
        return false; // card not found in the hand
    }

    // set the role per default to idle and it will return false if this is not changed
    int role = IDLE;

    // get the role of the player that is trying to play the card
    role = players_bs_[player_id];

    // if the player is defender
    if(role == DEFENDER){
        // fetch middle from cardmanager 
        std::vector<std::pair<std::optional<Card>, std::optional<Card>>> middle = card_manager_ptr_->getMiddle();
        std::optional<Card> first = middle[slot % 6].first;
        
        // check the slot, if its empty and the defense was already started return false
        if(!first.has_value()){

            // the card was played on a slot that is empty
            if(defense_started_){
                // notify the illegal move
                err_message.message = "Illegal move: 'Cannot place a card on an empty slot when defending'";
                Network::sendMessage(std::make_unique<PopupNotify>(err_message), player_id);
                return false;
            }
            else{
                // need checks here
                for(const auto s : middle){
                    if(s.first.has_value() && s.first->rank == card.rank){ // empty slots were dereferenced before (UB)
                        return true;
                    }
                }
            }
        }
        else if(middle[slot % 6].second.has_value()){
            sendPopup("The card has already been defended", player_id);
            return false;
        }
        // check if the card is higher with card_compare
        else if(card_manager_ptr_->compareCards(*first, card)){
            return true;
        }

        else {
            // notify the illegal move
            err_message.message = "Illegal move";
            Network::sendMessage(std::make_unique<PopupNotify>(err_message), player_id);
            return false;
        } 
    }
    if(role == ATTACKER){
        if(curr_attacks_ == max_attacks_ || 0 == defender_card_amount){
            err_message.message = "Illegal move: 'the maximum amount of attacks is already reached'";
            Network::sendMessage(std::make_unique<PopupNotify>(err_message), player_id);
            return false;
        }
        if(curr_attacks_ == 0){
            return true;
        }
        // check if card rank is in middle
        if(curr_attacks_ < max_attacks_ && 0 < defender_card_amount){
            // fetch middle if the card is in play
            std::vector<std::pair<std::optional<Card>, std::optional<Card>>> middle = card_manager_ptr_->getMiddle();
            for(auto card_in_middle : middle){
                if((card_in_middle.first.has_value() && card_in_middle.first->rank == card.rank) ||
                   (card_in_middle.second.has_value() && card_in_middle.second->rank == card.rank)){
                    return true;
                }
            } 
        }
    }
    // coattacker can only jump in on the attack after the attacker started attcking
    if(role == CO_ATTACKER){
        if(curr_attacks_ == max_attacks_ || 0 == defender_card_amount){
            err_message.message = "Illegal move: 'the maximum amount of attacks is already reached'";
            Network::sendMessage(std::make_unique<PopupNotify>(err_message), player_id);
            return false;
        }
        if(curr_attacks_ == 0){
            err_message.message = "Illegal move: 'First Attacker hasnt attacked yet'";
            Network::sendMessage(std::make_unique<PopupNotify>(err_message), player_id);
            return false;
        }
        // check if card rank is in middle
        if(curr_attacks_ < max_attacks_ && 0 < defender_card_amount){
            // fetch middle if the card is in play
            std::vector<std::pair<std::optional<Card>, std::optional<Card>>> middle = card_manager_ptr_->getMiddle();
            for(auto card_in_middle : middle){
                if((card_in_middle.first.has_value() && card_in_middle.first->rank == card.rank) ||
                   (card_in_middle.second.has_value() && card_in_middle.second->rank == card.rank)){
                    return true;
                }
            } 
        }
    }
    
    if(role == IDLE){
        return false;
    }
    return false;
}

void Battle::attack(ClientID client, Card card){
    // calls attack
    if(!card_manager_ptr_->attackCard(card, client)){
        return;
    }
    // if there are only two players left (and thus a move could end the game) and the attacker has no cards left, the game should end
    if( (card_manager_ptr_->getPlayerHand(client).size() == 0) && move_could_end_game_){
        players_bs_[client] = FINISHED;
        gameover_ = true;
    }

    attacks_to_defend_++;
    curr_attacks_++;
    if(ok_msg_[ATTACKER]) ok_msg_[ATTACKER] = false;
    if(ok_msg_[CO_ATTACKER]) ok_msg_[CO_ATTACKER] = false;
    
    // check for other players to finish during an active battle and set flag move_could_end_game to true
    if(deckIsEmpty() && card_manager_ptr_->getNumberActivePlayers() == 2){
        for(auto c : players_bs_){
            if(card_manager_ptr_->getNumberOfCardsInHand(c.first) == 1){
                move_could_end_game_ = true;
            }
        }
    }
    updateAvailableAction();
}

void Battle::defend(ClientID client, Card card, CardSlot slot){ 
    // calls defendCard
    if(!card_manager_ptr_->defendCard(card, client, slot)){
        return;
    }
    // if there are only two players left (and thus a move could end the game) and the attacker has no cards left, the game should end
    if( (card_manager_ptr_->getPlayerHand(client).size() == 0) && move_could_end_game_){
        // the game should end
        players_bs_[client] = FINISHED;
        gameover_ = true;
    }
    attacks_to_defend_--;
    defense_started_ = true;
}

// who draws first after the battle; falls back to the current attacker if the first one is unknown
ClientID Battle::firstAttacker() {
    if(first_attacker_ != nullptr && players_bs_.count(first_attacker_->first)) return first_attacker_->first;
    return getCurrentAttacker();
}

const std::pair<const ClientID, PlayerRole>* Battle::getFirstAttackerPtr(){
    if(first_attacker_ == nullptr){
        std::cerr << "Error: 'first attacker' not found" <<std::endl;
        return nullptr;
    }
    return first_attacker_;
}

std::map<ClientID, PlayerRole>::iterator next(std::map<ClientID, PlayerRole>& map, std::map<ClientID, PlayerRole>::iterator it) {
    auto next = std::next(it);
    if(next == map.end()) return map.begin();
    return next;
}

std::map<ClientID, PlayerRole>::iterator previous(std::map<ClientID, PlayerRole>& map, std::map<ClientID, PlayerRole>::iterator it) {
    if(it == map.begin()) return std::prev(map.end());
    return std::prev(it);
}

void Battle::removeFinishedPlayers(){
    // Find the player to be removed, return if all players still have cards
    // somebody left while there are cards to draw: only they are out, an attacker who just played the last
    // card of their hand draws again (they were removed too, and with two players left the game froze)
    const bool only_leaving = leaving_ != 0 && !deckIsEmpty();
    auto no_cards = [this, only_leaving](const auto& pair) {
            if(only_leaving && pair.first != leaving_) return false;
            return card_manager_ptr_->getPlayerHand(pair.first).empty();};
    auto finished = std::find_if(players_bs_.begin(), players_bs_.end(), no_cards);

    // if(phase_ == BATTLEPHASE_OPEN){
    //     return;
    // }

    if (finished == players_bs_.end()) {
        // if (players_bs_.size() >= 4){

        // }
        // Special handling for exactly 3 players
        if (players_bs_.size() == 3) {
            auto it = std::find_if(players_bs_.begin(), players_bs_.end(), [](const std::pair<ClientID, PlayerRole>& pair){return pair.second == ATTACKER;});
            if(it == players_bs_.end()) return; // nobody is attacker: dereferencing end() was undefined
            it->second = ATTACKER;
            it = nextInOrderIt(it);
            it->second = DEFENDER;
            it = nextInOrderIt(it);
            it->second = CO_ATTACKER; // Third player becomes CO-ATTACKER

        }
        if(players_bs_.size() == 2){
            auto it = std::find_if(players_bs_.begin(), players_bs_.end(), [](const std::pair<ClientID, PlayerRole>& pair){return pair.second == ATTACKER;});
            if(it == players_bs_.end()) return; // nobody is attacker: dereferencing end() was undefined
            it->second = ATTACKER;
            nextInOrderIt(it)->second = DEFENDER;

        }
        return;
    }
    
    else if(finished->second == ATTACKER) {
        auto prev = previous(players_bs_, finished);
        prev->second = ATTACKER;
        auto current = next(players_bs_, finished); // should point to the defender
        players_bs_.erase(finished); 
        // removeFinishedPlayers();
        // auto current = finished;
        // PlayerRole next_role = next(players_bs_, current)->second; //coattacker
        // std::cout << "next role before the while loop should be 2 is: " << next_role << std::endl;
        // while (next_role != ATTACKER){
        //     std::cout << "id: " << current->first << " role: " << current->second<<std::endl;
        //     auto next_it = next(players_bs_, current); //pount to coattacker
        //     next_role = next_it->second; //coattacker
        //     next_it->second = current->second; //defender

        //     std::cout << "next role: " << next_role << std::endl;
        //     current = next(players_bs_, current);
        // }
        removeFinishedPlayers();
    }
    else if(finished->second == DEFENDER){
        auto prev_it = previous(players_bs_, finished); //Attacker
        auto next_it = next(players_bs_, finished); //CoAttacker

        auto pre_prev_it = previous(players_bs_, prev_it); //Idle if players >= 4
        pre_prev_it->second = prev_it->second; // Idle is now attacker

        prev_it->second = finished->second; // attacker is now defender
        players_bs_.erase(finished);
        movePlayerRoles(); // this will just move the roles because the finished player was already removed
    }
    else if(finished->second == CO_ATTACKER){ //coattacker
        // auto prev_it = previous(players_bs_, finished); // defender
        auto next_it = next(players_bs_, finished); //idle or attacker
        
        // attacker defender coattacker idle 
        if(next_it->second == ATTACKER){
            players_bs_.erase(finished);
            removeFinishedPlayers(); //now theres only two people in the game
            return; // finished was erased above: using it again was a use after free (server crash)
        }
        next_it->second = finished->second;
        players_bs_.erase(finished);

        // auto current = finished;
        // PlayerRole next_role = next(players_bs_, current)->second;

        // unsigned iterations = 0;
        // while (next_role != ATTACKER){
        //     std::cout << "welcome to the infinite loop\t"<< "the current id: "<< current->first << " the current role: " << current->second << std::endl;
            
        //     next_role = next(players_bs_, current)->second;
        //     next(players_bs_, current)->second = current->second;
        //     current = next(players_bs_, current);
        //     next(players_bs_, current)->second = next_role;
        //     if(iterations >= 5){
        //         break;
        //     }
        //     iterations++;
        // }
    }
    else{
        players_bs_.erase(finished);
    }
    removeFinishedPlayers();
}

void Battle::handlePlayerLeft(ClientID client) {
    const auto role_it = players_bs_.find(client);
    const bool was_defender = role_it != players_bs_.end() && role_it->second == DEFENDER;

    leaving_ = client;
    removeFinishedPlayers();
    leaving_ = 0;

    // with two players left there is no co-attacker anymore: only the attacker has to press done
    if(players_bs_.size() == 2 && btype_ != BATTLETYPE_ENDGAME) {
        btype_ = BATTLETYPE_ENDGAME;
        first_battle_ = false;
        move_could_end_game_ = deckIsEmpty();
    }

    // the roles might have moved: a "Done" pressed before does not count anymore.
    // Before, the battle could wait forever for the "Done" of a player that had left.
    ok_msg_[ATTACKER] = false;
    ok_msg_[CO_ATTACKER] = false;

    // without the defender the cards on the table are discarded and the next battle starts
    if(was_defender && curr_attacks_ > 0) {
        card_manager_ptr_->clearMiddle();
        card_manager_ptr_->distributeNewCards(firstAttacker(), players_bs_);
        curr_attacks_ = 0;
        attacks_to_defend_ = 0;
        defense_started_ = false;
        phase_ = BATTLEPHASE_FIRST_ATTACK;
        battle_done_ = true;
    }

    sendBattleStateUpdate();
    updateAvailableAction();
}

void Battle::movePlayerRoles(){

    //not call when passing on so the rotation works out good
    if(phase_ != BATTLEPHASE_OPEN){
        removeFinishedPlayers();
    }

        // Handle role rotation for exactly 3 players
    if (players_bs_.size() == 3) {
        auto attacker_it = std::find_if(players_bs_.begin(), players_bs_.end(),
                                        [](const auto& pair) { return pair.second == ATTACKER; });
        auto defender_it = std::find_if(players_bs_.begin(), players_bs_.end(),
                                        [](const auto& pair) { return pair.second == DEFENDER; });
        auto coattacker_it = std::find_if(players_bs_.begin(), players_bs_.end(),
                                          [](const auto& pair) { return pair.second == CO_ATTACKER; });

        if (attacker_it == players_bs_.end() || defender_it == players_bs_.end() || coattacker_it == players_bs_.end()) {
            std::cerr << "Error: Missing required roles when rotating with 3 players." << std::endl;
            return;
        }

        // Rotate roles: ATTACKER -> CO-ATTACKER -> DEFENDER -> ATTACKER
        attacker_it->second = CO_ATTACKER;
        coattacker_it->second = DEFENDER;
        defender_it->second = ATTACKER;

        // Adapt max_attacks to the new defender's card count (min 6 or their card count).
        // The new defender is the old co-attacker: defender_it is the old defender (now attacker), whose
        // cards were used here before, so after a pass on the new defender could get too many cards.
        size_t defender_cards = card_manager_ptr_->getNumberOfCardsInHand(coattacker_it->first);
        max_attacks_ = std::min<size_t>(defender_cards, 6);
        sendBattleStateUpdate();
        updateAvailableAction();
        return;
    }

    PlayerRole end_role = std::prev(players_bs_.end())->second;
    for(auto it = players_bs_.rbegin(); it != std::prev(players_bs_.rend()); it++) {
        it->second = std::next(it)->second;        
    }
    players_bs_.begin()->second = end_role;
    
    sendBattleStateUpdate();

    // Adapt max_attacks to the new defender's card count (min 6 or their card count)
    auto defender_it = std::find_if(players_bs_.begin(), players_bs_.end(),
                                    [](const auto& pair) { return pair.second == DEFENDER; });
    if (defender_it != players_bs_.end()) {
        size_t defender_cards = card_manager_ptr_->getNumberOfCardsInHand(defender_it->first);
        max_attacks_ = std::min<size_t>(defender_cards, 6);
    }
    updateAvailableAction();


    if(phase_ == BATTLEPHASE_OPEN) removeFinishedPlayers(); //call after rotation happend to pass ojn
}

bool Battle::battleIsDone(){
    return battle_done_;
}

std::map<ClientID, PlayerRole> Battle::getPlayerRolesMap(){
    return players_bs_;
}

void Battle::UpdatePickUpOrder(){
    // find client IDs of defender, attacker CoAttacker and first attacker of the battle
    // IDs correspond to Player Roles after they have been moved
    ClientID current_attacker = findRole(ATTACKER);
    ClientID current_defender = findRole(DEFENDER);
    ClientID current_coattacker;
    if(btype_ == BATTLETYPE_ENDGAME) current_coattacker = current_attacker;
    else current_coattacker = findRole(CO_ATTACKER);
    ClientID first_attacker = getFirstAttackerPtr()->first; // First player to attack during this battle
    
    // 1a Case: New Defender already was first attacker during this battle
    // Case 1a can only occur when there are either 3 or 4 players left
    if(current_defender == attack_order_.front()){
        attack_order_.pop_front();
        attack_order_.push_back(current_attacker);
    }


    // 1b Case: New attacker is the first attacker who started this battle
    // Case 1b can only occur when there are exactly 3 players left
    
    else if (current_attacker == first_attacker) {
        attack_order_.pop_front();                      // remove current defender
        attack_order_.push_front(current_attacker);  // add previous defender who already was an attacker
    }

    //2. Case: New Co-Attacker already was first attacker during this battle
    else if(current_coattacker == first_attacker) {
        attack_order_.pop_back();                       // remove current defender
        attack_order_.push_back(current_attacker);   // add previous defender
        // current coattacker doesn't have to be added, already is in the list
    }


    // 3. Case: none of the cases above,
    // New Defender is removed and new attacker & coattacker are added
    else{
        attack_order_.pop_back();                       // remove current defender
        attack_order_.push_back(current_attacker);   // add previous defender
        attack_order_.push_back(current_coattacker); // add current coattacker
    }
    
}

ClientID Battle::nextInOrder(ClientID current_player){
    // Check that map isn't empty
    assert(!players_bs_.empty() && "Map should not be empty here");
    // Create Iterator pointing to current client ID
    auto it = players_bs_.find(current_player);

    // Handle the case where a wrong ClientID was entered
    assert (it != players_bs_.end() && "Invalid PlayerID");
    

    ++it;
    // Check for case where the ClientID was at the end of the map
    if(it == players_bs_.end()){
        it = players_bs_.begin();
    }

    while (it->second == FINISHED){
        ++it;
        if(it == players_bs_.end()){
            it = players_bs_.begin();
        }
    }

    // Otherwise return next element
    return it->first;
}

ClientID Battle::findRole(PlayerRole role){
    for(const auto& pair : players_bs_){
        if (pair.second == role){
            return pair.first;
        }
    }

    throw std::logic_error("No Player with role found when calling findRole function.");

}

ClientID Battle::getCurrentDefender(){
    ClientID player_id = -1;
    for(auto player : players_bs_){
        if(player.second == DEFENDER){
            player_id = player.first;
        }
    }
    return player_id;
}
ClientID Battle::getCurrentAttacker(){
    ClientID player_id = 0; //if not found ->0
    for(auto player : players_bs_){
        if(player.second == ATTACKER){
            player_id = player.first;
        }
    }
    return player_id;
}

std::map<ClientID, PlayerRole>::iterator Battle::nextInOrderIt (std::map<ClientID, PlayerRole>::iterator it){
    // Increment the iterator
    ++it;

    // If the iterator reaches the end, wrap around to the beginning
    if (it == players_bs_.end()) {
        it = players_bs_.begin();
    }

    while (it->second == FINISHED){
        ++it;
        if (it == players_bs_.end()){
            it = players_bs_.begin();
        }
    }
    return it;
}

    //------------------------------------------ TEST FUNCTIONS ------------------------------------------
    // These functions are only used to create the test environment for the unit tests These functions will be removed after the deadline
    void Battle::setPlayerRoles(std::map<ClientID,PlayerRole> battlestate){
        players_bs_ = battlestate;
    }