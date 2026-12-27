#include <Networking/message.hpp>
#include <Networking/util.hpp>

#include <algorithm> // for std::all_of for debugging purposes
#include <stdexcept>
#include <cctype>

bool isClientToServerMessage(MessageType type) {
    switch(type) {
        case MESSAGETYPE_PLAYCARD_EVENT:
        case MESSAGETYPE_CLIENT_ACTION_EVENT:
        case MESSAGETYPE_CLIENT_CONNECT_EVENT:
        case MESSAGETYPE_CLIENT_AUTH_EVENT:
        case MESSAGETYPE_CLIENT_INVITE_EVENT:
        case MESSAGETYPE_CLIENT_ROOM_LIST_REQUEST:
        case MESSAGETYPE_CLIENT_CHAT_EVENT:
        case MESSAGETYPE_CLIENT_BOT_UPLOAD_EVENT:
        case MESSAGETYPE_CLIENT_BOT_DELETE_EVENT:
        case MESSAGETYPE_CLIENT_BOT_LIST_REQUEST:
        case MESSAGETYPE_CLIENT_PRESENCE_EVENT:
        case MESSAGETYPE_CLIENT_ROOM_EDIT_EVENT:
        case MESSAGETYPE_CLIENT_BUG_REPORT_EVENT:
        case MESSAGETYPE_CLIENT_BUG_REPORT_LIST_REQUEST:
        case MESSAGETYPE_CLIENT_BUG_REPORT_DELETE_EVENT:
        case MESSAGETYPE_CLIENT_VISIT_EVENT:
            return true;
        default:
            return false;
    }
}

std::unique_ptr<Message> deserialiseMessage(std::string string) {
    rapidjson::Document document;
    if(document.Parse(string.c_str(), string.size()).HasParseError()){
        std::cerr << "Error: JSON parsing failed." << std::endl;
        return nullptr;
    }

    if (!document.IsObject() || !document.HasMember("message_type") || !document["message_type"].IsInt()) {
        std::cerr << "Error: 'message_type' is missing or not an integer." << std::endl;
        return nullptr;
    }
    const int type_int = document["message_type"].GetInt();
    if(type_int < 0 || type_int >= MESSAGETYPE_count) {
        std::cerr << "Error: unknown message type " << type_int << std::endl;
        return nullptr;
    }
    MessageType type = static_cast<MessageType>(type_int);

    if (!document.HasMember("content") || !document["content"].IsObject()) {
        std::cerr << "Error: 'content' is missing or not an object." << std::endl;
        return nullptr;
    }

    rapidjson::Value &content = document["content"];

    std::unique_ptr<Message> message;
    switch (type) {
        case MESSAGETYPE_TEST:
            message = std::make_unique<TestMessage>();
        break;
        case MESSAGETYPE_REMOTE_DISCONNECT_EVENT:
            message = std::make_unique<RemoteDisconnectEvent>();
        break;
        case MESSAGETYPE_SEND_POPUP:
            message = std::make_unique<PopupNotify>();
        break;
        case MESSAGETYPE_CARD_UPDATE:
            message = std::make_unique<CardUpdate>();
        break;
        case MESSAGETYPE_PLAYER_UPDATE:
            message = std::make_unique<PlayerUpdate>();
        break;
        case MESSAGETYPE_BATTLE_STATE_UPDATE:
            message = std::make_unique<BattleStateUpdate>();
        break;
        case MESSAGETYPE_AVAILABLE_ACTION_UPDATE:
            message = std::make_unique<AvailableActionUpdate>();
        break;
        case MESSAGETYPE_GAME_STATE_UPDATE:
            message = std::make_unique<GameStateUpdate>();
        break;
        case MESSAGETYPE_PLAYCARD_EVENT:
            message = std::make_unique<PlayCardEvent>();
        break;
        case MESSAGETYPE_CLIENT_ACTION_EVENT:
            message = std::make_unique<ClientActionEvent>();
        break;
        case MESSAGETYPE_CLIENT_CONNECT_EVENT:
            message = std::make_unique<ClientConnectEvent>();
        break;
        case MESSAGETYPE_READY_UPDATE:
            message = std::make_unique<ReadyUpdate>();
        break;
        case MESSAGETYPE_ROOM_UPDATE:
            message = std::make_unique<RoomUpdate>();
        break;
        case MESSAGETYPE_CONNECTION_UPDATE:
            message = std::make_unique<ConnectionUpdate>();
        break;
        case MESSAGETYPE_CLIENT_CONNECTION_LOST_EVENT:
            message = std::make_unique<ClientConnectionLostEvent>();
        break;
        case MESSAGETYPE_CLIENT_RECONNECT_EVENT:
            message = std::make_unique<ClientReconnectEvent>();
        break;
        case MESSAGETYPE_CLIENT_AUTH_EVENT:
            message = std::make_unique<ClientAuthEvent>();
        break;
        case MESSAGETYPE_AUTH_UPDATE:
            message = std::make_unique<AuthUpdate>();
        break;
        case MESSAGETYPE_AUTH_RESULT_EVENT:
            message = std::make_unique<AuthResultEvent>();
        break;
        case MESSAGETYPE_TIMER_EVENT:
            message = std::make_unique<TimerEvent>();
        break;
        case MESSAGETYPE_CLIENT_INVITE_EVENT:
            message = std::make_unique<ClientInviteEvent>();
        break;
        case MESSAGETYPE_INVITE_NOTIFY:
            message = std::make_unique<InviteNotify>();
        break;
        case MESSAGETYPE_CLIENT_ROOM_LIST_REQUEST:
            message = std::make_unique<ClientRoomListRequest>();
        break;
        case MESSAGETYPE_ROOM_LIST_UPDATE:
            message = std::make_unique<RoomListUpdate>();
        break;
        case MESSAGETYPE_CLIENT_CHAT_EVENT:
            message = std::make_unique<ClientChatEvent>();
        break;
        case MESSAGETYPE_CHAT_NOTIFY:
            message = std::make_unique<ChatNotify>();
        break;
        case MESSAGETYPE_CLIENT_BOT_UPLOAD_EVENT:
            message = std::make_unique<ClientBotUploadEvent>();
        break;
        case MESSAGETYPE_CLIENT_BOT_DELETE_EVENT:
            message = std::make_unique<ClientBotDeleteEvent>();
        break;
        case MESSAGETYPE_CLIENT_BOT_LIST_REQUEST:
            message = std::make_unique<ClientBotListRequest>();
        break;
        case MESSAGETYPE_BOT_LIST_UPDATE:
            message = std::make_unique<BotListUpdate>();
        break;
        case MESSAGETYPE_CLIENT_PRESENCE_EVENT:
            message = std::make_unique<ClientPresenceEvent>();
        break;
        case MESSAGETYPE_PRESENCE_UPDATE:
            message = std::make_unique<PresenceUpdate>();
        break;
        case MESSAGETYPE_CLIENT_ROOM_EDIT_EVENT:
            message = std::make_unique<ClientRoomEditEvent>();
        break;
        case MESSAGETYPE_LIVE_ANALYSIS_UPDATE:
            message = std::make_unique<LiveAnalysisUpdate>();
        break;
        case MESSAGETYPE_CLIENT_BUG_REPORT_EVENT:
            message = std::make_unique<ClientBugReportEvent>();
        break;
        case MESSAGETYPE_CLIENT_BUG_REPORT_LIST_REQUEST:
            message = std::make_unique<ClientBugReportListRequest>();
        break;
        case MESSAGETYPE_BUG_REPORT_LIST_UPDATE:
            message = std::make_unique<BugReportListUpdate>();
        break;
        case MESSAGETYPE_CLIENT_BUG_REPORT_DELETE_EVENT:
            message = std::make_unique<ClientBugReportDeleteEvent>();
        break;
        case MESSAGETYPE_CLIENT_VISIT_EVENT:
            message = std::make_unique<ClientVisitEvent>();
        break;
        case MESSAGETYPE_count:
        break;
    }
    if(!message) {
        std::cerr << "Error: message creation failed" << std::endl;
        return nullptr;
    }

    // fromJson throws on any structural problem (see rapidjson_config.hpp) or invalid value
    try {
        message->fromJson(content);
    } catch(const std::exception& e) {
        std::cerr << "Error: rejected malformed message: " << e.what() << std::endl;
        return nullptr;
    }
    return message;
}

