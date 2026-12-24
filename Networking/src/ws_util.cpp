#include "ws_util.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <algorithm>

#include <algorithm>
#include <cctype>
#include <cstring>
#include <vector>

namespace WsUtil {

    namespace {
        inline uint32_t rotl(uint32_t x, int n) { return (x << n) | (x >> (32 - n)); }
    }

    // plain SHA-1, only used for the handshake accept key (not for anything security relevant)
    std::array<uint8_t, 20> sha1(const std::string& data) {
        uint32_t h[5] = {0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0};

        std::vector<uint8_t> msg(data.begin(), data.end());
        const uint64_t bit_len = static_cast<uint64_t>(data.size()) * 8;
        msg.push_back(0x80);
        while(msg.size() % 64 != 56) msg.push_back(0);
        for(int i = 7; i >= 0; --i) msg.push_back(static_cast<uint8_t>(bit_len >> (i * 8)));

        for(size_t chunk = 0; chunk < msg.size(); chunk += 64) {
            uint32_t w[80];
            for(int i = 0; i < 16; ++i) {
                w[i] = (uint32_t(msg[chunk + 4*i]) << 24) | (uint32_t(msg[chunk + 4*i + 1]) << 16) |
                       (uint32_t(msg[chunk + 4*i + 2]) << 8) | uint32_t(msg[chunk + 4*i + 3]);
            }
            for(int i = 16; i < 80; ++i) w[i] = rotl(w[i-3] ^ w[i-8] ^ w[i-14] ^ w[i-16], 1);

            uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
            for(int i = 0; i < 80; ++i) {
                uint32_t f, k;
                if(i < 20)      { f = (b & c) | (~b & d);           k = 0x5A827999; }
                else if(i < 40) { f = b ^ c ^ d;                    k = 0x6ED9EBA1; }
                else if(i < 60) { f = (b & c) | (b & d) | (c & d);  k = 0x8F1BBCDC; }
                else            { f = b ^ c ^ d;                    k = 0xCA62C1D6; }
                uint32_t temp = rotl(a, 5) + f + e + k + w[i];
                e = d; d = c; c = rotl(b, 30); b = a; a = temp;
            }
            h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
        }

        std::array<uint8_t, 20> out;
        for(int i = 0; i < 5; ++i) {
            out[4*i]     = static_cast<uint8_t>(h[i] >> 24);
            out[4*i + 1] = static_cast<uint8_t>(h[i] >> 16);
            out[4*i + 2] = static_cast<uint8_t>(h[i] >> 8);
            out[4*i + 3] = static_cast<uint8_t>(h[i]);
        }
        return out;
    }

    std::string base64Encode(const uint8_t* data, size_t length) {
        static const char* table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        std::string out;
        out.reserve(((length + 2) / 3) * 4);
        size_t i = 0;
        while(i + 2 < length) {
            uint32_t n = (uint32_t(data[i]) << 16) | (uint32_t(data[i+1]) << 8) | data[i+2];
            out.push_back(table[(n >> 18) & 63]);
            out.push_back(table[(n >> 12) & 63]);
            out.push_back(table[(n >> 6) & 63]);
            out.push_back(table[n & 63]);
            i += 3;
        }
        if(i + 1 == length) {
            uint32_t n = uint32_t(data[i]) << 16;
            out.push_back(table[(n >> 18) & 63]);
            out.push_back(table[(n >> 12) & 63]);
            out += "==";
        } else if(i + 2 == length) {
            uint32_t n = (uint32_t(data[i]) << 16) | (uint32_t(data[i+1]) << 8);
            out.push_back(table[(n >> 18) & 63]);
            out.push_back(table[(n >> 12) & 63]);
            out.push_back(table[(n >> 6) & 63]);
            out.push_back('=');
        }
        return out;
    }

    std::string acceptKey(const std::string& client_key) {
        static const std::string guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        auto digest = sha1(client_key + guid);
        return base64Encode(digest.data(), digest.size());
    }

