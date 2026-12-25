#include <random>
#include <gtest/gtest.h>
#include "../Server/include/game.hpp"
#include "../Server/include/battle.hpp"
#include "../Server/include/card_manager.hpp"
#include <Networking/util.hpp>
#include "../include/server.hpp"



// Test fixture for the Game class
class DurakGameTest : public ::testing::Test {
protected:
    Game* game; // Use pointer to reset easily
    std::set<ClientID> clients;

    void SetUp() override {
        clients = {1, 2, 3}; // Initialize clients
        game = new Game(clients);
    }

    void TearDown() override {
        delete game;
    }
};

// Test: Verify roles are assigned correctly during game construction
TEST_F(DurakGameTest, TestGameConstructor_PlayerRoles) {
    ASSERT_EQ(game->getPlayerRoles().size(), clients.size())
        << "Player roles not initialized correctly";

    for (const auto& [id, role] : game->getPlayerRoles()) {
        EXPECT_TRUE(role == ATTACKER || role == DEFENDER || role == CO_ATTACKER || role == IDLE)
            << "Invalid role assigned to player " << id;
    }
}


// Test: Validate trump card and last card initialization
TEST_F(DurakGameTest, TestGameConstructor_TrumpCardInitialization) {
    std::optional<Suit> trump = std::make_optional<Suit>(game->getCardManager()->getTrump());
    ASSERT_NE(trump, std::nullopt)
        << "Trump card suit was not set correctly";

    Card last_card = game->getCardManager()->getLastCard();
    ASSERT_EQ(last_card.suit, trump)
        << "Last card suit does not match the trump suit";
}

// Test: Validate player hands during initialization
TEST_F(DurakGameTest, TestGameConstructor_PlayerHandsInitialization) {
    for (auto client : clients) {
        auto hand = game->getCardManager()->getPlayerHand(client);

        ASSERT_EQ(hand.size(), 6) << "Player " << client << " does not have 6 cards in their hand";

        for (size_t i = 0; i < hand.size(); ++i) {
            for (size_t j = i + 1; j < hand.size(); ++j) {
                ASSERT_NE(hand[i], hand[j])
                    << "Duplicate cards found in player " << client << "'s hand";
            }
        }
    }
}

// Test: Validate player roles and Battle initialization consistency
TEST_F(DurakGameTest, TestGameConstructor_PlayerRolesAndBattleConsistency) {
    ASSERT_NE(game->getCurrentBattle(), nullptr)
        << "Battle object was not initialized during game construction";

    const auto& player_roles = game->getPlayerRoles();
    for (const auto& [id, role] : player_roles) {
        EXPECT_EQ(game->getCurrentBattle()->getPlayerRole(id), role)
            << "Role mismatch for player " << id << " between Game and Battle";
    }
}

// Test: Validate correctness of defender and second attacker logic
TEST_F(DurakGameTest, TestGameConstructor_DefenderAndSecondAttacker) {
    const auto& player_roles = game->getPlayerRoles();

    ClientID first_attacker = -1;
    for (const auto& [id, role] : player_roles) {
        if (role == ATTACKER) {
            first_attacker = id;
            break;
        }
    }
    ASSERT_NE(first_attacker, -1) << "First attacker was not determined";

    auto attacker_it = std::find(clients.begin(), clients.end(), first_attacker);
    ASSERT_NE(attacker_it, clients.end()) << "First attacker not found in player list";

    auto expected_defender = (std::next(attacker_it) == clients.end()) ? clients.begin() : std::next(attacker_it);

    ClientID actual_defender = -1;
    for (const auto& [id, role] : player_roles) {
        if (role == DEFENDER) {
            actual_defender = id;
            break;
        }
    }
    ASSERT_NE(actual_defender, -1) << "Defender was not determined";
    EXPECT_EQ(actual_defender, *expected_defender) << "Defender role assignment is incorrect";

    auto defender_it = std::find(clients.begin(), clients.end(), actual_defender);
    ASSERT_NE(defender_it, clients.end()) << "Defender not found in player list";

    auto expected_second_attacker = (std::next(defender_it) == clients.end()) ? clients.begin() : std::next(defender_it);

    ClientID actual_second_attacker = -1;
    for (const auto& [id, role] : player_roles) {
        if (role == CO_ATTACKER) {
            actual_second_attacker = id;
            break;
        }
    }
    ASSERT_NE(actual_second_attacker, -1) << "Second attacker was not determined";
    EXPECT_EQ(actual_second_attacker, *expected_second_attacker)
        << "Second attacker role assignment is incorrect";
}

// Main function to run all tests
// A rematch: the Room passes who starts (the player after the last durak), whoever holds the lowest trump
TEST(DurakGameStarter, FirstAttackerHintIsUsed) {
    for(ClientID hint : {ClientID(1), ClientID(2), ClientID(3), ClientID(4)}) {
        std::set<ClientID> players = {1, 2, 3, 4};
        Game game(players, {}, hint);
        auto roles = game.getPlayerRoles();
        const ClientID defender = hint == 4 ? 1 : hint + 1;
        const ClientID co_attacker = defender == 4 ? 1 : defender + 1;
        EXPECT_EQ(roles[hint], ATTACKER) << "hint " << hint;
        EXPECT_EQ(roles[defender], DEFENDER) << "hint " << hint;
        EXPECT_EQ(roles[co_attacker], CO_ATTACKER) << "hint " << hint;
    }
}

