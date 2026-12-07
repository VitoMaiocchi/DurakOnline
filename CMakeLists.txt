cmake_minimum_required(VERSION 3.16)
project(Durak)

option(DURAK_BUILD_TESTS "Build the unit tests (downloads googletest)" ON)
option(DURAK_BUILD_DESKTOP_CLIENT "Build the legacy OpenGL desktop client (not compatible with the websocket server)" OFF)

add_subdirectory(Networking)
add_subdirectory(Server)

if(DURAK_BUILD_DESKTOP_CLIENT)
    add_subdirectory(Client)
endif()

if(DURAK_BUILD_TESTS)
    enable_testing()
    add_subdirectory(Test)
endif()
