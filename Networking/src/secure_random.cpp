#include <Networking/secure_random.hpp>

#include <fstream>
#include <mutex>
#include <stdexcept>
#include <vector>

namespace SecureRandom {

    void bytes(unsigned char* buffer, std::size_t length) {
        static std::mutex mut;
        static std::ifstream urandom("/dev/urandom", std::ios::in | std::ios::binary);
        std::lock_guard<std::mutex> lock(mut);
        if(!urandom) throw std::runtime_error("secure random source /dev/urandom unavailable");
        urandom.read(reinterpret_cast<char*>(buffer), static_cast<std::streamsize>(length));
        if(!urandom) throw std::runtime_error("failed to read from /dev/urandom");
    }

    std::string hex(std::size_t num_bytes) {
        static const char* digits = "0123456789abcdef";
        std::vector<unsigned char> raw(num_bytes);
        bytes(raw.data(), raw.size());
        std::string out;
        out.reserve(num_bytes * 2);
        for(unsigned char b : raw) {
            out.push_back(digits[b >> 4]);
            out.push_back(digits[b & 0x0f]);
        }
        return out;
    }

    unsigned int uniform(unsigned int upper_exclusive) {
        if(upper_exclusive == 0) throw std::invalid_argument("uniform: upper bound must be > 0");
        // rejection sampling to avoid modulo bias
        const unsigned int limit = 0xffffffffu - (0xffffffffu % upper_exclusive);
        while(true) {
            unsigned int value;
            bytes(reinterpret_cast<unsigned char*>(&value), sizeof(value));
            if(value < limit) return value % upper_exclusive;
        }
    }

    std::string fromAlphabet(std::size_t length, const std::string& alphabet) {
        if(alphabet.empty()) throw std::invalid_argument("fromAlphabet: empty alphabet");
        std::string out;
        out.reserve(length);
        for(std::size_t i = 0; i < length; ++i) out.push_back(alphabet[uniform(alphabet.size())]);
        return out;
    }
}
