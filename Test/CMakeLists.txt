cmake_minimum_required(VERSION 3.10)
project(test_stuff)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED True)

include_directories(${CMAKE_SOURCE_DIR}/Server/include)

# the old raw TCP test client/server (client.cpp, server.cpp, server2.cpp) targeted the
# legacy networking API and are no longer built

# Add GoogleTest
include(FetchContent)
FetchContent_Declare(
  googletest
  URL https://github.com/google/googletest/archive/refs/tags/release-1.12.1.zip
)

# For Windows: Prevent overriding the parent project's compiler/linker settings
set(gtest_force_shared_crt ON CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(googletest)

# Enable testing
enable_testing()

# Add test executable
# add_executable(hello_world_test ${CMAKE_SOURCE_DIR}/Test/hello_world_test.cpp)

# Test for Battle
add_executable(test_battle test_battle.cpp
               ${CMAKE_SOURCE_DIR}/Server/src/battle.cpp
               ${CMAKE_SOURCE_DIR}/Server/src/card_manager.cpp)

# target_link_libraries(hello_world_test gtest_main)
target_link_libraries(test_battle gtest_main durak_networking)

# Test for Game
add_executable(test_game
    test_game.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/game.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/battle.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/card_manager.cpp
)
target_link_libraries(test_game gtest_main durak_networking)

# Test for Roles
add_executable(test_roles 
    test_roles.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/game.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/battle.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/card_manager.cpp
    )
target_link_libraries(test_roles gtest_main durak_networking)
# add_test(NAME hello_world_test COMMAND hello_world_test)

# Register tests
add_test(NAME DurakTests COMMAND test_battle)
add_test(NAME DurakGameTests COMMAND test_game)
add_test(NAME DurakRoleTests COMMAND test_roles)

include(GoogleTest)
gtest_discover_tests(test_battle)
gtest_discover_tests(test_game)
gtest_discover_tests(test_roles)

# regression tests for bugs found by bot play (crashes, game end, pick up / pass on rules)
add_executable(test_bugfixes
    test_bugfixes.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/game.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/battle.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/card_manager.cpp
)
target_link_libraries(test_bugfixes gtest_main durak_networking)
gtest_discover_tests(test_bugfixes)

# networking: websocket handshake helpers + message validation
add_executable(test_networking test_networking.cpp ${CMAKE_SOURCE_DIR}/Networking/src/ws_util.cpp)
target_include_directories(test_networking PRIVATE ${CMAKE_SOURCE_DIR}/Networking/src)
target_link_libraries(test_networking gtest_main durak_messages)
gtest_discover_tests(test_networking)

# bot arena: storing, replacing and deleting uploaded bots (Server/src/bots.cpp)
add_executable(test_bots test_bots.cpp ${CMAKE_SOURCE_DIR}/Server/src/bots.cpp)
target_link_libraries(test_bots gtest_main durak_networking)
gtest_discover_tests(test_bots)

# the Room (Server/src/room.cpp): the live analysis of watchers, streaks for the fun facts
# the network is a stub in the test (it keeps the messages), so only the message library is linked
add_executable(test_room
    test_room.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/room.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/replay.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/records.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/game.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/battle.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/card_manager.cpp
)
target_link_libraries(test_room gtest_main durak_messages)
gtest_discover_tests(test_room)

# the records of ranked games (Server/src/records.cpp) and that their replays survive the cleanup
add_executable(test_records
    test_records.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/records.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/replay.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/game.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/battle.cpp
    ${CMAKE_SOURCE_DIR}/Server/src/card_manager.cpp
)
target_link_libraries(test_records gtest_main durak_messages)
gtest_discover_tests(test_records)

# visitors and first games per link (Server/src/visits.cpp)
add_executable(test_visits test_visits.cpp ${CMAKE_SOURCE_DIR}/Server/src/visits.cpp)
target_link_libraries(test_visits gtest_main durak_messages)
gtest_discover_tests(test_visits)
