// Example bot "Simple": a few rules of thumb, no card counting. A good start for your own bot.
#include "durak_bot.hpp"

#include <algorithm>
#include <set>

using namespace durak;

Move decide(const View& view) {
    // how much a card is worth keeping: trumps above everything else
    auto worth = [&](Card card) { return rank(card) + (view.isTrump(card) ? 13 : 0); };
    auto find = [&](MoveType type) -> const Move* {
        for(const Move& move : view.legalMoves) if(move.type == type) return &move;
        return nullptr;
    };
    auto fallback = [&]() {
        if(const Move* pickUp = find(MoveType::PickUp)) return *pickUp;
        return view.legalMoves[0];
    };
    std::vector<Move> plays;
    for(const Move& move : view.legalMoves) if(move.type == MoveType::Play) plays.push_back(move);
    // the cheapest of these moves (each plays one card)
    auto cheapest = [&](const std::vector<Move>& moves) -> const Move* {
        const Move* best = nullptr;
        for(const Move& move : moves) {
            if(!best || worth(move.cards[0]) < worth(best->cards[0])) best = &move;
        }
        return best;
    };
    const bool lateGame = view.deck == 0;

    if(view.role == Role::Defender) {
        // reflecting only shows a trump: always good
        if(const Move* passOn = find(MoveType::PassOn)) return *passOn;
        // beat the open attacks, each with the cheapest card; pick up if one can not be beaten
        std::set<Card> used;
        const Move* first = nullptr;
        std::vector<Move> options;
        for(int slot = 0; slot < 6; slot++) {
            if(!view.table[slot].open()) continue;
            options.clear();
            for(const Move& move : plays) {
                if(move.slot % 6 == slot && !used.count(move.cards[0])) options.push_back(move);
            }
            const Move* best = cheapest(options);
            if(!best) return fallback();
            used.insert(best->cards[0]);
            if(!first) {
                for(const Move& move : plays) if(move == *best) first = &move;
            }
        }
        // do not waste high trumps early
        int highTrumps = 0;
        for(Card card : used) if(view.isTrump(card) && rank(card) >= JACK) highTrumps++;
        if(highTrumps && view.deck > 8) return fallback();
        return first ? *first : fallback();
    }

    // attacking: the cheapest card; throwing in: cheap cards only (any card at the end of the game)
    const bool tableEmpty = std::all_of(view.table.begin(), view.table.end(), [](const Slot& s) { return s.empty(); });
    if(tableEmpty) {
        const Move* best = cheapest(plays);
        return best ? *best : view.legalMoves[0];
    }
    std::vector<Move> throwIns;
    for(const Move& move : plays) {
        if(lateGame || (!view.isTrump(move.cards[0]) && rank(move.cards[0]) < JACK)) throwIns.push_back(move);
    }
    if(const Move* best = cheapest(throwIns)) return *best;
    if(const Move* ok = find(MoveType::Ok)) return *ok;
    return view.legalMoves[0];
}