std::string Message::toJson() const {
    rapidjson::Document document;
    document.SetObject();
    auto& allocator = document.GetAllocator();

    rapidjson::Value content(rapidjson::kObjectType);
    getContent(content, allocator);
    document.AddMember("message_type", static_cast<uint>(messageType), allocator);
    document.AddMember("content", content, allocator);

    rapidjson::StringBuffer buffer;
    rapidjson::Writer<rapidjson::StringBuffer> writer(buffer);
    document.Accept(writer);
    // std::cout << "yay, omg i did it"<< std::endl;
    return buffer.GetString();
}

//TEST MESSAGE
TestMessage::TestMessage() {messageType = MESSAGETYPE_TEST;}

void TestMessage::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("x", x, allocator);
    content.AddMember("y", y, allocator);
    content.AddMember("string", rapidjson::Value(string.c_str(), allocator) , allocator);
};

void TestMessage::fromJson(const rapidjson::Value& obj) {
    x = obj["x"].GetInt();
    y = obj["y"].GetInt();
    string = obj["string"].GetString();
};


ReadyUpdate::ReadyUpdate() {messageType = MESSAGETYPE_READY_UPDATE;}

void ReadyUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value playersJson(rapidjson::kArrayType);
    for(const auto p : players){
        playersJson.PushBack(p, allocator);
    }
    content.AddMember("players", playersJson, allocator);
}

void ReadyUpdate::fromJson(const rapidjson::Value& obj) {
    players.clear();
    const rapidjson::Value& playersJson = obj["players"];
    for(rapidjson::SizeType i = 0; i < playersJson.Size(); ++i) players.insert(playersJson[i].GetUint());
}


//CLIENT DISCONNECT (dummy message; only sent my networking therefore the content is empty)
RemoteDisconnectEvent::RemoteDisconnectEvent() {messageType = MESSAGETYPE_REMOTE_DISCONNECT_EVENT;}
void RemoteDisconnectEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {}
void RemoteDisconnectEvent::fromJson(const rapidjson::Value& obj) {}


//ILLEGAL MOVE NOTIFY
PopupNotify::PopupNotify(){messageType = MESSAGETYPE_SEND_POPUP;}

void PopupNotify::getContent(rapidjson::Value &content, Allocator &allocator) const{
    content.AddMember("error", rapidjson::Value(message.c_str(), allocator), allocator);
}

void PopupNotify::fromJson(const rapidjson::Value& obj){
    message = obj["error"].GetString();
}

// CARD UPDATE
CardUpdate::CardUpdate(){messageType = MESSAGETYPE_CARD_UPDATE;}

void CardUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const{
    
    //add opponent_cards which is a std::map
    // we iterate through the pairs and add each key-value pair
    //as a member of JSON
    rapidjson::Value opponentCardsJson(rapidjson::kObjectType);
    for(const auto &pair : opponent_cards){
        rapidjson::Value key(std::to_string(pair.first).c_str(), allocator);
        rapidjson::Value value(pair.second);
        opponentCardsJson.AddMember(key, value, allocator);
    }
    content.AddMember("opponent_cards", opponentCardsJson, allocator);

    content.AddMember("draw_pile_cards", draw_pile_cards, allocator);
    content.AddMember("trump_card", trump_card.toInt(), allocator);
    content.AddMember("trump_suit", trump_suit, allocator);

    rapidjson::Value middleCardJson(rapidjson::kObjectType);
    for(const auto &pair : middle_cards){
        middleCardJson.AddMember(
            rapidjson::Value(std::to_string(pair.first).c_str(), allocator), //slot
            rapidjson::Value(pair.second.toInt()).Move(), //card
            allocator
        );
    }
    content.AddMember("middle_cards", middleCardJson, allocator);

    //adds the vector hand to json 
    rapidjson::Value handJson(rapidjson::kArrayType);
    for(const auto card : hand){
        handJson.PushBack(card.toInt(), allocator);
    }
    content.AddMember("hand", handJson, allocator);

    // only filled for watchers and players who are out (card_manager.cpp)
    if(!hands.empty()){
        rapidjson::Value handsJson(rapidjson::kObjectType);
        for(const auto& [id, cards] : hands){
            rapidjson::Value list(rapidjson::kArrayType);
            for(const auto card : cards) list.PushBack(card.toInt(), allocator);
            handsJson.AddMember(rapidjson::Value(std::to_string(id).c_str(), allocator), list, allocator);
        }
        content.AddMember("hands", handsJson, allocator);
    }
}
void CardUpdate::fromJson(const rapidjson::Value& obj){
    //turning opponent cards back to map
    const rapidjson::Value& opponentCardsJson = obj["opponent_cards"];
    for(auto itr = opponentCardsJson.MemberBegin(); itr != opponentCardsJson.MemberEnd(); ++itr){
        unsigned int cliend_id = std::stoi(itr->name.GetString());
        unsigned int card_count = itr->value.GetUint();
        opponent_cards[cliend_id] = card_count;
    }

    draw_pile_cards= obj["draw_pile_cards"].GetUint();
    trump_card = obj["trump_card"].GetUint();
    trump_suit = static_cast<Suit>(obj["trump_suit"].GetUint());

    //middlecards back to map
    const  rapidjson::Value& middleCardJson = obj["middle_cards"];
    for(auto itr = middleCardJson.MemberBegin(); itr != middleCardJson.MemberEnd(); ++itr){
        unsigned int slot = std::stoi(itr->name.GetString());
        unsigned int card = itr->value.GetUint();
        middle_cards[static_cast<CardSlot>(slot)] = card;
    }

    const rapidjson::Value& handJson = obj["hand"];
    hand.clear(); // so that we only store the latest data
    for(rapidjson::SizeType i = 0; i < handJson.Size(); ++i){
        hand.push_back(handJson[i].GetUint());
    }
}


//PLAYER UPDATE
PlayerUpdate::PlayerUpdate() {messageType = MESSAGETYPE_PLAYER_UPDATE;}

void PlayerUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {

    rapidjson::Value playerNamesJson(rapidjson::kObjectType);
    for(const auto& [key, value] : player_names){
        playerNamesJson.AddMember(
            rapidjson::Value(std::to_string(key).c_str(), allocator), //the player id to a string
            rapidjson::Value(value.c_str(), allocator), //the player name also as string
            allocator
        );
    }
    content.AddMember("player_names", playerNamesJson, allocator);

    content.AddMember("player_count", player_count, allocator);
    content.AddMember("durak", durak, allocator);
    content.AddMember("durak_name", rapidjson::Value(durak_name.c_str(), allocator), allocator);

    rapidjson::Value accountsJson(rapidjson::kArrayType);
    for(const auto id : accounts) accountsJson.PushBack(id, allocator);
    content.AddMember("accounts", accountsJson, allocator);

    rapidjson::Value botsJson(rapidjson::kArrayType);
    for(const auto id : bots) botsJson.PushBack(id, allocator);
    content.AddMember("bots", botsJson, allocator);

    rapidjson::Value watchersJson(rapidjson::kArrayType);
    for(const auto id : watchers) watchersJson.PushBack(id, allocator);
    content.AddMember("watchers", watchersJson, allocator);

    rapidjson::Value shownJson(rapidjson::kArrayType);
    for(const auto id : shown_hands) shownJson.PushBack(id, allocator);
    content.AddMember("shown_hands", shownJson, allocator);
    content.AddMember("live_analysis", live_analysis, allocator);
    rapidjson::Value streaksJson(rapidjson::kObjectType);
    for(const auto& [id, streak] : streaks) {
        const std::string key = std::to_string(id);
        streaksJson.AddMember(rapidjson::Value(key.c_str(), allocator), rapidjson::Value(streak), allocator);
    }
    content.AddMember("streaks", streaksJson, allocator);
};

void PlayerUpdate::fromJson(const rapidjson::Value& obj) {
    if(obj.HasMember("player_names") && obj["player_names"].IsObject()){
        const rapidjson::Value& playerNamesJson = obj["player_names"];
        for(auto itr = playerNamesJson.MemberBegin(); itr != playerNamesJson.MemberEnd(); ++itr){
            const std::string keyString = itr->name.GetString();
            if(!keyString.empty() && std::all_of(keyString.begin(), keyString.end(), ::isdigit)){
                unsigned int key = std::stoi(keyString);
                player_names[key] = itr->value.GetString();
            }else{
                std::cerr << "invalid key in player_names: "<< keyString << std::endl;
            }
        }
    } else{
        std::cerr << "Error: 'player names' is missing or not an object" << std::endl;
    }
    if(obj.HasMember("player_count") && obj["player_count"].IsUint()){
        player_count = obj["player_count"].GetUint();   
    } else {
        std::cerr << "Error: 'player count' is missing or not unsigned int" <<std::endl;
    }

    if(obj.HasMember("durak") && obj["durak"].IsUint()){
        durak = obj["durak"].GetUint();   
    } else {
        std::cerr << "Error: 'durak' is missing or not unsigned int" <<std::endl;
    }

    // optional: older servers do not send it
    if(obj.HasMember("durak_name") && obj["durak_name"].IsString()) {
        durak_name = obj["durak_name"].GetString();
    }

};

//BATTLE STATE UPDATE
BattleStateUpdate::BattleStateUpdate() {messageType = MESSAGETYPE_BATTLE_STATE_UPDATE;}

void BattleStateUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    
    //defender
    content.AddMember("defender", defender, allocator);

    //attacker
    rapidjson::Value attackersJson(rapidjson::kArrayType);
    for(const auto p : attackers){
        attackersJson.PushBack(p, allocator);
    }
    content.AddMember("attackers", attackersJson, allocator);

    //idle
    rapidjson::Value idleJson(rapidjson::kArrayType);
    for(const auto p : idle){
        idleJson.PushBack(p, allocator);
    }
    content.AddMember("idle", idleJson, allocator);

    rapidjson::Value doneJson(rapidjson::kArrayType);
    for(const auto p : done){
        doneJson.PushBack(p, allocator);
    }
    content.AddMember("done", doneJson, allocator);
    content.AddMember("picked_up", picked_up, allocator);
};

void BattleStateUpdate::fromJson(const rapidjson::Value& obj) {
    //defender
    defender = obj["defender"].GetUint();
    //attackers
    const rapidjson::Value& attackersJson = obj["attackers"];
    attackers.clear();
    for(rapidjson::SizeType i = 0; i < attackersJson.Size(); ++i){
        attackers.push_back(attackersJson[i].GetUint());
    }
    //idle
    const rapidjson::Value& idleJson = obj["idle"];
    idle.clear();
    for(rapidjson::SizeType i = 0; i < idleJson.Size(); ++i){
        idle.push_back(idleJson[i].GetUint());
    }
    done.clear();
    if(obj.HasMember("done") && obj["done"].IsArray()){
        for(const auto& p : obj["done"].GetArray()) done.push_back(p.GetUint());
    }
    picked_up = obj.HasMember("picked_up") && obj["picked_up"].IsBool() && obj["picked_up"].GetBool();
};

// AVAILABLE MES
AvailableActionUpdate::AvailableActionUpdate() {messageType = MESSAGETYPE_AVAILABLE_ACTION_UPDATE;}

void AvailableActionUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("pass_on", pass_on, allocator);
    content.AddMember("ok", ok, allocator);
    content.AddMember("pick_up", pick_up, allocator);
};

void AvailableActionUpdate::fromJson(const rapidjson::Value& obj) {
    if(obj.HasMember("pass_on") && obj["pass_on"].IsBool()){
        pass_on = obj["pass_on"].GetBool();
    }else{
        std::cerr << "Error: 'pass_on' is missing or not boolean." <<std::endl;
    }

    if(obj.HasMember("ok") && obj["ok"].IsBool()){
        ok = obj["ok"].GetBool();
    }else{
        std::cerr << "Error: 'ok' is missing or not boolean." <<std::endl;
    }
    if(obj.HasMember("pick_up") && obj["pick_up"].IsBool()){
        pick_up = obj["pick_up"].GetBool();
    }else{
        std::cerr << "Error: 'pick_up' is missing or not boolean." <<std::endl;
    }
};

GameStateUpdate::GameStateUpdate() {messageType = MESSAGETYPE_GAME_STATE_UPDATE;}
void GameStateUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("state", ToInt(state), allocator);
    if(!replay.empty()) content.AddMember("replay", rapidjson::Value(replay.c_str(), allocator), allocator);
}
void GameStateUpdate::fromJson(const rapidjson::Value& obj) {
    if(obj.HasMember("state") && obj["state"].IsInt()){
        state = FromInt<GameState>(obj["state"].GetInt());
        if(obj.HasMember("replay") && obj["replay"].IsString()) replay = obj["replay"].GetString();

    } else std::cerr << "Error: 'state' is missing or not in the string." << std::endl;
}



PlayCardEvent::PlayCardEvent() {messageType = MESSAGETYPE_PLAYCARD_EVENT;}
void PlayCardEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value cardsJson(rapidjson::kArrayType);
    for(const auto card : cards){
        cardsJson.PushBack(card.toInt(), allocator);
    }
    content.AddMember("cards", cardsJson, allocator);
    content.AddMember("slot", ToInt(slot), allocator);
}
void PlayCardEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("cards") || !obj["cards"].IsArray()) throw std::runtime_error("'cards' missing or not an array");
    const rapidjson::Value& cardsJson = obj["cards"];
    if(cardsJson.Size() == 0 || cardsJson.Size() > MAX_CARDS_PER_PLAY) throw std::runtime_error("invalid number of cards");
    cards.clear();
    for(rapidjson::SizeType i = 0; i < cardsJson.Size(); ++i){
        if(!cardsJson[i].IsUint() || cardsJson[i].GetUint() >= SUIT_count * RANK_count) throw std::runtime_error("invalid card");
        cards.insert(Card(cardsJson[i].GetUint()));
    }
    if(!obj.HasMember("slot") || !obj["slot"].IsInt()) throw std::runtime_error("'slot' missing or not an int");
    const int slot_int = obj["slot"].GetInt();
    if(slot_int < CARDSLOT_1 || slot_int >= CARDSLOT_NONE) throw std::runtime_error("invalid slot");
    slot = FromInt<CardSlot>(slot_int);
}


ClientActionEvent::ClientActionEvent() {messageType = MESSAGETYPE_CLIENT_ACTION_EVENT;}
void ClientActionEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("action", ToInt(action), allocator);
}

void ClientActionEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("action") || !obj["action"].IsInt()) throw std::runtime_error("'action' missing or not an int");
    const int action_int = obj["action"].GetInt();
    if(action_int < CLIENTACTION_OK || action_int > CLIENTACTION_KEEP_HAND) throw std::runtime_error("invalid action");
    action = FromInt<ClientAction>(action_int);
}