    bool percentDecode(const std::string& in, std::string& out) {
        out.clear();
        for(size_t i = 0; i < in.size(); ++i) {
            if(in[i] != '%') { out.push_back(in[i]); continue; }
            if(i + 2 >= in.size() || !std::isxdigit((unsigned char)in[i+1]) || !std::isxdigit((unsigned char)in[i+2])) return false;
            const char hex[3] = {in[i+1], in[i+2], 0};
            const char decoded = static_cast<char>(std::strtol(hex, nullptr, 16));
            if(decoded == '\0') return false; // never allow NUL bytes in paths
            out.push_back(decoded);
            i += 2;
        }
        return true;
    }

    std::string toLower(std::string s) {
        std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c){ return std::tolower(c); });
        return s;
    }

    std::string trim(const std::string& s) {
        size_t b = s.find_first_not_of(" \t\r\n");
        if(b == std::string::npos) return "";
        size_t e = s.find_last_not_of(" \t\r\n");
        return s.substr(b, e - b + 1);
    }

    std::string etagOf(const std::string& body) {
        static const char* digits = "0123456789abcdef";
        const auto hash = sha1(body);
        std::string tag = "\"";
        for(size_t i = 0; i < 8; ++i) { // 64 bits: plenty to tell two versions of one file apart
            tag.push_back(digits[hash[i] >> 4]);
            tag.push_back(digits[hash[i] & 0x0f]);
        }
        return tag + "\"";
    }

    bool etagMatches(const std::string& if_none_match, const std::string& etag) {
        if(etag.size() < 3) return false;
        const std::string mine = etag.substr(1, etag.size() - 2); // without the quotes
        size_t start = 0;
        while(start <= if_none_match.size()) {
            size_t comma = if_none_match.find(',', start);
            if(comma == std::string::npos) comma = if_none_match.size();
            std::string tag = trim(if_none_match.substr(start, comma - start));
            start = comma + 1;
            if(tag == "*") return true;
            if(tag.rfind("W/", 0) == 0) tag = tag.substr(2);
            if(tag.size() < 2 || tag.front() != '"' || tag.back() != '"') continue;
            tag = tag.substr(1, tag.size() - 2);
            // "abc" or a proxy's "abc-gzip"; the suffix is only letters
            if(tag == mine) return true;
            if(tag.size() > mine.size() + 1 && tag.compare(0, mine.size(), mine) == 0 && tag[mine.size()] == '-' &&
               tag.find_first_not_of("abcdefghijklmnopqrstuvwxyz", mine.size() + 1) == std::string::npos) return true;
        }
        return false;
    }

    std::string addressKey(const std::string& ip) {
        in6_addr v6{};
        if(inet_pton(AF_INET6, ip.c_str(), &v6) != 1) return ip; // IPv4 (or not an address): counted as it is
        char buffer[INET6_ADDRSTRLEN] = {0};
        if(IN6_IS_ADDR_V4MAPPED(&v6)) {
            inet_ntop(AF_INET, &v6.s6_addr[12], buffer, sizeof(buffer));
            return buffer;
        }
        std::fill(v6.s6_addr + 8, v6.s6_addr + 16, 0); // keep the network, drop the machine's own 64 bits
        inet_ntop(AF_INET6, &v6, buffer, sizeof(buffer));
        return std::string(buffer) + "/64";
    }

    std::string proxiedAddress(const std::string& name, const std::string& value) {
        std::string address = value;
        if(name == "x-forwarded-for") {
            const size_t comma = address.rfind(',');
            if(comma != std::string::npos) address = address.substr(comma + 1);
        } else if(address.find(',') != std::string::npos) {
            return "";
        }
        address = trim(address);
        if(address.size() >= 64) return "";
        return address;
    }

    std::string cookieValue(const std::string& cookie_header, const std::string& name) {
        size_t begin = 0;
        while(begin < cookie_header.size()) {
            size_t end = cookie_header.find(';', begin);
            if(end == std::string::npos) end = cookie_header.size();
            const std::string cookie = trim(cookie_header.substr(begin, end - begin));
            if(cookie.compare(0, name.size() + 1, name + "=") == 0) return cookie.substr(name.size() + 1);
            begin = end + 1;
        }
        return "";
    }
}
