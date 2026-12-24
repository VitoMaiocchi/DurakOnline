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

    // the address that the per-address limits count (network_server.cpp): an IPv4 address as it is, an IPv6 address
    // by its /64 network ("2001:db8:1:2::/64"), because one machine or home gets a whole /64 and could otherwise
    // use millions of addresses. IPv4 written as IPv6 (::ffff:1.2.3.4) counts as the IPv4 address. Anything that is
    // not an address is returned unchanged.
    std::string addressKey(const std::string& ip);

    // the client's address as our own proxy reports it in the request header `name` (lower case) with `value`, or ""
    // if it reports none (then the socket's address counts). X-Forwarded-For is a list the client can start itself:
    // only its last entry, added by our proxy, counts. Any other header (CF-Connecting-IP of a Cloudflare Tunnel)
    // holds exactly one address, which the proxy sets and overwrites; a list there is not trusted.
    std::string proxiedAddress(const std::string& name, const std::string& value);

    // the value of one cookie in a request's Cookie header ("a=1; b=2"), or "" if it is not there
    std::string cookieValue(const std::string& cookie_header, const std::string& name);

    std::string toLower(std::string s);
    std::string trim(const std::string& s);
}
