// Regression tests for bugs found by playing many bot games against the server.
#include <gtest/gtest.h>
#include <string>
#include <unordered_set>
#include "../Server/include/server.hpp"
#include "../Server/include/battle.hpp"
#include "../Server/include/card_manager.hpp"
#include "../Server/include/game.hpp"
#include <Networking/util.hpp>

namespace {

// a card manager with an empty deck and exactly the given hands (trump: hearts)
void setHands(CardManager& cm, const std::map<ClientID, std::vector<Card>>& hands) {
    cm.eraseDeck();
    cm.setTrump(SUIT_HEARTS);
    for(ClientID id : cm.getPlayers()) {
        cm.clearPlayerHand(id);
    }
    for(const auto& [id, cards] : hands) {
        for(const Card& c : cards) {
            cm.addCardToPlayerHand(id, c);
        }
    }
}

std::vector<Card> one(Rank r, Suit s) { return {Card(r, s)}; }

size_t countRole(const std::map<ClientID, PlayerRole>& roles, PlayerRole role) {
    size_t n = 0;
    for(const auto& entry : roles) {
        if(entry.second == role) {
            ++n;
        }
    }
    return n;
}

} // namespace

// 1v1: a defender who picked up could send "Done" and the cards on the table were thrown away
TEST(BugFixes, DefenderCanNotDiscardCardsWithDoneIn1v1) {
    CardManager cm({1, 2});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_CLUBS)}},
                  {2, {Card(RANK_FIVE, SUIT_DIAMONDS), Card(RANK_NINE, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_ENDGAME, {{1, ATTACKER}, {2, DEFENDER}}, cm, {});

    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    battle.handleActionEvent(2, CLIENTACTION_PICK_UP);

    battle.handleActionEvent(2, CLIENTACTION_OK); // only attackers have a Done button
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 2u);
    EXPECT_TRUE(cm.getMiddleSlot(0).has_value());
    EXPECT_FALSE(battle.battleIsDone());

    battle.handleActionEvent(1, CLIENTACTION_OK); // the attacker is done: the defender takes the card
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 3u);
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_EQ(battle.getPlayerRolesMap().at(1), ATTACKER); // the defender loses the turn
    EXPECT_EQ(battle.getPlayerRolesMap().at(2), DEFENDER);
}

// after a pick up, a thrown in card re-opened the battle and the defender had to press Pick up again
TEST(BugFixes, ThrowInAfterPickUpDoesNotReopenTheBattle) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_SEVEN, SUIT_SPADES), Card(RANK_TWO, SUIT_DIAMONDS)}},
                  {2, {Card(RANK_FIVE, SUIT_DIAMONDS), Card(RANK_NINE, SUIT_DIAMONDS), Card(RANK_THREE, SUIT_DIAMONDS), Card(RANK_FOUR, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_SEVEN, SUIT_DIAMONDS), Card(RANK_EIGHT, SUIT_CLUBS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});

    auto first = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(first, 1, CARDSLOT_1);
    battle.handleActionEvent(2, CLIENTACTION_PICK_UP);

    auto more = one(RANK_SEVEN, SUIT_SPADES);
    battle.handleCardEvent(more, 1, CARDSLOT_2);
    EXPECT_TRUE(cm.getMiddleSlot(1).has_value());
    // still "picked up": Done from both attackers ends the battle without another Pick up
    battle.handleActionEvent(1, CLIENTACTION_OK);
    battle.handleActionEvent(3, CLIENTACTION_OK);
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 6u);
}

// attacking with more cards than the defender can take used to be ignored without a message
TEST(BugFixes, AttackLargerThanDefenderHandIsRefused) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_SEVEN, SUIT_SPADES)}},
                  {2, {Card(RANK_NINE, SUIT_CLUBS)}},
                  {3, {Card(RANK_EIGHT, SUIT_CLUBS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    std::vector<Card> both = {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_SEVEN, SUIT_SPADES)};
    battle.handleCardEvent(both, 1, CARDSLOT_1);
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());
    EXPECT_EQ(cm.getNumberOfCardsInHand(1), 2u);
}

