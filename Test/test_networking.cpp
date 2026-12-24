#include <gtest/gtest.h>
#include <Networking/message.hpp>
#include <Networking/secure_random.hpp>
#include "ws_util.hpp"

#include <set>

// RFC 6455 section 1.3 example
TEST(WebSocketHandshake, AcceptKeyMatchesRfcExample) {
    EXPECT_EQ(WsUtil::acceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
}

TEST(WebSocketHandshake, Base64Padding) {
    auto enc = [](const std::string& s) { return WsUtil::base64Encode(reinterpret_cast<const uint8_t*>(s.data()), s.size()); };
    EXPECT_EQ(enc(""), "");
    EXPECT_EQ(enc("f"), "Zg==");
    EXPECT_EQ(enc("fo"), "Zm8=");
    EXPECT_EQ(enc("foo"), "Zm9v");
    EXPECT_EQ(enc("foobar"), "Zm9vYmFy");
}

TEST(StaticFiles, PercentDecode) {
    std::string out;
    EXPECT_TRUE(WsUtil::percentDecode("/assets/skins/k%C3%B6nigthomas.jpg", out));
    EXPECT_EQ(out, "/assets/skins/k\xC3\xB6nigthomas.jpg");
    EXPECT_FALSE(WsUtil::percentDecode("/bad%zz", out));
    EXPECT_FALSE(WsUtil::percentDecode("/truncated%4", out));
    EXPECT_FALSE(WsUtil::percentDecode("/nul%00byte", out));
}

TEST(MessageValidation, ValidPlayCardIsAccepted) {
    auto m = deserialiseMessage(R"({"message_type":8,"content":{"cards":[0,13],"slot":3}})");
    ASSERT_NE(m, nullptr);
    auto* play = dynamic_cast<PlayCardEvent*>(m.get());
    ASSERT_NE(play, nullptr);
    EXPECT_EQ(play->cards.size(), 2u);
    EXPECT_EQ(play->slot, CARDSLOT_4);
}

TEST(MessageValidation, MalformedClientMessagesAreRejected) {
    const char* bad[] = {
        "not json",
        "[1,2,3]",
        R"({"message_type":8})",
        R"({"message_type":8,"content":{}})",
        R"({"message_type":8,"content":{"cards":"x","slot":0}})",
        R"({"message_type":8,"content":{"cards":[52],"slot":0}})",
        R"({"message_type":8,"content":{"cards":[-1],"slot":0}})",
        R"({"message_type":8,"content":{"cards":[],"slot":0}})",
        R"({"message_type":8,"content":{"cards":[1,2,3,4,5,6,7],"slot":0}})",
        R"({"message_type":8,"content":{"cards":[1],"slot":12}})",
        R"({"message_type":8,"content":{"cards":[1],"slot":-1}})",
        R"({"message_type":9,"content":{"action":9}})",
        R"({"message_type":9,"content":{"action":"ok"}})",
        R"({"message_type":10,"content":{"username":3}})",
        R"({"message_type":10,"content":{"username":"a","room":5}})",
        R"({"message_type":12345,"content":{}})",
        R"({"message_type":-1,"content":{}})",
    };
    for(const char* text : bad) EXPECT_EQ(deserialiseMessage(text), nullptr) << text;
}

TEST(MessageValidation, OverlongUsernameRejected) {
    const std::string name(MAX_USERNAME_BYTES + 1, 'a');
    EXPECT_EQ(deserialiseMessage(R"({"message_type":10,"content":{"username":")" + name + "\"}}"), nullptr);
}

TEST(MessageValidation, OnlyGameInputMayComeFromClients) {
    EXPECT_TRUE(isClientToServerMessage(MESSAGETYPE_PLAYCARD_EVENT));
    EXPECT_TRUE(isClientToServerMessage(MESSAGETYPE_CLIENT_ACTION_EVENT));
    EXPECT_TRUE(isClientToServerMessage(MESSAGETYPE_CLIENT_CONNECT_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_REMOTE_DISCONNECT_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_CLIENT_CONNECTION_LOST_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_CLIENT_RECONNECT_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_CARD_UPDATE));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_TEST));
}