// a hint that is not a player of this game is ignored (the lowest trump starts as usual)
TEST(DurakGameStarter, UnknownHintIsIgnored) {
    std::set<ClientID> players = {1, 2, 3};
    Game game(players, {}, 99);
    auto roles = game.getPlayerRoles();
    int attackers = 0;
    for(const auto& [id, role] : roles) attackers += role == ATTACKER;
    EXPECT_EQ(attackers, 1);
    EXPECT_EQ(roles.count(99), 0u);
}

////////////////////
// whole games with random moves: they must end
////////////////////

namespace {
    // Everybody tries random moves (the game ignores the illegal ones). leave_after: a random player leaves after
    // this many tries if there are still cards to draw (0 = nobody). Returns the tries, or -1 if the game got stuck.
    int playRandomGame(int player_count, std::mt19937& random, int leave_after = 0, unsigned deck_size = 52) {
        std::set<ClientID> players;
        for(int i = 1; i <= player_count; i++) players.insert(i);
        Game game(players, {}, 0, deck_size);
        CardManager* cards = game.getCardManager();
        const auto pick = [&random](std::size_t n) { return std::uniform_int_distribution<std::size_t>(0, n - 1)(random); };
        for(int tries = 1; tries <= 100000; tries++) {
            if(game.result()) return tries;
            if(tries == leave_after && cards->getNumberOfCardsOnDeck() > 0) game.removePlayer(1 + pick(player_count));
            const ClientID player = 1 + pick(player_count);
            const std::vector<Card> hand = cards->getPlayerHand(player);
            if(hand.empty() || pick(8) == 0) {
                auto action = std::make_unique<ClientActionEvent>();
                const std::size_t kind = pick(20);
                action->action = kind == 0 ? CLIENTACTION_PICK_UP : kind < 4 ? CLIENTACTION_PASS_ON : CLIENTACTION_OK;
                game.handleClientActionEvent(std::move(action), player);
            } else {
                auto play = std::make_unique<PlayCardEvent>();
                play->cards.insert(hand[pick(hand.size())]);
                play->slot = static_cast<CardSlot>(pick(6));
                game.handleClientCardEvent(std::move(play), player);
            }
        }
        return -1;
    }
}

TEST(WholeGames, EndWithTwoToEightPlayers) {
    std::mt19937 random(1);
    for(int players = 2; players <= 8; players++) {
        for(int i = 0; i < (players == 2 ? 30 : 4); i++) {
            ASSERT_GT(playRandomGame(players, random), 0) << "game " << i << " with " << players << " players got stuck";
        }
    }
}

TEST(WholeGames, EndWith36Cards) {
    std::mt19937 random(3);
    for(int players = 2; players <= 5; players++) {
        for(int i = 0; i < 20; i++) {
            ASSERT_GT(playRandomGame(players, random, 0, 36), 0) << "game " << i << " with " << players << " players and 36 cards got stuck";
        }
    }
}

TEST(SmallDeck, Has36CardsFromTheSixUp) {
    for(int player_count = 2; player_count <= 5; player_count++) {
        std::set<ClientID> players;
        for(int i = 1; i <= player_count; i++) players.insert(i);
        CardManager cards(players, 36);
        EXPECT_EQ(cards.getDeckSize(), 36u);
        EXPECT_EQ(cards.getNumberOfCardsOnDeck(), 36u - 6 * player_count);
        std::set<unsigned> seen;
        const auto see = [&](ClientID id) {
            for(const Card& card : cards.getPlayerHand(id)) {
                EXPECT_GE(card.rank, RANK_SIX);
                EXPECT_TRUE(seen.insert(card.toInt()).second) << "a card twice";
            }
        };
        for(ClientID id : players) see(id);
        // draw the rest of the deck
        while(cards.getNumberOfCardsOnDeck() > 0) {
            cards.clearPlayerHand(1);
            cards.distributeNewCards(1, {{1, ATTACKER}});
            see(1);
        }
        EXPECT_EQ(seen.size(), 36u);
        EXPECT_TRUE(seen.count(cards.getLastCard().toInt())) << "the trump card is the last one drawn";
    }
}

TEST(WholeGames, EndAfterAPlayerLeftWhileThereAreCardsToDraw) {
    std::mt19937 random(2);
    for(int i = 0; i < 100; i++) {
        ASSERT_GT(playRandomGame(3, random, 1 + i * 7), 0) << "game " << i << " got stuck after one of 3 players left";
    }
}

int main(int argc, char **argv) {
    ::testing::InitGoogleTest(&argc, argv);
    return RUN_ALL_TESTS();
}
