// Example bot "Random": plays any move the rules allow. The easiest bot to beat.
#include "durak_bot.hpp"

#include <random>

using namespace durak;

Move decide(const View& view) {
    static std::mt19937 random{std::random_device{}()};
    std::uniform_int_distribution<std::size_t> pick(0, view.legalMoves.size() - 1);
    return view.legalMoves[pick(random)];
}