TEST(MessageValidation, RoundTripConnectEvent) {
    ClientConnectEvent event;
    event.username = "Vito";
    event.room = "ABC234";
    auto m = deserialiseMessage(event.toJson());
    ASSERT_NE(m, nullptr);
    auto* parsed = dynamic_cast<ClientConnectEvent*>(m.get());
    ASSERT_NE(parsed, nullptr);
    EXPECT_EQ(parsed->username, "Vito");
    EXPECT_EQ(parsed->room, "ABC234");
}

// the seats show who pressed Done and whether the defender picked up (app.js)
TEST(MessageValidation, RoundTripBattleStateWithDoneAndPickUp) {
    BattleStateUpdate update;
    update.defender = 2;
    update.attackers = {1, 3};
    update.done = {3};
    update.picked_up = true;
    auto m = deserialiseMessage(update.toJson());
    ASSERT_NE(m, nullptr);
    auto* parsed = dynamic_cast<BattleStateUpdate*>(m.get());
    ASSERT_NE(parsed, nullptr);
    EXPECT_EQ(parsed->defender, 2u);
    EXPECT_EQ(parsed->done, std::list<ClientID>({3}));
    EXPECT_TRUE(parsed->picked_up);
}

TEST(SecureRandom, TokensAreUniqueAndWellFormed) {
    std::set<std::string> seen;
    for(int i = 0; i < 1000; ++i) {
        const std::string token = SecureRandom::hex(32);
        ASSERT_EQ(token.size(), 64u);
        ASSERT_EQ(token.find_first_not_of("0123456789abcdef"), std::string::npos);
        seen.insert(token);
    }
    EXPECT_EQ(seen.size(), 1000u);
}

TEST(SecureRandom, AlphabetIsRespected) {
    const std::string alphabet = "ABC23";
    for(int i = 0; i < 100; ++i) {
        const std::string code = SecureRandom::fromAlphabet(6, alphabet);
        ASSERT_EQ(code.size(), 6u);
        ASSERT_EQ(code.find_first_not_of(alphabet), std::string::npos);
    }
}

TEST(Accounts, AuthMessageAcceptsJwtShapedTokens) {
    auto m = deserialiseMessage(R"({"message_type":16,"content":{"access_token":"eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln-_"}})");
    ASSERT_NE(m, nullptr);
    auto* auth = dynamic_cast<ClientAuthEvent*>(m.get());
    ASSERT_NE(auth, nullptr);
    EXPECT_EQ(auth->access_token, "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln-_");
    EXPECT_TRUE(isClientToServerMessage(MESSAGETYPE_CLIENT_AUTH_EVENT));

    // empty token = sign out
    auto signOut = deserialiseMessage(R"({"message_type":16,"content":{"access_token":""}})");
    ASSERT_NE(signOut, nullptr);
}

TEST(Accounts, AuthMessageRejectsHeaderInjectionAndJunk) {
    const char* bad[] = {
        R"({"message_type":16,"content":{}})",
        R"({"message_type":16,"content":{"access_token":5}})",
        R"({"message_type":16,"content":{"access_token":"abc\r\nX-Evil: 1"}})",
        R"({"message_type":16,"content":{"access_token":"abc def"}})",
        R"({"message_type":16,"content":{"access_token":"abc/def"}})",
    };
    for(const char* text : bad) EXPECT_EQ(deserialiseMessage(text), nullptr) << text;
    const std::string huge(MAX_ACCESS_TOKEN_BYTES + 1, 'a');
    EXPECT_EQ(deserialiseMessage(R"({"message_type":16,"content":{"access_token":")" + huge + "\"}}"), nullptr);
}

