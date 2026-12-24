#include "../include/game.hpp"
#include "../include/battle.hpp"
#include "../include/card_manager.hpp"
#include "../include/server.hpp"
#include <Networking/secure_random.hpp>
#include <iterator>


Game::Game(std::set<ClientID> &players, const std::map<ClientID, std::string> &player_names, ClientID first_attacker_hint, unsigned deck_size)
    : card_manager_(players, deck_size), player_names_(player_names) {
    // What does need to happen when a game of durak is created?
        // - Create a deck of 52 (or 36) cards      //
        // - Shuffle the deck                       //
        // - Determine the trump suit               // 
        // - Distribute 6 cards to each player      // all done in the constructor of the card_manager
        // - Determine the first attacker
        Suit trump = card_manager_.getTrump();
        Card current_lowest_trump = Card(RANK_ACE, trump);
        // iterate through all players and find the one with the lowest trump card
        ClientID first_attacker = 0; // 0 means no one has a trump (0 is never a valid ClientID)
        for(auto i : players){
            std::vector<Card> hand = card_manager_.getPlayerHand(i);
            // iterate through hand
            for(unsigned j = 0; j < hand.size(); j++){
                if(hand[j].suit == trump && hand[j].rank <= current_lowest_trump.rank){
                    current_lowest_trump = hand[j];
                    first_attacker = i;
                }
            }
        }
        // a rematch at the same table: the player after the last durak starts (chosen by the Room)
        if(first_attacker_hint != 0 && players.count(first_attacker_hint)) {
            first_attacker = first_attacker_hint;
        }
        if(first_attacker == 0){
            // no one has a trump, choose a random player as the first attacker
            // (was rand() % players.size(), which is an index and not a ClientID)
            auto random_it = players.begin();
            std::advance(random_it, SecureRandom::uniform(players.size()));
            first_attacker = *random_it;
        }

        // determine the defender
        auto it = players.find(first_attacker);
        it++;
        if(it == players.end()) it = players.begin();
        ClientID first_defender = *it;

        // determine the second attacker
        it = players.find(first_defender);
        it++;
        if(it == players.end()) it = players.begin();
        ClientID second_attacker = *it;


    // set private member player_roles_
    for(auto i : players){
        if(i == first_attacker){
            player_roles_[i] = ATTACKER;
        }
        else if(i == first_defender){
            player_roles_[i] = DEFENDER;
        }
        else if(i == second_attacker){
            player_roles_[i] = CO_ATTACKER;
        }
        else{
            player_roles_[i] = IDLE;
        }
    }

    // Start the first battle
    // the constructor of Battle will then communicate to the clients the roles of the players
    current_battle_ = Battle(BATTLETYPE_FIRST, player_roles_, card_manager_, finished_players_);
    current_battle_->setPlayerNames(player_names_);
}


void Game::createBattle(){
    // What does need to happen when a new battle is created?
        // - Check if the game is in the endgame
        // - Create a new battle

    // determines at what stage the game is (BattleType) and creates battles accordingly
    // if only two players remain it should create an endgame battle
    if(card_manager_.getNumberActivePlayers() == 2){
        current_battle_ = Battle(BATTLETYPE_ENDGAME, player_roles_, card_manager_, finished_players_);
        current_battle_->setPlayerNames(player_names_);
        return;
    } else {
        current_battle_ = Battle(BATTLETYPE_NORMAL, player_roles_, card_manager_, finished_players_);
        current_battle_->setPlayerNames(player_names_);
        return;
    }
}


void Game::handleClientActionEvent(std::unique_ptr<Message> message, ClientID client){

    // if there is a game pass on the action event to the battle
    if(current_battle_.has_value()){

        ClientActionEvent* return_cacte = dynamic_cast<ClientActionEvent*>(message.get());
        ClientAction action = return_cacte->action;
        current_battle_->handleActionEvent(client, action);

        // if the battle is done, update the player roles and reset the battle
        if(current_battle_->battleIsDone()){
            player_roles_ = current_battle_->getPlayerRolesMap();
            current_battle_.reset();
        }

    } else {
        std::cerr << "No active game to handle action event." << std::endl;
    }
    return;
}


