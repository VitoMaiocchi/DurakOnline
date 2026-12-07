#pragma once

/*
RapidJSON configuration. MUST be included before any rapidjson header.

By default RapidJSON uses assert() for things like accessing a missing member
or calling GetUint() on a string. With asserts enabled that aborts the whole
server, with asserts disabled it is undefined behaviour. Both are unacceptable
for data that arrives from the internet, so every RapidJSON assertion is turned
into an exception instead. deserialiseMessage() catches it and drops the message.
*/

#include <stdexcept>

#define RAPIDJSON_ASSERT_THROWS
#define RAPIDJSON_ASSERT(x) \
    do { if(!(x)) throw std::runtime_error("malformed json: " #x); } while(0)
