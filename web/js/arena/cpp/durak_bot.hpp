// durak_bot.hpp: everything a C++ bot for the Durak Online bot arena needs.
//
// Write one function. It gets what your player can see and returns one of view.legalMoves:
//
//   #include "durak_bot.hpp"   // optional, the arena adds it anyway
//   using namespace durak;
//
//   Move decide(const View& view) {
//       return view.legalMoves[0];
//   }
//
// The arena compiles your file with clang (C++20, -O2) to WebAssembly. You can use the C++
// standard library (<vector>, <algorithm>, <random>, ...), but no other files and no exceptions.
// std::cout / std::cerr lines show up in your bot's report (the first 40 lines).
// A move may take at most 300 ms, and the bot gets at most 64 MB of memory.
//
// Cards are numbers 0..51: suit(card) = card / 13 (0 clubs, 1 spades, 2 diamonds, 3 hearts),
// rank(card) = card % 13 (0 = 2, 8 = 10, 9 = J, 10 = Q, 11 = K, 12 = A). NO_CARD (-1) = none.
#pragma once

#include <array>
#include <cstdint>
#include <iostream>
#include <vector>

namespace durak {

using Card = int;
constexpr Card NO_CARD = -1;

enum Suit { CLUBS, SPADES, DIAMONDS, HEARTS };
enum Rank { TWO, THREE, FOUR, FIVE, SIX, SEVEN, EIGHT, NINE, TEN, JACK, QUEEN, KING, ACE };

inline int suit(Card card) { return card / 13; }
inline int rank(Card card) { return card % 13; }

enum class Role { Attacker, Defender, CoAttacker, Idle };

enum class MoveType {
    Play,   // put cards on the table: attack, throw in, defend (on the slot of the attack) or pass on (on an empty slot)
    Ok,     // Done: nothing more to throw in
    PickUp, // the defender takes the cards
    PassOn  // reflect: show a trump of the attacked rank
};

struct Move {
    MoveType type = MoveType::Ok;
    std::vector<Card> cards; // Play: one card, or several of one rank
    int slot = 0;            // Play: 0..5

    static Move play(Card card, int slot) { return Move{MoveType::Play, {card}, slot}; }
    static Move play(std::vector<Card> cards, int slot) { return Move{MoveType::Play, std::move(cards), slot}; }
    static Move ok() { return Move{MoveType::Ok, {}, 0}; }
    static Move pickUp() { return Move{MoveType::PickUp, {}, 0}; }
    static Move passOn() { return Move{MoveType::PassOn, {}, 0}; }

    bool operator==(const Move& other) const {
        return type == other.type && (type != MoveType::Play || (cards == other.cards && slot == other.slot));
    }
};

struct Slot {
    Card attack = NO_CARD;
    Card defense = NO_CARD;
    bool empty() const { return attack == NO_CARD; }
    bool open() const { return attack != NO_CARD && defense == NO_CARD; } // attacked, not beaten yet
};

struct Player {
    int id = 0;
    int cards = 0;           // how many cards they hold
    Role role = Role::Idle;
    bool done = false;       // pressed Done in this round
    std::vector<Card> known; // their cards we saw them pick up (and they still hold)
};

struct HistoryEntry {
    int player = 0;
    MoveType type = MoveType::Ok;
    std::vector<Card> cards;
};

struct View {
    int me = 0;                  // my player id
    Role role = Role::Idle;      // my role in this round
    std::vector<Card> hand;      // my cards
    std::array<Slot, 6> table;   // the 6 places on the table
    int trumpSuit = 0;
    Card trumpCard = NO_CARD;    // the card under the deck
    int deck = 0;                // cards left in the deck (the trump card is the last one)
    std::vector<Player> players; // everybody, in seating order (me too)
    std::vector<Card> discard;   // cards out of the game
    bool pickingUp = false;      // the defender takes the cards (the attackers may still throw in)
    int attacksLeft = 0;         // how many more cards the defender can be given in this round
    bool firstRound = false;     // no passing on in the first round
    std::vector<HistoryEntry> history; // every move so far
    std::vector<Move> legalMoves;      // the moves allowed now (never empty when you are asked)