ClientID Game::findlastplayer(){
    ClientID lastplayer = -1;
    unsigned count = 0;
    for(auto i : current_battle_->getPlayerRolesMap()){
        if(i.second != FINISHED){
            lastplayer = i.first;
            ++count;
        }
    }
    assert(count == 1 && "There should only be one player left");
    assert(lastplayer != -1 && "No player found");
    return lastplayer;
}


ClientID Game::handleClientCardEvent(std::unique_ptr<Message> message, ClientID client){
    // if there is a battle and we need to handle the card event
    if(current_battle_.has_value()){

        PlayCardEvent* return_pce = dynamic_cast<PlayCardEvent*>(message.get());

        // calls game function handleClientCardEvent();
        std::vector<Card> vector_of_cards;
        for(auto card : return_pce->cards){
            vector_of_cards.push_back(card);
        }
        CardSlot slot = return_pce->slot;

        current_battle_->handleCardEvent(vector_of_cards, client, slot);

    } else {

        createBattle();
        PlayCardEvent* return_pce = dynamic_cast<PlayCardEvent*>(message.get());

        // calls game function handleClientCardEvent();
        std::vector<Card> vector_of_cards;
        for(auto card : return_pce->cards){
            vector_of_cards.push_back(card);
        }
        CardSlot slot = return_pce->slot;

        current_battle_->handleCardEvent(vector_of_cards, client, slot);
    }
    // a card can end the battle too (a throw in after a pick up that fills the table)
    if(current_battle_.has_value() && current_battle_->battleIsDone()){
        player_roles_ = current_battle_->getPlayerRolesMap();
        current_battle_.reset();
    }
    // the room asks result() whether the game is over; kept for the tests: the durak, or 0
    const auto outcome = result();
    return outcome.value_or(0);
}

std::optional<ClientID> Game::result() {
    if(card_manager_.getNumberOfCardsOnDeck() > 0) {
        return std::nullopt;
    }

    std::vector<ClientID> holding;
    for(ClientID c : card_manager_.getPlayers()) {
        if(card_manager_.getNumberOfCardsInHand(c) > 0) {
            holding.push_back(c);
        }
    }
    if(holding.size() > 1) {
        return std::nullopt;
    }

    isgameover_ = true;
    if(holding.empty()) {
        return 0; // the last players ran out of cards at the same time: a draw
    }
    return holding.front();
}


bool Game::isgameOver(){
    return isgameover_;
}


void Game::resync(){
    card_manager_.cardUpdate();
    if(current_battle_.has_value()){
        current_battle_->resendState();
        return;
    }
    // between two battles: rebuild the role overview from the stored roles
    BattleStateUpdate update;
    update.defender = 0;
    for(const auto& [id, role] : player_roles_){
        if(role == ATTACKER) update.attackers.push_front(id);
        else if(role == CO_ATTACKER) update.attackers.push_back(id);
        else if(role == DEFENDER) update.defender = id;
        else update.idle.push_back(id);
    }
    AvailableActionUpdate no_actions;
    no_actions.ok = false;
    no_actions.pass_on = false;
    no_actions.pick_up = false;
    for(ClientID c : card_manager_.getPlayers()){
        if(update.defender != 0) Network::sendMessage(std::make_unique<BattleStateUpdate>(update), c);
        Network::sendMessage(std::make_unique<AvailableActionUpdate>(no_actions), c);
    }
    for(ClientID c : card_manager_.getWatchers()){
        if(update.defender != 0) Network::sendMessage(std::make_unique<BattleStateUpdate>(update), c);
    }
}


void Game::removePlayer(ClientID client){
    // same behaviour as before: the player's hand is emptied which makes them "finished"
    card_manager_.clearPlayerHand(client);
    if(!current_battle_.has_value()) {
        createBattle();
    }
    current_battle_->handlePlayerLeft(client);

    if(current_battle_->battleIsDone()) {
        player_roles_ = current_battle_->getPlayerRolesMap();
        current_battle_.reset();
    }
    card_manager_.cardUpdate();
}
