#include <algorithm>
#include <array>
#include <cstdint>
#include <cassert>
#include <random>
#include <iostream>
#include "../include/server.hpp"
#include "../include/card_manager.hpp"
#include <Networking/secure_random.hpp>


CardManager::CardManager(std::set<ClientID> players, unsigned deck_size) : deck_size_(deck_size), players(players){
    // initialize the deck with all its cards (52 or 36)
    fillDeck();

    // initialize the map playerHands with empty vectors to the corresponding players 
    // so we dont access a empty map
    for(ClientID id : players){
        player_hands_[id] = std::vector<Card>();
    }
    
    // shuffle the deck and distribute 6 cards to each player
    shuffleCards();

    // determine the trump suit
    determineTrump();
    // send out a message to all clients with the current status of the cards
    cardUpdate();
}

CardManager::~CardManager() = default;

bool CardManager::hasCardsInHand(ClientID playerID, const std::unordered_set<Card>& cards){
    auto it = player_hands_.find(playerID);
    if(it == player_hands_.end()) return false;
    for(const Card& card : cards){
        if(std::find(it->second.begin(), it->second.end(), card) == it->second.end()) return false;
    }
    return true;
}

bool CardManager::hasLongSuit(ClientID playerID, int cards) const {
    const auto it = player_hands_.find(playerID);
    if(it == player_hands_.end()) return false;
    std::map<Suit, int> count;
    for(const Card& card : it->second){
        if(++count[card.suit] >= cards) return true;
    }
    return false;
}

void CardManager::shuffleCards(){
    // Check if deck has been initialized properly
    assert(deck_.size() == deck_size_ && "Deck must be complete before shuffling");
    // The generator gets 256 random bits from the operating system. Seeded with a single 32-bit number (as before),
    // there were only about 4 billion possible decks: a player could try them all against their own 6 cards and the
    // trump card, and so learn everyone's hand and the draw pile. 256 bits leave nothing to try (52! is ~2^226).
    std::array<std::uint32_t, 8> seed_words;
    SecureRandom::bytes(reinterpret_cast<unsigned char*>(seed_words.data()), sizeof(seed_words));
    std::seed_seq seed(seed_words.begin(), seed_words.end());
    std::mt19937 g(seed);
    // shuffle the deck
    std::shuffle(deck_.begin(), deck_.end(), g);

    
    // distribute cards to player
    for (auto pl : players){
        // Check if players hands are empty
        assert(player_hands_[pl].empty() && "Player's hand should be empty before dealing");

        // distribute the top 6 cards to the player
        player_hands_[pl].insert(player_hands_[pl].begin(), deck_.begin(), deck_.begin()+6);

        // initialize the player number of cards so each player has 6
        player_number_of_cards_[pl] = 6;

        // remove cards from deck
        deck_.erase(deck_.begin(), deck_.begin()+6);
    }

}

void CardManager::determineTrump(){
    // Check if deck has been initialized properly
    assert(deck_.size() == deck_size_ - (6 * player_hands_.size()) && !deck_.empty() && "Deck must be complete before determining trump");

    // Assign pointer
    last_card_ = std::make_shared<Card>(deck_.back());

    // Check if pointer has been assigned
    assert(last_card_ && "Pointer to last card is void");

    trump_card_ = *last_card_;
    trump_ = trump_card_.suit;
}

std::vector<Card> CardManager::getPlayerHand (ClientID PlayerID){
    return player_hands_[PlayerID];
}

std::vector<std::pair<std::optional<Card>,std::optional<Card>> > CardManager::getMiddle(){
    return middle_;
}

unsigned int CardManager::getNumberActivePlayers(){
    unsigned int activePlayers = 0;
    if(getNumberOfCardsOnDeck()){
        activePlayers = player_hands_.size();
    } else {
        activePlayers = std::count_if(player_hands_.begin(), player_hands_.end(), [](const std::pair<const ClientID, std::vector<Card>>& pair) {
            return !pair.second.empty();
        });
    }

    return activePlayers;
}

unsigned int CardManager::getNumberOfCardsInHand(ClientID PlayerID){
    return player_hands_[PlayerID].size();
}

unsigned int CardManager::getNumberOfCardsOnDeck() const{
    return deck_.size();
}