// passing the attack on to a player who can not take all the cards is not allowed
TEST(BugFixes, PassOnNeedsEnoughCardsAtTheNextPlayer) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_CLUBS)}},
                  {2, {Card(RANK_SEVEN, SUIT_SPADES), Card(RANK_NINE, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_FIVE, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    auto pass = one(RANK_SEVEN, SUIT_SPADES);
    battle.handleCardEvent(pass, 2, CARDSLOT_2);
    EXPECT_FALSE(cm.getMiddleSlot(1).has_value());
    EXPECT_EQ(battle.getPlayerRolesMap().at(2), DEFENDER);
}

// with 3 players, after a pass on the attack limit came from the player who passed (the old defender)
// instead of the new defender: someone with 2 cards could be attacked with 3
TEST(BugFixes, PassOnLimitsTheAttackToTheNewDefendersCards) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_CLUBS)}},
                  {2, {Card(RANK_SEVEN, SUIT_SPADES), Card(RANK_SEVEN, SUIT_HEARTS), Card(RANK_NINE, SUIT_DIAMONDS),
                       Card(RANK_TEN, SUIT_DIAMONDS), Card(RANK_JACK, SUIT_DIAMONDS), Card(RANK_QUEEN, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_FIVE, SUIT_DIAMONDS), Card(RANK_SIX, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    auto pass = one(RANK_SEVEN, SUIT_SPADES);
    battle.handleCardEvent(pass, 2, CARDSLOT_2);
    ASSERT_EQ(battle.getPlayerRolesMap().at(3), DEFENDER); // passed on to player 3, who holds 2 cards
    ASSERT_EQ(battle.getPlayerRolesMap().at(2), ATTACKER);

    auto third = one(RANK_SEVEN, SUIT_HEARTS);
    battle.handleCardEvent(third, 2, CARDSLOT_3);
    EXPECT_FALSE(cm.getMiddleSlot(2).has_value());
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 5u);
}

// a round where the defender beat everything with their last card ended only after Done from the
// attackers, although nobody could add a card any more
TEST(BugFixes, RoundEndsWhenTheDefenderHasNoCardsLeft) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                  {2, {Card(RANK_EIGHT, SUIT_CLUBS)}},
                  {3, {Card(RANK_SEVEN, SUIT_DIAMONDS), Card(RANK_TWO, SUIT_SPADES)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    auto defend = one(RANK_EIGHT, SUIT_CLUBS);
    battle.handleCardEvent(defend, 2, CARDSLOT_1);

    EXPECT_TRUE(battle.battleIsDone()); // nobody pressed Done
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());
}

// a Done pressed before everything was beaten (the app does not show the button then) was stored
// and counted later, so the round could end without that attacker having been asked
TEST(BugFixes, DoneOnlyCountsOnceEverythingIsBeaten) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                  {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_TWO, SUIT_DIAMONDS), Card(RANK_THREE, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_SEVEN, SUIT_DIAMONDS), Card(RANK_TWO, SUIT_SPADES)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    battle.handleActionEvent(3, CLIENTACTION_OK); // empty table
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    battle.handleActionEvent(1, CLIENTACTION_OK); // the attack is still open
    auto defend = one(RANK_EIGHT, SUIT_CLUBS);
    battle.handleCardEvent(defend, 2, CARDSLOT_1);

    battle.handleActionEvent(3, CLIENTACTION_OK);
    EXPECT_FALSE(battle.battleIsDone()); // the attacker's early Done does not count
    battle.handleActionEvent(1, CLIENTACTION_OK);
    EXPECT_TRUE(battle.battleIsDone());
}