TEST(Accounts, ClientsCannotForgeAuthResults) {
    // the server-internal result of the token check must never be accepted from the network
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_AUTH_RESULT_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_AUTH_UPDATE));
    EXPECT_EQ(deserialiseMessage(R"({"message_type":18,"content":{"ok":true,"user_id":"x","username":"Vito"}})"), nullptr);
}

TEST(Messages, InviteNeedsAValidUserId) {
    auto ok = deserialiseMessage(R"({"message_type":20,"content":{"user_id":"1A2B3C4D-0000-4000-8000-00000000ABCD"}})");
    ASSERT_NE(ok, nullptr);
    auto* invite = dynamic_cast<ClientInviteEvent*>(ok.get());
    ASSERT_NE(invite, nullptr);
    EXPECT_EQ(invite->user_id, "1a2b3c4d-0000-4000-8000-00000000abcd"); // lowercase, like Supabase
    const char* bad[] = {
        R"({"message_type":20,"content":{}})",
        R"({"message_type":20,"content":{"user_id":42}})",
        R"({"message_type":20,"content":{"user_id":"not-a-uuid"}})",
        R"({"message_type":20,"content":{"user_id":"1a2b3c4d-0000-4000-8000-00000000abcg"}})",
        R"({"message_type":20,"content":{"user_id":"1a2b3c4d00000-4000-8000-00000000abcd"}})",
        R"({"message_type":20,"content":{"user_id":"1a2b3c4d-0000-4000-8000-00000000abcd\""}})",
    };
    for(const char* text : bad) EXPECT_EQ(deserialiseMessage(text), nullptr) << text;
}

TEST(Messages, ClientsCannotSendInvitesToOthers) {
    // only the server sends invites to players; a client can only ask the server to invite someone
    EXPECT_TRUE(isClientToServerMessage(MESSAGETYPE_CLIENT_INVITE_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_INVITE_NOTIFY));
}

TEST(Messages, ClientsCannotSendTimerEvents) {
    // a forged timer event could end other players' ranked games early
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_TIMER_EVENT));
    EXPECT_EQ(deserialiseMessage(R"({"message_type":19,"content":{}})"), nullptr);
}

TEST(Accounts, RankedFlagIsOptionalAndStrict) {
    auto casual = deserialiseMessage(R"({"message_type":10,"content":{"username":"Vito","room":""}})");
    ASSERT_NE(casual, nullptr);
    EXPECT_FALSE(dynamic_cast<ClientConnectEvent*>(casual.get())->ranked);
    auto ranked = deserialiseMessage(R"({"message_type":10,"content":{"username":"Vito","room":"","ranked":true}})");
    ASSERT_NE(ranked, nullptr);
    EXPECT_TRUE(dynamic_cast<ClientConnectEvent*>(ranked.get())->ranked);
    EXPECT_EQ(deserialiseMessage(R"({"message_type":10,"content":{"username":"Vito","ranked":"yes"}})"), nullptr);
}

TEST(Messages, PresenceNeedsValidFriendIds) {
    auto ok = deserialiseMessage(R"({"message_type":30,"content":{"friends":["1A2B3C4D-0000-4000-8000-00000000ABCD","11111111-1111-4111-8111-111111111111"]}})");
    ASSERT_NE(ok, nullptr);
    auto* presence = dynamic_cast<ClientPresenceEvent*>(ok.get());
    ASSERT_NE(presence, nullptr);
    ASSERT_EQ(presence->friends.size(), 2u);
    EXPECT_EQ(presence->friends[0], "1a2b3c4d-0000-4000-8000-00000000abcd");
    EXPECT_NE(deserialiseMessage(R"({"message_type":30,"content":{"friends":[]}})"), nullptr); // no friends yet
    const char* bad[] = {
        R"({"message_type":30,"content":{}})",
        R"({"message_type":30,"content":{"friends":"11111111-1111-4111-8111-111111111111"}})",
        R"({"message_type":30,"content":{"friends":[42]}})",
        R"({"message_type":30,"content":{"friends":["not-a-uuid"]}})",
    };
    for(const char* text : bad) EXPECT_EQ(deserialiseMessage(text), nullptr) << text;
    // too many friends in one message
    std::string many = R"({"message_type":30,"content":{"friends":[)";
    for(std::size_t i = 0; i <= MAX_PRESENCE_FRIENDS; ++i) many += std::string(i ? "," : "") + "\"11111111-1111-4111-8111-111111111111\"";
    many += "]}}";
    EXPECT_EQ(deserialiseMessage(many), nullptr);
}