ClientConnectEvent::ClientConnectEvent() {messageType = MESSAGETYPE_CLIENT_CONNECT_EVENT;}
void ClientConnectEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("username", rapidjson::Value(username.c_str(), allocator), allocator);
    content.AddMember("room", rapidjson::Value(room.c_str(), allocator), allocator);
    content.AddMember("ranked", ranked, allocator);
    content.AddMember("open", open, allocator);
    content.AddMember("tutorial", tutorial, allocator);
}
void ClientConnectEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("username") || !obj["username"].IsString()) throw std::runtime_error("'username' missing or not a string");
    if(obj["username"].GetStringLength() > MAX_USERNAME_BYTES) throw std::runtime_error("username too long");
    username.assign(obj["username"].GetString(), obj["username"].GetStringLength());
    room.clear();
    if(obj.HasMember("room")) { // optional for backwards compatibility
        if(!obj["room"].IsString() || obj["room"].GetStringLength() > MAX_ROOM_CODE_BYTES) throw std::runtime_error("invalid room");
        room.assign(obj["room"].GetString(), obj["room"].GetStringLength());
    }
    ranked = false;
    if(obj.HasMember("ranked")) { // optional
        if(!obj["ranked"].IsBool()) throw std::runtime_error("invalid ranked flag");
        ranked = obj["ranked"].GetBool();
    }
    open = false;
    if(obj.HasMember("open")) { // optional
        if(!obj["open"].IsBool()) throw std::runtime_error("invalid open flag");
        open = obj["open"].GetBool();
    }
    tutorial = false;
    if(obj.HasMember("tutorial")) { // optional
        if(!obj["tutorial"].IsBool()) throw std::runtime_error("invalid tutorial flag");
        tutorial = obj["tutorial"].GetBool();
    }
}

RoomUpdate::RoomUpdate() {messageType = MESSAGETYPE_ROOM_UPDATE;}
void RoomUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("code", rapidjson::Value(code.c_str(), allocator), allocator);
    content.AddMember("ranked", ranked, allocator);
    content.AddMember("open", open, allocator);
    content.AddMember("tutorial", tutorial, allocator);
    content.AddMember("deck", deck, allocator);
    content.AddMember("stop_seconds", stop_seconds, allocator);
    rapidjson::Value voters(rapidjson::kArrayType);
    for(const auto id : stop_voters) voters.PushBack(id, allocator);
    content.AddMember("stop_voters", voters, allocator);
    rapidjson::Value votes(rapidjson::kArrayType);
    for(const auto id : stop_votes) votes.PushBack(id, allocator);
    content.AddMember("stop_votes", votes, allocator);
    content.AddMember("reshuffle_seconds", reshuffle_seconds, allocator);
    content.AddMember("reshuffle_offer", reshuffle_offer, allocator);
    content.AddMember("speedrun", speedrun, allocator);
    content.AddMember("move_seconds", move_seconds, allocator);
    rapidjson::Value idle(rapidjson::kObjectType);
    for(const auto& [id, seconds] : idle_seconds) {
        idle.AddMember(rapidjson::Value(std::to_string(id).c_str(), allocator), rapidjson::Value(seconds), allocator);
    }
    content.AddMember("idle_seconds", idle, allocator);
}
void RoomUpdate::fromJson(const rapidjson::Value& obj) {
    code = obj["code"].GetString();
    ranked = obj.HasMember("ranked") && obj["ranked"].GetBool();
    open = obj.HasMember("open") && obj["open"].GetBool();
    tutorial = obj.HasMember("tutorial") && obj["tutorial"].GetBool();
    deck = obj.HasMember("deck") ? obj["deck"].GetUint() : 52;
    stop_seconds = obj.HasMember("stop_seconds") ? obj["stop_seconds"].GetUint() : 0;
    stop_voters.clear();
    stop_votes.clear();
    if(obj.HasMember("stop_voters")) for(const auto& id : obj["stop_voters"].GetArray()) stop_voters.insert(id.GetUint());
    if(obj.HasMember("stop_votes")) for(const auto& id : obj["stop_votes"].GetArray()) stop_votes.insert(id.GetUint());
    reshuffle_seconds = obj.HasMember("reshuffle_seconds") ? obj["reshuffle_seconds"].GetUint() : 0;
    reshuffle_offer = obj.HasMember("reshuffle_offer") && obj["reshuffle_offer"].GetBool();
    speedrun = obj.HasMember("speedrun") && obj["speedrun"].GetBool();
    move_seconds = obj.HasMember("move_seconds") ? obj["move_seconds"].GetUint() : 0;
    idle_seconds.clear();
    if(obj.HasMember("idle_seconds")) {
        for(const auto& entry : obj["idle_seconds"].GetObject()) idle_seconds[std::stoul(entry.name.GetString())] = entry.value.GetUint();
    }
}

ConnectionUpdate::ConnectionUpdate() {messageType = MESSAGETYPE_CONNECTION_UPDATE;}
void ConnectionUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value offlineJson(rapidjson::kArrayType);
    for(const auto p : offline) offlineJson.PushBack(p, allocator);
    content.AddMember("offline", offlineJson, allocator);
}
void ConnectionUpdate::fromJson(const rapidjson::Value& obj) {
    offline.clear();
    const rapidjson::Value& offlineJson = obj["offline"];
    for(rapidjson::SizeType i = 0; i < offlineJson.Size(); ++i) offline.insert(offlineJson[i].GetUint());
}

ClientConnectionLostEvent::ClientConnectionLostEvent() {messageType = MESSAGETYPE_CLIENT_CONNECTION_LOST_EVENT;}
void ClientConnectionLostEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {}
void ClientConnectionLostEvent::fromJson(const rapidjson::Value& obj) {}

ClientReconnectEvent::ClientReconnectEvent() {messageType = MESSAGETYPE_CLIENT_RECONNECT_EVENT;}
void ClientReconnectEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {}
void ClientReconnectEvent::fromJson(const rapidjson::Value& obj) {}

ClientAuthEvent::ClientAuthEvent() {messageType = MESSAGETYPE_CLIENT_AUTH_EVENT;}
void ClientAuthEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("access_token", rapidjson::Value(access_token.c_str(), allocator), allocator);
}
void ClientAuthEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("access_token") || !obj["access_token"].IsString()) throw std::runtime_error("'access_token' missing or not a string");
    if(obj["access_token"].GetStringLength() > MAX_ACCESS_TOKEN_BYTES) throw std::runtime_error("access token too long");
    access_token.assign(obj["access_token"].GetString(), obj["access_token"].GetStringLength());
    // a JWT is three base64url parts: only these characters may ever reach an HTTP header
    for(const unsigned char c : access_token) {
        if(!(std::isalnum(c) || c == '-' || c == '_' || c == '.')) throw std::runtime_error("invalid access token");
    }
}

