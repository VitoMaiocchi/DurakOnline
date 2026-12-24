#pragma once

#include "card_manager.hpp"
#include "../../Networking/include/Networking/util.hpp"
#include "../../Networking/include/Networking/message.hpp"
#include "battle.hpp"

#include <vector>
#include <tuple>
#include <map>
#include <set>
#include <optional>
#include <string>

using player_id = unsigned int;

class Game{

    private:
        /**
         * @brief vector of pairs containing the player ids and their roles 
         * has to be stored here because battle will be destructed and created again
         * 
         */
        std::map<ClientID, PlayerRole> player_roles_;

        /**
         * @brief current battle which is created when an attack is started and destroyed when the battle is over
         * 
         */
        std::optional<Battle> current_battle_ = std::nullopt;
        
        /**
         * @brief card manager for the current game, handles all card related functions (shuffling, dealing, etc.)
         * 
         */
        CardManager card_manager_;


        /**
         * @brief set of player ids that have finished the game
         * 
         */
        std::set<ClientID> finished_players_;
        
        bool isgameover_ = false;

        /**
         * @brief display names of the players (used for popups)
         */
        std::map<ClientID, std::string> player_names_;

    public:

        /**
         * @brief Construct a new Game object
         * 
         * @param players set of player ids that are in the game
         * @param first_attacker_hint who attacks first; 0 = the player with the lowest trump
         * @param deck_size 52 cards or 36 (6 up to Ace)
         */
        Game(std::set<ClientID> &players, const std::map<ClientID, std::string> &player_names = {}, ClientID first_attacker_hint = 0,
             unsigned deck_size = 52);

        friend class DurakGameTest;

        /**
         * @brief creates a new battle object depending on how many players are left in the game (normal or endgame where endgame is only two players left)
         * 
         */
        void createBattle();

        // bool isStarted();
        // bool resetGame();
        // void updateTurnOrder();
        // void updateFinishedPlayers();
        
        /**
         * @brief handles the client action event (pick up, pass on, ok)
         * 
         * @param message message containing the action
         * @param client client id of the player that sent the message
         * 
         */
        void handleClientActionEvent(std::unique_ptr<Message> message, ClientID client);

        /**
         * @brief handles the client card event (attack, defend)
         * 
         * @param message message containing the card event
         * @param client client id of the player that sent the message
         * @return ClientID client id of the durak if the game is over, 0 otherwise
         */
        ClientID handleClientCardEvent(std::unique_ptr<Message> message, ClientID client);

        /**
         * @brief finds the last player that has cards left in his hand
         * 
         * @return ClientID client id of the last player aka the durak
         */
        ClientID findlastplayer();

        //
        // setter and getter functions
        //
        
            // getter functions
        /**
         * @brief checks if the game is over
         * 
         * @return true if the game is over, false otherwise
         */
        bool isgameOver();

        /**
         * @brief The result once the game is over: the deck is empty and at most one player still holds cards.
         * @return std::nullopt while the game goes on, otherwise the durak (the last player with cards),
         *         or 0 if the last players ran out of cards at the same time (a draw).
         */
        std::optional<ClientID> result();

        /**
         * @brief getter function for the current battle
         * 
         * @return Battle* pointer to the current battle
         */
        Battle* getCurrentBattle(){ return current_battle_.has_value() ? &current_battle_.value() : nullptr;}

        /**
         * @brief resends the complete game state (cards, roles, available actions), used when a player reconnects
         */
        void resync();

        /**
         * @brief removes a player that left for good: their hand is cleared and the roles are moved on
         */
        void removePlayer(ClientID client);

        /**
         * @brief getter function for the card manager
         * 
         * @return CardManager* pointer to the card manager
         */
        CardManager* getCardManager(){ return &card_manager_;}

        /**
         * @brief getter function for the player roles
         * 
         * @return std::map<ClientID, PlayerRole> map containing the player ids and their roles
         */
        std::map<ClientID, PlayerRole> getPlayerRoles(){ return player_roles_;}

};