// reactions (TB, 67, ...) travel as chat messages with a short id (web/js/app.js REACTIONS)
TEST(MessageValidation, ChatReactionIsOptionalAndShort) {
    auto plain = deserialiseMessage(R"({"message_type":24,"content":{"text":"hi","quiet":false}})");
    ASSERT_NE(plain, nullptr);
    EXPECT_TRUE(dynamic_cast<ClientChatEvent*>(plain.get())->reaction.empty()) << "older clients send no reaction";
    auto reaction = deserialiseMessage(R"({"message_type":24,"content":{"text":"tb","quiet":false,"reaction":"tb"}})");
    ASSERT_NE(reaction, nullptr);
    EXPECT_EQ(dynamic_cast<ClientChatEvent*>(reaction.get())->reaction, "tb");
    const std::string tooLong = std::string(R"({"message_type":24,"content":{"text":"x","reaction":")")
                                + std::string(MAX_REACTION_BYTES + 1, 'a') + R"("}})";
    EXPECT_EQ(deserialiseMessage(tooLong), nullptr);
    // the server passes it on: the field survives the way back to the clients
    ChatNotify notify;
    notify.player = 3;
    notify.text = "67";
    notify.reaction = "67";
    auto back = deserialiseMessage(notify.toJson());
    ASSERT_NE(back, nullptr);
    EXPECT_EQ(dynamic_cast<ChatNotify*>(back.get())->reaction, "67");
}

TEST(Messages, ClientsCannotSendPresenceUpdates) {
    // only the server says who is online
    EXPECT_TRUE(isClientToServerMessage(MESSAGETYPE_CLIENT_PRESENCE_EVENT));
    EXPECT_FALSE(isClientToServerMessage(MESSAGETYPE_PRESENCE_UPDATE)); // the network layer drops it
}

// Static files carry an ETag, so a browser can ask "has it changed?" and gets a 304 instead of the whole file
// (network_server.cpp, serveStatic). Before, JS and CSS were sent with no-cache but without any ETag: every visit
// downloaded every file again.
TEST(HttpCaching, EtagIsAStableFingerprintOfTheContent) {
    const std::string tag = WsUtil::etagOf("console.log('hi');");
    EXPECT_EQ(tag, WsUtil::etagOf("console.log('hi');")) << "the same content must always give the same ETag";
    EXPECT_NE(tag, WsUtil::etagOf("console.log('ho');")) << "changed content must give a new ETag";
    ASSERT_EQ(tag.size(), 18u) << "ETag should be 16 hex digits in quotes: " << tag;
    EXPECT_EQ(tag.front(), '"');
    EXPECT_EQ(tag.back(), '"');
}