AuthUpdate::AuthUpdate() {messageType = MESSAGETYPE_AUTH_UPDATE;}
void AuthUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("signed_in", signed_in, allocator);
    content.AddMember("username", rapidjson::Value(username.c_str(), allocator), allocator);
    content.AddMember("error", rapidjson::Value(error.c_str(), allocator), allocator);
    content.AddMember("theme_key", rapidjson::Value(theme_key.c_str(), allocator), allocator);
}
void AuthUpdate::fromJson(const rapidjson::Value& obj) {
    signed_in = obj["signed_in"].GetBool();
    username = obj["username"].GetString();
    error = obj["error"].GetString();
    theme_key = obj["theme_key"].GetString();
}

AuthResultEvent::AuthResultEvent() {messageType = MESSAGETYPE_AUTH_RESULT_EVENT;}
void AuthResultEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("ok", ok, allocator);
    content.AddMember("username", rapidjson::Value(username.c_str(), allocator), allocator);
}
void AuthResultEvent::fromJson(const rapidjson::Value& obj) {
    throw std::runtime_error("internal message"); // never parsed from the network
}

TimerEvent::TimerEvent() {messageType = MESSAGETYPE_TIMER_EVENT;}
void TimerEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {}
void TimerEvent::fromJson(const rapidjson::Value& obj) {
    throw std::runtime_error("internal message"); // never parsed from the network
}

ClientInviteEvent::ClientInviteEvent() {messageType = MESSAGETYPE_CLIENT_INVITE_EVENT;}
void ClientInviteEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("user_id", rapidjson::Value(user_id.c_str(), allocator), allocator);
}
void ClientInviteEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("user_id") || !obj["user_id"].IsString()) {
        throw std::runtime_error("'user_id' missing or not a string");
    }
    user_id.assign(obj["user_id"].GetString(), obj["user_id"].GetStringLength());
    // a UUID: 8-4-4-4-12 hex digits, nothing else
    if(user_id.size() != 36) {
        throw std::runtime_error("invalid user id");
    }
    for(std::size_t i = 0; i < user_id.size(); ++i) {
        const bool dash = i == 8 || i == 13 || i == 18 || i == 23;
        const unsigned char c = user_id[i];
        if(dash ? c != '-' : !std::isxdigit(c)) {
            throw std::runtime_error("invalid user id");
        }
        user_id[i] = static_cast<char>(std::tolower(c)); // Supabase writes user ids in lowercase
    }
}

InviteNotify::InviteNotify() {messageType = MESSAGETYPE_INVITE_NOTIFY;}
void InviteNotify::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("room", rapidjson::Value(room.c_str(), allocator), allocator);
    content.AddMember("ranked", ranked, allocator);
    content.AddMember("from_name", rapidjson::Value(from_name.c_str(), allocator), allocator);
    content.AddMember("from_user_id", rapidjson::Value(from_user_id.c_str(), allocator), allocator);
}
void InviteNotify::fromJson(const rapidjson::Value& obj) {
    room = obj["room"].GetString();
    ranked = obj["ranked"].GetBool();
    from_name = obj["from_name"].GetString();
    from_user_id = obj["from_user_id"].GetString();
}

ClientRoomListRequest::ClientRoomListRequest() {messageType = MESSAGETYPE_CLIENT_ROOM_LIST_REQUEST;}
void ClientRoomListRequest::getContent(rapidjson::Value &content, Allocator &allocator) const {}
void ClientRoomListRequest::fromJson(const rapidjson::Value& obj) {}

RoomListUpdate::RoomListUpdate() {messageType = MESSAGETYPE_ROOM_LIST_UPDATE;}
void RoomListUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value list(rapidjson::kArrayType);
    for(const Entry& entry : rooms) {
        rapidjson::Value room(rapidjson::kObjectType);
        room.AddMember("code", rapidjson::Value(entry.code.c_str(), allocator), allocator);
        room.AddMember("ranked", entry.ranked, allocator);
        room.AddMember("playing", entry.playing, allocator);
        room.AddMember("deck", entry.deck, allocator);
        room.AddMember("speedrun", entry.speedrun, allocator);
        room.AddMember("max_players", entry.max_players, allocator);
        rapidjson::Value players(rapidjson::kArrayType);
        for(const std::string& name : entry.players) players.PushBack(rapidjson::Value(name.c_str(), allocator), allocator);
        room.AddMember("players", players, allocator);
        list.PushBack(room, allocator);
    }
    content.AddMember("rooms", list, allocator);
    content.AddMember("max_players", max_players, allocator);
}
void RoomListUpdate::fromJson(const rapidjson::Value& obj) {
    rooms.clear();
    const rapidjson::Value& list = obj["rooms"];
    for(rapidjson::SizeType i = 0; i < list.Size(); ++i) {
        Entry entry;
        entry.code = list[i]["code"].GetString();
        entry.ranked = list[i]["ranked"].GetBool();
        entry.playing = list[i].HasMember("playing") && list[i]["playing"].IsBool() && list[i]["playing"].GetBool();
        entry.deck = list[i].HasMember("deck") ? list[i]["deck"].GetUint() : 52;
        entry.speedrun = list[i].HasMember("speedrun") && list[i]["speedrun"].GetBool();
        entry.max_players = list[i].HasMember("max_players") ? list[i]["max_players"].GetUint() : 0;
        const rapidjson::Value& players = list[i]["players"];
        for(rapidjson::SizeType k = 0; k < players.Size(); ++k) entry.players.push_back(players[k].GetString());
        rooms.push_back(entry);
    }
    max_players = obj["max_players"].GetUint();
}