// a co-attacker who played their last card crashed the server when the battle ended (use after free)
TEST(BugFixes, CoAttackerRunningOutOfCards) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                  {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_QUEEN, SUIT_DIAMONDS), Card(RANK_TWO, SUIT_SPADES)}},
                  {3, {Card(RANK_SEVEN, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    auto a = one(RANK_SEVEN, SUIT_CLUBS), c = one(RANK_SEVEN, SUIT_DIAMONDS);
    battle.handleCardEvent(a, 1, CARDSLOT_1);
    battle.handleCardEvent(c, 3, CARDSLOT_2);
    auto d1 = one(RANK_EIGHT, SUIT_CLUBS), d2 = one(RANK_QUEEN, SUIT_DIAMONDS);
    battle.handleCardEvent(d1, 2, CARDSLOT_1);
    battle.handleCardEvent(d2, 2, CARDSLOT_2);
    battle.handleActionEvent(1, CLIENTACTION_OK);
    battle.handleActionEvent(3, CLIENTACTION_OK);

    EXPECT_TRUE(battle.battleIsDone());
    const auto roles = battle.getPlayerRolesMap();
    EXPECT_EQ(roles.count(3), 0u); // out of the game
    EXPECT_EQ(countRole(roles, ATTACKER), 1u);
    EXPECT_EQ(countRole(roles, DEFENDER), 1u);
}

// the game is over once the deck is empty and at most one player holds cards
TEST(BugFixes, GameResult) {
    std::set<ClientID> players = {1, 2, 3};
    Game game(players, {{1, "a"}, {2, "b"}, {3, "c"}});
    EXPECT_FALSE(game.result().has_value()); // deck not empty

    CardManager* cm = game.getCardManager();
    cm->eraseDeck();
    EXPECT_FALSE(game.result().has_value()); // everybody still has cards
    cm->clearPlayerHand(1);
    cm->clearPlayerHand(2);
    ASSERT_TRUE(game.result().has_value());
    EXPECT_EQ(*game.result(), 3); // the last player with cards is the durak
    cm->clearPlayerHand(3);
    EXPECT_EQ(*game.result(), 0); // nobody has cards left: a draw
}

// after a battle the defender draws last, also when they sit between the attacker and the co-attacker
TEST(BugFixes, DefenderDrawsLast) {
    CardManager cm({1, 2, 3});
    for(ClientID id : cm.getPlayers()) {
        cm.clearPlayerHand(id);
    }
    while(cm.getNumberOfCardsOnDeck() > 3) {
        cm.addCardToPlayerHandFromDeck(1); // leaves only 3 cards on the deck
    }
    cm.clearPlayerHand(1);
    for(Rank r : {RANK_TWO, RANK_THREE, RANK_FOUR, RANK_FIVE, RANK_SIX}) {
        cm.addCardToPlayerHand(3, Card(r, SUIT_CLUBS));
    }

    // seat order from the attacker: 3, 1 (defender), 2 (co-attacker)
    cm.distributeNewCards(3, {{3, ATTACKER}, {1, DEFENDER}, {2, CO_ATTACKER}});
    EXPECT_EQ(cm.getNumberOfCardsInHand(3), 6u);
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 2u);
    EXPECT_EQ(cm.getNumberOfCardsInHand(1), 0u);
    EXPECT_EQ(cm.getNumberOfCardsOnDeck(), 0u);
}

// five players, too few cards for everyone: the first attacker, then the co-attacker after the defender,
// then the others around the table; the defender (right after the first attacker) gets nothing
TEST(BugFixes, DrawOrderAroundTheTable) {
    CardManager cm({1, 2, 3, 4, 5});
    while(cm.getNumberOfCardsOnDeck() > 6) {
        cm.addCardToPlayerHandFromDeck(3); // leaves only 6 cards on the deck
    }
    const std::map<ClientID, unsigned> in_hand = {{1, 4}, {2, 5}, {3, 6}, {4, 3}, {5, 2}};
    for(const auto& [id, n] : in_hand) {
        cm.clearPlayerHand(id);
        for(unsigned i = 0; i < n; i++) cm.addCardToPlayerHand(id, Card(static_cast<Rank>(RANK_TWO + i), SUIT_CLUBS));
    }

    cm.distributeNewCards(4, {{4, ATTACKER}, {5, DEFENDER}, {1, CO_ATTACKER}, {2, IDLE}, {3, IDLE}});
    EXPECT_EQ(cm.getNumberOfCardsInHand(4), 6u); // first attacker: 3 cards
    EXPECT_EQ(cm.getNumberOfCardsInHand(1), 6u); // co-attacker: 2 cards
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 6u); // next one: the last card
    EXPECT_EQ(cm.getNumberOfCardsInHand(3), 6u);
    EXPECT_EQ(cm.getNumberOfCardsInHand(5), 2u); // the defender: nothing left
    EXPECT_EQ(cm.getNumberOfCardsOnDeck(), 0u);
}