bool CardManager::attackCard(Card card, ClientID PlayerID){
    // Check that this card is actually in the players Hands. Room::validatePlayCard refuses such a move before it gets
    // here; not an assert, because the release build removes those and erasing end() would crash the whole server
    if(!hasCardsInHand(PlayerID, {card})){
        std::cerr << "Error: attack with a card that is not in the players hand." << std::endl;
        return false;
    }
    // save position of the card in the players hand
    auto cardPosition = std::find(player_hands_[PlayerID].begin(), player_hands_[PlayerID].end(), card);
    
    // Position of next free slot in the middle should be passed to this function
    int free_slot = -1;
    for (size_t i = 0; i < 6; ++i) {
        if (!middle_[i].first.has_value()) {
            free_slot = i;
            break;
        }
    }

    if (free_slot == -1) {
        std::cerr << "Error: No free slot available in Middle." << std::endl;
        return false;
    }

    // Place the card in the identified slot
    middle_[free_slot].first = card;

    // remove card from player hand
    player_hands_[PlayerID].erase(cardPosition);

    // Update middle number of cards in middle & in player hand
    ++number_cards_middle_;
    --player_number_of_cards_[PlayerID];
    return true;
}

bool CardManager::defendCard(Card card, ClientID PlayerID, unsigned int slot){
    // Check that this card is actually in the players Hands (see attackCard)
    if(!hasCardsInHand(PlayerID, {card})){
        std::cerr << "Error: defence with a card that is not in the players hand." << std::endl;
        return false;
    }
    // save position of the card in the players hand
    auto cardPosition = std::find(player_hands_[PlayerID].begin(), player_hands_[PlayerID].end(), card);
    // Place Card
    middle_[slot % 6].second=card;
    
    // Remove card from the players hand
    player_hands_[PlayerID].erase(cardPosition);
    
    // Update number of cards in middle & in player hand
    ++number_cards_middle_;
    --player_number_of_cards_[PlayerID];
    return true;
}

void CardManager::clearMiddle(){
    assert(middle_.size() <=6 && "middle_ shouldn't have more than six slots");
    assert(middle_.size() > 0 && "Middle is empty, this function shouldn't be called on an empty middle");
    // if the middle is not empty 
    if(!middle_.empty()){
        // iterate over the middle
        for(auto& slot : middle_){
            // discard the bottom card
            if(slot.first.has_value()){
                discarded_cards_.push_back(slot.first.value());
            }
            // discard the top card
            if(slot.second.has_value()){
                discarded_cards_.push_back(slot.second.value());
            }
            // clear the pair 
            slot = {std::nullopt, std::nullopt};
        }
    }
    
    // update number of cards in middle
    number_cards_middle_ = middle_.size();
}   

void CardManager::pickUp(ClientID playerID_def){

    assert(middle_.size()<=6 && "middle shouldn't have more than six slots");

    // if the middle is not empty
    if(!middle_.empty()){
        // iterate over the middle
        for(auto& slot : middle_){
            // place the bottom card into the defenders hand
            if(slot.first.has_value()){
                player_hands_[playerID_def].push_back(slot.first.value());
                player_number_of_cards_[playerID_def]++;
            }
            // place the top card into the defenders hand
            if(slot.second.has_value()){
                player_hands_[playerID_def].push_back(slot.second.value());
                player_number_of_cards_[playerID_def]++;
            }
            // set slot to no value top and bottom 
            slot = {std::nullopt, std::nullopt};
        }
    }
}   

//PRE: correct order for picking up cards saved in attack_order_
//POST: cards have been assigned from deck to player hands in the correcr order
void CardManager::distributeNewCards(ClientID first, std::map<ClientID, PlayerRole> players) {
    if(players.empty()) {
        return;
    }
    auto f_it = players.find(first);
    if(f_it == players.end()) f_it = players.begin();
    auto it = f_it;

    // the attackers draw first (starting with the first attacker), the defender always draws last
    ClientID defender = 0;
    do {
        if(it->second == DEFENDER) {
            defender = it->first;
        } else {
            drawFromMiddle(it->first);
        }
        it++;
        if(it == players.end()) it = players.begin();
    } while (it != f_it);

    if(defender != 0) {
        drawFromMiddle(defender);
    }
}

void CardManager::drawFromMiddle(ClientID playerID){
    // If there are cards in the deck and the player has less than six cards, assign cards to the players hand until the player has 6
    while (getNumberOfCardsInHand(playerID) < 6 && getNumberOfCardsOnDeck()){
        player_hands_[playerID].push_back(deck_.front());
        deck_.pop_front();
        --number_cards_in_deck_;
        ++player_number_of_cards_[playerID];
    }
}

bool CardManager::compareCards(Card card1, Card card2){
    if (card1.suit == trump_){
        return card2.suit==trump_ && card2.rank > card1.rank;
    }
    return card2.suit==trump_ || (card2.suit==card1.suit && card2.rank > card1.rank);
}

Suit CardManager::getTrump(){
    return trump_;
}