ClientChatEvent::ClientChatEvent() {messageType = MESSAGETYPE_CLIENT_CHAT_EVENT;}
void ClientChatEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("text", rapidjson::Value(text.c_str(), allocator), allocator);
    content.AddMember("quiet", quiet, allocator);
    if(!reaction.empty()) content.AddMember("reaction", rapidjson::Value(reaction.c_str(), allocator), allocator);
}
void ClientChatEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("text") || !obj["text"].IsString()) throw std::runtime_error("'text' missing or not a string");
    if(obj["text"].GetStringLength() > MAX_CHAT_BYTES) throw std::runtime_error("chat message too long");
    text.assign(obj["text"].GetString(), obj["text"].GetStringLength());
    // optional (older clients do not send them)
    quiet = obj.HasMember("quiet") && obj["quiet"].IsBool() && obj["quiet"].GetBool();
    reaction.clear();
    if(obj.HasMember("reaction") && obj["reaction"].IsString()) {
        if(obj["reaction"].GetStringLength() > MAX_REACTION_BYTES) throw std::runtime_error("reaction too long");
        reaction.assign(obj["reaction"].GetString(), obj["reaction"].GetStringLength());
    }
}

ChatNotify::ChatNotify() {messageType = MESSAGETYPE_CHAT_NOTIFY;}
void ChatNotify::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("player", player, allocator);
    content.AddMember("text", rapidjson::Value(text.c_str(), allocator), allocator);
    content.AddMember("quiet", quiet, allocator);
    if(!reaction.empty()) content.AddMember("reaction", rapidjson::Value(reaction.c_str(), allocator), allocator);
}
void ChatNotify::fromJson(const rapidjson::Value& obj) {
    player = obj["player"].GetUint();
    text = obj["text"].GetString();
    quiet = obj.HasMember("quiet") && obj["quiet"].IsBool() && obj["quiet"].GetBool();
    reaction = obj.HasMember("reaction") && obj["reaction"].IsString() ? obj["reaction"].GetString() : "";
}

namespace {
    std::string boundedString(const rapidjson::Value& obj, const char* key, size_t max_bytes) {
        if(!obj.HasMember(key) || !obj[key].IsString()) throw std::runtime_error(std::string("'") + key + "' missing or not a string");
        if(obj[key].GetStringLength() > max_bytes) throw std::runtime_error(std::string("'") + key + "' too long");
        return std::string(obj[key].GetString(), obj[key].GetStringLength());
    }
}

ClientBotUploadEvent::ClientBotUploadEvent() {messageType = MESSAGETYPE_CLIENT_BOT_UPLOAD_EVENT;}
void ClientBotUploadEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("name", rapidjson::Value(name.c_str(), allocator), allocator);
    content.AddMember("code", rapidjson::Value(code.c_str(), allocator), allocator);
}
void ClientBotUploadEvent::fromJson(const rapidjson::Value& obj) {
    name = boundedString(obj, "name", MAX_BOT_NAME_BYTES);
    code = boundedString(obj, "code", MAX_BOT_CODE_BYTES);
}

ClientBotDeleteEvent::ClientBotDeleteEvent() {messageType = MESSAGETYPE_CLIENT_BOT_DELETE_EVENT;}
void ClientBotDeleteEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("name", rapidjson::Value(name.c_str(), allocator), allocator);
}
void ClientBotDeleteEvent::fromJson(const rapidjson::Value& obj) {
    name = boundedString(obj, "name", MAX_BOT_NAME_BYTES);
}

ClientBugReportEvent::ClientBugReportEvent() {messageType = MESSAGETYPE_CLIENT_BUG_REPORT_EVENT;}
void ClientBugReportEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("id", rapidjson::Value(id.c_str(), allocator), allocator);
    content.AddMember("part", part, allocator);
    content.AddMember("parts", parts, allocator);
    content.AddMember("data", rapidjson::Value(data.c_str(), static_cast<rapidjson::SizeType>(data.size()), allocator), allocator);
}
void ClientBugReportEvent::fromJson(const rapidjson::Value& obj) {
    id = boundedString(obj, "id", 32);
    if(!obj.HasMember("parts") || !obj["parts"].IsUint() || obj["parts"].GetUint() == 0 ||
       obj["parts"].GetUint() > MAX_BUG_REPORT_PARTS) throw std::runtime_error("'parts' missing or invalid");
    parts = obj["parts"].GetUint();
    if(!obj.HasMember("part") || !obj["part"].IsUint() || obj["part"].GetUint() >= parts) throw std::runtime_error("'part' missing or invalid");
    part = obj["part"].GetUint();
    data = boundedString(obj, "data", MAX_BUG_REPORT_PART_BYTES);
}

ClientBugReportListRequest::ClientBugReportListRequest() {messageType = MESSAGETYPE_CLIENT_BUG_REPORT_LIST_REQUEST;}
void ClientBugReportListRequest::getContent(rapidjson::Value &, Allocator &) const {}
void ClientBugReportListRequest::fromJson(const rapidjson::Value&) {}

BugReportListUpdate::BugReportListUpdate() {messageType = MESSAGETYPE_BUG_REPORT_LIST_UPDATE;}
void BugReportListUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("data", rapidjson::Value(data.c_str(), static_cast<rapidjson::SizeType>(data.size()), allocator), allocator);
    content.AddMember("visits", rapidjson::Value(visits.c_str(), static_cast<rapidjson::SizeType>(visits.size()), allocator), allocator);
}
void BugReportListUpdate::fromJson(const rapidjson::Value& obj) {
    data = obj["data"].GetString();
    visits = obj["visits"].GetString();
}

ClientVisitEvent::ClientVisitEvent() {messageType = MESSAGETYPE_CLIENT_VISIT_EVENT;}
void ClientVisitEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("source", rapidjson::Value(source.c_str(), allocator), allocator);
    content.AddMember("first_game", first_game, allocator);
}
void ClientVisitEvent::fromJson(const rapidjson::Value& obj) {
    source = boundedString(obj, "source", 32);
    if(!obj.HasMember("first_game") || !obj["first_game"].IsBool()) throw std::runtime_error("'first_game' missing or invalid");
    first_game = obj["first_game"].GetBool();
}