// the attacker pressed done, then the co-attacker left: the battle waited forever for the co-attacker
TEST(BugFixes, CoAttackerLeavesAfterAttackerPressedDone) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                  {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_TWO, SUIT_SPADES)}},
                  {3, {Card(RANK_FIVE, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    auto defend = one(RANK_EIGHT, SUIT_CLUBS);
    battle.handleCardEvent(defend, 2, CARDSLOT_1);
    battle.handleActionEvent(1, CLIENTACTION_OK);
    EXPECT_FALSE(battle.battleIsDone()); // waits for the co-attacker

    cm.clearPlayerHand(3); // the co-attacker leaves
    battle.handlePlayerLeft(3);
    EXPECT_EQ(battle.getPlayerRolesMap().count(3), 0u);
    EXPECT_FALSE(battle.battleIsDone()); // the attacker has to confirm again

    battle.handleActionEvent(1, CLIENTACTION_OK);
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());
}

// when the defender leaves, the cards on the table are discarded and the next battle starts
TEST(BugFixes, DefenderLeavesDuringTheBattle) {
    CardManager cm({1, 2, 3, 4});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                  {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_TWO, SUIT_SPADES)}},
                  {3, {Card(RANK_FIVE, SUIT_DIAMONDS)}},
                  {4, {Card(RANK_SIX, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}, {4, IDLE}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);

    cm.clearPlayerHand(2); // the defender leaves
    battle.handlePlayerLeft(2);
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());
    const auto roles = battle.getPlayerRolesMap();
    EXPECT_EQ(roles.count(2), 0u);
    EXPECT_EQ(countRole(roles, ATTACKER), 1u);
    EXPECT_EQ(countRole(roles, DEFENDER), 1u);
}

////////////////////
// two players (casual rooms)
////////////////////

// a deck that is not empty: hands are given, the rest does not matter
void setHandsKeepDeck(CardManager& cm, const std::map<ClientID, std::vector<Card>>& hands) {
    for(ClientID id : cm.getPlayers()) cm.clearPlayerHand(id);
    for(const auto& [id, cards] : hands) for(const Card& c : cards) cm.addCardToPlayerHand(id, c);
}

// the first round waited for the "Done" of a co-attacker, and with two players there is none
TEST(TwoPlayers, FirstRoundEndsWithTheDoneOfTheAttacker) {
    for(const bool picks_up : {false, true}) {
        CardManager cm({1, 2});
        setHandsKeepDeck(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                              {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_TWO, SUIT_SPADES)}}});
        cm.setTrump(SUIT_HEARTS);
        Battle battle(BATTLETYPE_FIRST, {{1, ATTACKER}, {2, DEFENDER}}, cm, {});
        auto attack = one(RANK_SEVEN, SUIT_CLUBS);
        battle.handleCardEvent(attack, 1, CARDSLOT_1);
        auto defence = one(RANK_EIGHT, SUIT_CLUBS);
        if(picks_up) battle.handleActionEvent(2, CLIENTACTION_PICK_UP);
        else battle.handleCardEvent(defence, 2, CARDSLOT_1);
        EXPECT_FALSE(battle.battleIsDone()) << "the attacker may still throw in";
        battle.handleActionEvent(1, CLIENTACTION_OK);
        EXPECT_TRUE(battle.battleIsDone()) << "the round waits for a co-attacker who does not exist";
        EXPECT_EQ(battle.getPlayerRolesMap().at(1), picks_up ? ATTACKER : DEFENDER);
        EXPECT_EQ(cm.getNumberOfCardsInHand(1), 6u) << "the attacker draws again";
    }
}