TEST(HttpCaching, IfNoneMatchAcceptsWhatBrowsersAndProxiesSend) {
    const std::string tag = WsUtil::etagOf("body{}");
    const std::string bare = tag.substr(1, tag.size() - 2);
    EXPECT_TRUE(WsUtil::etagMatches(tag, tag)) << "the tag as sent";
    EXPECT_TRUE(WsUtil::etagMatches("W/" + tag, tag)) << "a weak tag (a proxy that compresses may weaken it)";
    EXPECT_TRUE(WsUtil::etagMatches("\"" + bare + "-gzip\"", tag)) << "Caddy's encode adds -gzip / -zstd";
    EXPECT_TRUE(WsUtil::etagMatches("\"0000000000000000\", " + tag, tag)) << "a list of tags";
    EXPECT_TRUE(WsUtil::etagMatches("*", tag));

    EXPECT_FALSE(WsUtil::etagMatches("", tag)) << "no header: send the file";
    EXPECT_FALSE(WsUtil::etagMatches(WsUtil::etagOf("body{color:red}"), tag)) << "an old version: send the new one";
    EXPECT_FALSE(WsUtil::etagMatches(bare, tag)) << "a tag without quotes is malformed";
    EXPECT_FALSE(WsUtil::etagMatches("\"" + bare.substr(0, 10) + "\"", tag)) << "only part of the tag";
    EXPECT_FALSE(WsUtil::etagMatches("\"" + bare + "-1\"", tag)) << "a suffix that is not an encoding name";
}

// The per-address limits count an IPv6 /64 as one address: one machine or home gets a whole /64, and before, every
// one of its millions of addresses had its own limits.
TEST(AddressLimits, Ipv6CountsByItsSlash64Network) {
    EXPECT_EQ(WsUtil::addressKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
    EXPECT_EQ(WsUtil::addressKey("2001:db8:1:2::1"), WsUtil::addressKey("2001:db8:1:2:ffff:ffff:ffff:ffff"))
        << "two machines in one /64 must share their limits";
    EXPECT_NE(WsUtil::addressKey("2001:db8:1:2::1"), WsUtil::addressKey("2001:db8:1:3::1"))
        << "different /64 networks are different addresses";
    EXPECT_EQ(WsUtil::addressKey("::ffff:198.51.100.7"), "198.51.100.7") << "IPv4 written as IPv6 is the IPv4 address";
    EXPECT_EQ(WsUtil::addressKey("198.51.100.7"), "198.51.100.7");
    EXPECT_EQ(WsUtil::addressKey("not an address"), "not an address");
}

// Behind a proxy the limits count the address the proxy reports. Behind Caddy that is the last entry of
// X-Forwarded-For (a client can start the list with anything); behind a Cloudflare Tunnel it is CF-Connecting-IP,
// which Cloudflare sets to exactly the visitor's address.
TEST(AddressLimits, ProxyReportsTheClientAddress) {
    EXPECT_EQ(WsUtil::proxiedAddress("x-forwarded-for", "203.0.113.9"), "203.0.113.9");
    EXPECT_EQ(WsUtil::proxiedAddress("x-forwarded-for", "1.2.3.4, 203.0.113.9"), "203.0.113.9")
        << "a client's own first entry must not count, only the one our proxy added";
    EXPECT_EQ(WsUtil::proxiedAddress("cf-connecting-ip", " 2001:db8::7 "), "2001:db8::7");
    EXPECT_EQ(WsUtil::proxiedAddress("cf-connecting-ip", "1.2.3.4, 203.0.113.9"), "")
        << "CF-Connecting-IP is one address: a list means it did not come from Cloudflare";
    EXPECT_EQ(WsUtil::proxiedAddress("cf-connecting-ip", ""), "") << "no header: the socket's address counts";
    EXPECT_EQ(WsUtil::proxiedAddress("x-forwarded-for", std::string(80, '1')), "") << "too long to be an address";
}

// The private designs (web/themes/) are opened by a key in a cookie: another cookie whose name only ends the same
// must not count.
TEST(PrivateThemes, CookieIsFoundByItsExactName) {
    EXPECT_EQ(WsUtil::cookieValue("durak-themes=abc", "durak-themes"), "abc");
    EXPECT_EQ(WsUtil::cookieValue("a=1; durak-themes=abc; b=2", "durak-themes"), "abc");
    EXPECT_EQ(WsUtil::cookieValue("x-durak-themes=abc; durak-themes2=d", "durak-themes"), "");
    EXPECT_EQ(WsUtil::cookieValue("durak-themes", "durak-themes"), "");
    EXPECT_EQ(WsUtil::cookieValue("", "durak-themes"), "");
}