ClientBugReportDeleteEvent::ClientBugReportDeleteEvent() {messageType = MESSAGETYPE_CLIENT_BUG_REPORT_DELETE_EVENT;}
void ClientBugReportDeleteEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("id", rapidjson::Value(id.c_str(), allocator), allocator);
}
void ClientBugReportDeleteEvent::fromJson(const rapidjson::Value& obj) {
    id = boundedString(obj, "id", 32);
}

ClientBotListRequest::ClientBotListRequest() {messageType = MESSAGETYPE_CLIENT_BOT_LIST_REQUEST;}
void ClientBotListRequest::getContent(rapidjson::Value &, Allocator &) const {}
void ClientBotListRequest::fromJson(const rapidjson::Value&) {}

BotListUpdate::BotListUpdate() {messageType = MESSAGETYPE_BOT_LIST_UPDATE;}
void BotListUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value list(rapidjson::kArrayType);
    for(const Entry& entry : bots) {
        rapidjson::Value item(rapidjson::kObjectType);
        item.AddMember("name", rapidjson::Value(entry.name.c_str(), allocator), allocator);
        item.AddMember("uploaded_at", rapidjson::Value(entry.uploaded_at.c_str(), allocator), allocator);
        item.AddMember("report", rapidjson::Value(entry.report.c_str(), allocator), allocator);
        list.PushBack(item, allocator);
    }
    content.AddMember("bots", list, allocator);
    content.AddMember("max_bots", max_bots, allocator);
}
void BotListUpdate::fromJson(const rapidjson::Value& obj) {
    bots.clear();
    for(const auto& item : obj["bots"].GetArray()) {
        bots.push_back(Entry{item["name"].GetString(), item["uploaded_at"].GetString(), item["report"].GetString()});
    }
    max_bots = obj["max_bots"].GetUint();
}

namespace {
    // a Durak Ranked user id: a UUID (8-4-4-4-12 hex digits), in lowercase like Supabase writes them
    std::string userIdOrThrow(const rapidjson::Value& value) {
        if(!value.IsString() || value.GetStringLength() != 36) throw std::runtime_error("invalid user id");
        std::string id(value.GetString(), value.GetStringLength());
        for(std::size_t i = 0; i < id.size(); ++i) {
            const bool dash = i == 8 || i == 13 || i == 18 || i == 23;
            const unsigned char c = id[i];
            if(dash ? c != '-' : !std::isxdigit(c)) throw std::runtime_error("invalid user id");
            id[i] = static_cast<char>(std::tolower(c));
        }
        return id;
    }
}

ClientPresenceEvent::ClientPresenceEvent() {messageType = MESSAGETYPE_CLIENT_PRESENCE_EVENT;}
void ClientPresenceEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value list(rapidjson::kArrayType);
    for(const std::string& id : friends) list.PushBack(rapidjson::Value(id.c_str(), allocator), allocator);
    content.AddMember("friends", list, allocator);
}
void ClientPresenceEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("friends") || !obj["friends"].IsArray()) throw std::runtime_error("'friends' missing or not an array");
    const auto list = obj["friends"].GetArray();
    if(list.Size() > MAX_PRESENCE_FRIENDS) throw std::runtime_error("too many friends");
    friends.clear();
    for(const auto& id : list) friends.push_back(userIdOrThrow(id));
}

PresenceUpdate::PresenceUpdate() {messageType = MESSAGETYPE_PRESENCE_UPDATE;}
void PresenceUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    rapidjson::Value list(rapidjson::kArrayType);
    for(const Entry& entry : friends) {
        rapidjson::Value item(rapidjson::kObjectType);
        item.AddMember("user_id", rapidjson::Value(entry.user_id.c_str(), allocator), allocator);
        item.AddMember("status", rapidjson::Value(entry.status.c_str(), allocator), allocator);
        if(!entry.room.empty()) item.AddMember("room", rapidjson::Value(entry.room.c_str(), allocator), allocator);
        list.PushBack(item, allocator);
    }
    content.AddMember("friends", list, allocator);
}
void PresenceUpdate::fromJson(const rapidjson::Value& obj) {
    friends.clear();
    for(const auto& item : obj["friends"].GetArray()) {
        const bool room = item.HasMember("room") && item["room"].IsString();
        friends.push_back(Entry{item["user_id"].GetString(), item["status"].GetString(), room ? item["room"].GetString() : ""});
    }
}

ClientRoomEditEvent::ClientRoomEditEvent() {messageType = MESSAGETYPE_CLIENT_ROOM_EDIT_EVENT;}
void ClientRoomEditEvent::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("edit", static_cast<unsigned>(edit), allocator);
    content.AddMember("player", player, allocator);
}
void ClientRoomEditEvent::fromJson(const rapidjson::Value& obj) {
    if(!obj.HasMember("edit") || !obj["edit"].IsUint() || obj["edit"].GetUint() >= ROOMEDIT_count) {
        throw std::runtime_error("'edit' missing or invalid");
    }
    edit = static_cast<RoomEdit>(obj["edit"].GetUint());
    player = 0;
    if(obj.HasMember("player")) {
        if(!obj["player"].IsUint()) throw std::runtime_error("'player' is not an unsigned int");
        player = obj["player"].GetUint();
    }
}

LiveAnalysisUpdate::LiveAnalysisUpdate() {messageType = MESSAGETYPE_LIVE_ANALYSIS_UPDATE;}
void LiveAnalysisUpdate::getContent(rapidjson::Value &content, Allocator &allocator) const {
    content.AddMember("data", rapidjson::Value(data.c_str(), static_cast<rapidjson::SizeType>(data.size()), allocator), allocator);
    content.AddMember("paused", paused, allocator);
    rapidjson::Value list(rapidjson::kArrayType);
    for(ClientID id : hiding) list.PushBack(id, allocator);
    content.AddMember("hiding", list, allocator);
}
void LiveAnalysisUpdate::fromJson(const rapidjson::Value& obj) {
    data = obj["data"].GetString();
    paused = obj["paused"].GetBool();
    hiding.clear();
    for(const auto& id : obj["hiding"].GetArray()) hiding.push_back(id.GetUint());
}