// whoever played the last card of their hand was out, although there were cards to draw
TEST(TwoPlayers, AnEmptyHandDrawsAgainWhileThereIsADeck) {
    for(const bool deck : {true, false}) {
        CardManager cm({1, 2});
        const std::map<ClientID, std::vector<Card>> hands = {{1, {Card(RANK_SEVEN, SUIT_CLUBS)}},
                                                            {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_TWO, SUIT_SPADES)}}};
        if(deck) setHandsKeepDeck(cm, hands);
        else setHands(cm, hands);
        cm.setTrump(SUIT_HEARTS);
        Battle battle(BATTLETYPE_ENDGAME, {{1, ATTACKER}, {2, DEFENDER}}, cm, {});
        auto attack = one(RANK_SEVEN, SUIT_CLUBS);
        battle.handleCardEvent(attack, 1, CARDSLOT_1);
        EXPECT_EQ(battle.getPlayerRolesMap().at(1), deck ? ATTACKER : FINISHED);
        if(!deck) continue;
        auto defence = one(RANK_EIGHT, SUIT_CLUBS);
        battle.handleCardEvent(defence, 2, CARDSLOT_1);
        EXPECT_TRUE(battle.battleIsDone());
        EXPECT_EQ(cm.getNumberOfCardsInHand(1), 6u);
        EXPECT_EQ(cm.getNumberOfCardsInHand(2), 6u);
        EXPECT_EQ(countRole(battle.getPlayerRolesMap(), ATTACKER), 1u);
        EXPECT_EQ(countRole(battle.getPlayerRolesMap(), DEFENDER), 1u);
    }
}

TEST(TwoPlayers, ReflectingTurnsTheAttackAround) {
    CardManager cm({1, 2});
    setHandsKeepDeck(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_SPADES)}},
                          {2, {Card(RANK_SEVEN, SUIT_HEARTS), Card(RANK_TWO, SUIT_SPADES)}}});
    cm.setTrump(SUIT_HEARTS);
    Battle battle(BATTLETYPE_ENDGAME, {{1, ATTACKER}, {2, DEFENDER}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    battle.handleActionEvent(2, CLIENTACTION_PASS_ON);
    EXPECT_EQ(battle.getPlayerRolesMap().at(2), ATTACKER);
    EXPECT_EQ(battle.getPlayerRolesMap().at(1), DEFENDER);
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 2u) << "the trump is only shown";
    battle.handleActionEvent(1, CLIENTACTION_PICK_UP);
    battle.handleActionEvent(2, CLIENTACTION_OK);
    EXPECT_TRUE(battle.battleIsDone());
}

// somebody left while the attacker had just played the last card of their hand: the attacker was removed
// too, and with one player in the round nobody could move any more
TEST(TwoPlayers, AnAttackerWithoutCardsStaysInWhenSomebodyLeaves) {
    CardManager cm({1, 2, 3});
    setHandsKeepDeck(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS)}},
                          {2, {Card(RANK_EIGHT, SUIT_CLUBS), Card(RANK_TWO, SUIT_SPADES)}},
                          {3, {Card(RANK_NINE, SUIT_SPADES)}}});
    cm.setTrump(SUIT_HEARTS);
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    cm.clearPlayerHand(3);
    battle.handlePlayerLeft(3);
    EXPECT_EQ(battle.getPlayerRolesMap(), (std::map<ClientID, PlayerRole>{{1, ATTACKER}, {2, DEFENDER}}));
    auto defence = one(RANK_EIGHT, SUIT_CLUBS);
    battle.handleCardEvent(defence, 2, CARDSLOT_1);
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_EQ(cm.getNumberOfCardsInHand(1), 6u);
}

// an attacker who played their last card had to press "Done" although they could not throw in anything
TEST(BugFixes, AttackerWithoutCardsDoesNotHaveToPressDoneAfterPickUp) {
    CardManager cm({1, 2, 3, 4});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS)}},
                  {2, {Card(RANK_FIVE, SUIT_DIAMONDS), Card(RANK_SIX, SUIT_DIAMONDS)}}, // more than one card, the table is not full
                  {3, {Card(RANK_EIGHT, SUIT_SPADES)}},
                  {4, {Card(RANK_NINE, SUIT_SPADES)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}, {4, IDLE}}, cm, {});

    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1); // player 1 has no cards left now
    battle.handleActionEvent(2, CLIENTACTION_PICK_UP);
    EXPECT_FALSE(battle.battleIsDone()); // the co-attacker can still throw in

    battle.handleActionEvent(3, CLIENTACTION_OK); // only the co-attacker presses Done
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 3u);
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());
}