    // true if `defense` beats `attack` (higher card of the same suit, or a trump on a non-trump)
    bool beats(Card attack, Card defense) const {
        if(suit(defense) == suit(attack)) return rank(defense) > rank(attack);
        return suit(defense) == trumpSuit;
    }
    bool isTrump(Card card) const { return suit(card) == trumpSuit; }
};

} // namespace durak

// your function (see the top)
durak::Move decide(const durak::View& view);

/////////////////////////
// the connection to the arena: you do not need to read on
/////////////////////////

namespace durak::detail {

inline std::vector<std::int32_t>& buffer() {
    static std::vector<std::int32_t> data;
    return data;
}

struct Reader {
    const std::int32_t* at;
    const std::int32_t* end;
    int next() { return at < end ? *at++ : 0; }
    std::vector<Card> cards() {
        std::vector<Card> list(static_cast<std::size_t>(next()));
        for(Card& card : list) card = next();
        return list;
    }
};

inline Role role(int value) { return value >= 0 && value <= 3 ? static_cast<Role>(value) : Role::Idle; }
inline MoveType moveType(int value) { return value >= 0 && value <= 3 ? static_cast<MoveType>(value) : MoveType::Ok; }

inline View read(int size) {
    Reader in{buffer().data(), buffer().data() + size};
    View view;
    view.me = in.next();
    view.role = role(in.next());
    view.trumpSuit = in.next();
    view.trumpCard = in.next();
    view.deck = in.next();
    view.pickingUp = in.next() != 0;
    view.attacksLeft = in.next();
    view.firstRound = in.next() != 0;
    view.hand = in.cards();
    for(Slot& slot : view.table) {
        slot.attack = in.next();
        slot.defense = in.next();
    }
    view.players.resize(static_cast<std::size_t>(in.next()));
    for(Player& player : view.players) {
        player.id = in.next();
        player.cards = in.next();
        player.role = role(in.next());
        player.done = in.next() != 0;
        player.known = in.cards();
    }
    view.discard = in.cards();
    view.history.resize(static_cast<std::size_t>(in.next()));
    for(HistoryEntry& entry : view.history) {
        entry.player = in.next();
        entry.type = moveType(in.next());
        entry.cards = in.cards();
    }
    view.legalMoves.resize(static_cast<std::size_t>(in.next()));
    for(Move& move : view.legalMoves) {
        move.type = moveType(in.next());
        move.slot = in.next();
        move.cards = in.cards();
    }
    return view;
}

} // namespace durak::detail

// the arena writes the view into this buffer ...
extern "C" __attribute__((export_name("durak_buffer"))) std::int32_t* durak_buffer(std::int32_t size) {
    durak::detail::buffer().assign(static_cast<std::size_t>(size > 0 ? size : 0), 0);
    return durak::detail::buffer().data();
}

// ... calls this, and reads the move back from the buffer: type, slot, number of cards, cards
extern "C" __attribute__((export_name("durak_decide"))) std::int32_t durak_decide(std::int32_t size) {
    const durak::Move move = decide(durak::detail::read(size));
    std::cout.flush();
    std::cerr.flush();
    auto& out = durak::detail::buffer();
    out.clear();
    out.push_back(static_cast<std::int32_t>(move.type));
    out.push_back(move.slot);
    out.push_back(static_cast<std::int32_t>(move.cards.size()));
    for(durak::Card card : move.cards) out.push_back(card);
    return static_cast<std::int32_t>(out.size());
}

// where the move is (the buffer may have moved)
extern "C" __attribute__((export_name("durak_output"))) const std::int32_t* durak_output() {
    return durak::detail::buffer().data();
}
