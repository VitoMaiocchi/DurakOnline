#pragma once

// small helpers needed for the WebSocket handshake (RFC 6455). Internal to the networking library.

#include <string>
#include <array>
#include <cstdint>

namespace WsUtil {
    std::array<uint8_t, 20> sha1(const std::string& data);
    std::string base64Encode(const uint8_t* data, size_t length);

    // value for the Sec-WebSocket-Accept header computed from the client's Sec-WebSocket-Key
    std::string acceptKey(const std::string& client_key);

    // decodes %XX escapes in an url path, returns false on malformed input
    bool percentDecode(const std::string& in, std::string& out);

    // HTTP caching of the static files (network_server.cpp): the ETag of a file is the start of its SHA-1, in quotes
    std::string etagOf(const std::string& body);
    // true if the request's If-None-Match header names this ETag: also as a weak tag (W/"...") or with the suffix a
    // compressing proxy adds ("...-gzip", Caddy's encode), or "*"
    bool etagMatches(const std::string& if_none_match, const std::string& etag);

    std::string toLower(std::string s);
    std::string trim(const std::string& s);
}