void CardManager::fillDeck() {
    const int lowest = RANK_ACE + 1 - static_cast<int>(deck_size_) / 4; // 52 cards: RANK_TWO, 36 cards: RANK_SIX
    for (int suit = SUIT_CLUBS; suit <= SUIT_HEARTS; ++suit) {  // Iterate over all suits
        for (int rank = lowest; rank <= RANK_ACE; ++rank) {      // Iterate over all ranks of the deck
            deck_.push_back(Card(static_cast<Rank>(rank), static_cast<Suit>(suit)));
        }
    }
}


void CardManager::cardUpdate() {
    CardUpdate card_message;
    for(ClientID pl : players) card_message.opponent_cards[pl] = player_hands_[pl].size();
    card_message.draw_pile_cards = deck_.size();
    card_message.trump_card = trump_card_;
    card_message.trump_suit = trump_;

    // iterate trough middle cards
    for(int i = 0; i < middle_.size(); ++i){
        if(middle_[i].first.has_value()){
            card_message.middle_cards[static_cast<CardSlot>(i)] = middle_[i].first.value();
        }
        if(middle_[i].second.has_value()){
            card_message.middle_cards[static_cast<CardSlot>(i + 6)] = middle_[i].second.value();
        }
    }

    // the hands that may be shown (ranked: only of players who chose to, see Room), sent to watchers
    // and to players who are out (no cards left, nothing to draw)
    CardUpdate open_message = card_message;
    for(ClientID pl : players) {
        if(!shown_hands_.count(pl)) continue;
        open_message.hands[pl] = std::list<Card>(player_hands_[pl].begin(), player_hands_[pl].end());
    }

    // send a update to all players
    for(ClientID client : players) {
        const bool out = deck_.empty() && player_hands_[client].empty();
        CardUpdate& message = out ? open_message : card_message;
        message.hand = std::list<Card>(player_hands_[client].begin(), player_hands_[client].end());
        Network::sendMessage(std::make_unique<CardUpdate>(message), client);
    }
    open_message.hand.clear();
    for(ClientID client : watchers_) {
        Network::sendMessage(std::make_unique<CardUpdate>(open_message), client);
    }
}

// bool CardManager::gameIsOver(){
//     return getNumberActivePlayers() == 1;
// }

// bool CardManager::playerFinished(ClientID playerID){
//     return (!getNumberOfCardsInHand(playerID) && !getNumberOfCardsOnDeck());
// }



//------------------------------------------ TEST FUNCTIONS ------------------------------------------
//These functions are only used to create the test environment for the unit tests These functions will be removed after the deadline
void CardManager::placeAttackCard(Card card, int slot){
    middle_[slot % 6].first = card;
}

void CardManager::addCardToPlayerHand(ClientID playerID, const Card& card) {
    bool flag = false;

    for(int i = 0; i < player_hands_[playerID].size(); ++i){
        if (player_hands_[playerID].at(i)== card){
            flag = true; //card is already in the hand
            break;
        }
    }
    if(flag == false){
        player_hands_[playerID].push_back(card);
        player_number_of_cards_[playerID]++;
    }
}

std::optional<Card> CardManager::getMiddleSlot(uint slot) {
    auto stack = middle_[slot%6];
    if(slot/6) return stack.second; //top
    else return stack.first;        //bottom
}


void CardManager::eraseDeck() {
    deck_.clear();
}

void CardManager::setTrump(Suit trump_suit){
    trump_ = trump_suit;
}

void CardManager::clearPlayerHand(ClientID player_id) {
    if (player_hands_.find(player_id) != player_hands_.end()) {
        player_hands_[player_id].clear();
        player_number_of_cards_[player_id] = 0;
    }
}

unsigned int CardManager::putRandomCardsInMiddle() {
    // Clear the middle before placing new cards
    clearMiddle();

    unsigned int cards_added = 0;
    std::random_device rd;
    std::mt19937 gen(rd());
    std::uniform_int_distribution<int> dis(1, 6); // Random number of bottom slots to fill (1 to 6)



    int num_bottom_slots_to_fill = dis(gen);

    // Fill random cards in the middle
    for (int i = 0; i < num_bottom_slots_to_fill; ++i) {

        if (!deck_.empty()) {
            // Place a card in the bottom slot
            middle_[i].first = deck_.front();
            deck_.pop_front();
            ++number_cards_middle_;
            ++cards_added;

            // Randomly decide whether to fill the top slot (if deck is not empty)
            std::uniform_int_distribution<int> fill_top_dis(0, 1); // 0: no top card, 1: place top card
            if (!deck_.empty() && fill_top_dis(gen) == 1) {
                middle_[i].second = deck_.front();
                deck_.pop_front();
                ++number_cards_middle_;
                ++cards_added;
            }

        }
    }
    return cards_added;
}

void CardManager::addCardToPlayerHandFromDeck(ClientID playerID){
    player_hands_[playerID].push_back(deck_.front());
    deck_.pop_front();

}