TEST(BugFixes, AttackerWithoutCardsDoesNotHaveToPressDoneAfterDefense) {
    CardManager cm({1, 2, 3, 4});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS)}},
                  {2, {Card(RANK_NINE, SUIT_CLUBS), Card(RANK_FIVE, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_EIGHT, SUIT_SPADES)}},
                  {4, {Card(RANK_NINE, SUIT_SPADES)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}, {4, IDLE}}, cm, {});

    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    auto beat = one(RANK_NINE, SUIT_CLUBS);
    battle.handleCardEvent(beat, 2, CARDSLOT_1);
    EXPECT_FALSE(battle.battleIsDone());

    battle.handleActionEvent(3, CLIENTACTION_OK);
    EXPECT_TRUE(battle.battleIsDone());
    EXPECT_EQ(cm.getNumberOfCardsInHand(2), 1u);
}

// found by the rules engine (web/js/engine.js): reflecting after picking up moved the roles, and with
// a finished player removed the battle waited forever for a co-attacker that did not exist any more
TEST(BugFixes, NoReflectAfterPickUp) {
    CardManager cm({1, 2, 3});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_KING, SUIT_CLUBS)}},
                  {2, {Card(RANK_SEVEN, SUIT_HEARTS), Card(RANK_FIVE, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_NINE, SUIT_DIAMONDS), Card(RANK_TEN, SUIT_DIAMONDS)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});

    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    battle.handleActionEvent(2, CLIENTACTION_PICK_UP);
    battle.handleActionEvent(2, CLIENTACTION_PASS_ON); // the 7 of hearts is a trump of the attacked rank

    EXPECT_EQ(battle.getPlayerRolesMap().at(1), ATTACKER);
    EXPECT_EQ(battle.getPlayerRolesMap().at(2), DEFENDER);
    EXPECT_EQ(battle.getPlayerRolesMap().at(3), CO_ATTACKER);
    EXPECT_FALSE(battle.battleIsDone());
}

// a player who already finished (not in the battle any more) could be added back as an attacker
TEST(BugFixes, FinishedPlayerIsNotAddedBack) {
    CardManager cm({1, 2, 3, 4});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_CLUBS)}},
                  {2, {Card(RANK_NINE, SUIT_DIAMONDS), Card(RANK_FIVE, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_EIGHT, SUIT_SPADES)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}}, cm, {});

    auto attack = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    battle.handleActionEvent(4, CLIENTACTION_PICK_UP);
    battle.handleActionEvent(4, CLIENTACTION_PASS_ON);

    EXPECT_EQ(battle.getPlayerRolesMap().count(4), 0u);
    EXPECT_EQ(countRole(battle.getPlayerRolesMap(), ATTACKER), 1u);
}


// reported: after two pass ons with sevens, the co-attacker could not throw in their 7 of hearts
// although the defender still had a card. The server accepts it (the report was likely a misplay)
TEST(BugFixes, CoAttackerThrowsInAfterTwoPassOns) {
    CardManager cm({1, 2, 3, 4});
    setHands(cm, {{1, {Card(RANK_SEVEN, SUIT_DIAMONDS), Card(RANK_SEVEN, SUIT_HEARTS), Card(RANK_JACK, SUIT_HEARTS), Card(RANK_KING, SUIT_HEARTS)}},
                  {2, {Card(RANK_SEVEN, SUIT_SPADES), Card(RANK_TWO, SUIT_DIAMONDS), Card(RANK_FOUR, SUIT_DIAMONDS)}},
                  {3, {Card(RANK_SEVEN, SUIT_CLUBS), Card(RANK_TWO, SUIT_CLUBS), Card(RANK_THREE, SUIT_CLUBS)}},
                  {4, {Card(RANK_THREE, SUIT_HEARTS), Card(RANK_EIGHT, SUIT_HEARTS), Card(RANK_NINE, SUIT_HEARTS), Card(RANK_TWO, SUIT_SPADES)}}});
    Battle battle(BATTLETYPE_NORMAL, {{1, ATTACKER}, {2, DEFENDER}, {3, CO_ATTACKER}, {4, IDLE}}, cm, {});
    auto attack = one(RANK_SEVEN, SUIT_DIAMONDS), pass1 = one(RANK_SEVEN, SUIT_SPADES), pass2 = one(RANK_SEVEN, SUIT_CLUBS);
    battle.handleCardEvent(attack, 1, CARDSLOT_1);
    battle.handleCardEvent(pass1, 2, CARDSLOT_2);
    battle.handleCardEvent(pass2, 3, CARDSLOT_3);
    ASSERT_EQ(battle.getPlayerRolesMap().at(4), DEFENDER);
    ASSERT_EQ(battle.getPlayerRolesMap().at(1), CO_ATTACKER);

    auto d1 = one(RANK_THREE, SUIT_HEARTS), d2 = one(RANK_EIGHT, SUIT_HEARTS), d3 = one(RANK_NINE, SUIT_HEARTS);
    battle.handleCardEvent(d1, 4, CARDSLOT_1);
    battle.handleCardEvent(d2, 4, CARDSLOT_2);
    battle.handleCardEvent(d3, 4, CARDSLOT_3);
    battle.handleActionEvent(3, CLIENTACTION_OK); // the attacker is done, the co-attacker is not
    EXPECT_FALSE(battle.battleIsDone());

    auto seven = one(RANK_SEVEN, SUIT_HEARTS);
    battle.handleCardEvent(seven, 1, CARDSLOT_4);
    EXPECT_TRUE(cm.getMiddleSlot(3).has_value());
    EXPECT_EQ(cm.getNumberOfCardsInHand(1), 2u);
}

