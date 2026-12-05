#pragma once

#include <string>
#include <cstddef>

/*
Cryptographically secure randomness for anything an attacker must not be able
to guess (session tokens, room codes). Reads from the operating system CSPRNG
(/dev/urandom). Do NOT use rand() or std::mt19937 for these.
*/
namespace SecureRandom {
    // fills buffer with random bytes, throws std::runtime_error if the OS source is unavailable
    void bytes(unsigned char* buffer, std::size_t length);

    // random lowercase hex string with 2*num_bytes characters
    std::string hex(std::size_t num_bytes);

    // random string of the given length using only characters from alphabet (unbiased)
    std::string fromAlphabet(std::size_t length, const std::string& alphabet);

    // unbiased random integer in [0, upper_exclusive)
    unsigned int uniform(unsigned int upper_exclusive);
}