// a card that is not in the hand, or an attack on a full table: refused, nothing changes. An assert used to be the
// only check, and the release build has none: it wrote outside the hand and the table and could crash the server
TEST(BugFixes, CardsThatCanNotBePlayedChangeNothing) {
    CardManager cm({1, 2});
    const Card seven(RANK_SEVEN, SUIT_CLUBS);
    const Card king(RANK_KING, SUIT_CLUBS);
    const Card missing(RANK_ACE, SUIT_SPADES);
    setHands(cm, {{1, {seven}}, {2, {king}}});

    EXPECT_FALSE(cm.attackCard(missing, 1)) << "attack with a card that is not in the hand";
    EXPECT_EQ(cm.getPlayerHand(1), std::vector<Card>{seven});
    EXPECT_FALSE(cm.getMiddleSlot(0).has_value());

    ASSERT_TRUE(cm.attackCard(seven, 1));
    EXPECT_FALSE(cm.defendCard(missing, 2, 0)) << "defence with a card that is not in the hand";
    EXPECT_EQ(cm.getPlayerHand(2), std::vector<Card>{king});
    EXPECT_FALSE(cm.getMiddleSlot(6).has_value());

    for(int slot = 1; slot < 6; ++slot) {
        cm.placeAttackCard(Card(static_cast<Rank>(slot), SUIT_DIAMONDS), slot);
    }
    EXPECT_FALSE(cm.attackCard(king, 2)) << "a seventh attack: all six places are taken";
    EXPECT_EQ(cm.getPlayerHand(2), std::vector<Card>{king});
}

// The shuffle was seeded with one 32-bit number: only ~4.3 billion possible decks, so a player could try them all
// against their own cards and learn everyone's hand. With so few decks, 300,000 games contain about 10 identical
// deals (birthday paradox: n^2 / 2^33); the chance of none is about e^-10. With 256 random bits there are none.
TEST(ShuffleSecurity, NoTwoGamesGetTheSameDeal) {
    constexpr int GAMES = 300000;
    std::unordered_set<std::string> deals;
    deals.reserve(GAMES);
    int repeated = 0;
    for(int i = 0; i < GAMES; ++i) {
        CardManager cards({1, 2});
        std::string deal;
        for(ClientID player : {1u, 2u}) {
            for(const Card& card : cards.getPlayerHand(player)) {
                deal.push_back(static_cast<char>(card.rank));
                deal.push_back(static_cast<char>(card.suit));
            }
        }
        if(!deals.insert(deal).second) ++repeated;
    }
    EXPECT_EQ(repeated, 0) << repeated << " of " << GAMES << " games got a deal that an earlier game already had: "
                           << "the shuffle has too few possible decks (is it seeded with only 32 bits?)";
}
