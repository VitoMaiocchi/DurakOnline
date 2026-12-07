cmake_minimum_required(VERSION 3.16)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED True)

find_package(Threads REQUIRED)

# message definitions + json (de)serialisation, shared by server, tests and the legacy client
add_library(durak_messages STATIC
    src/message.cpp
    src/util.cpp
    src/secure_random.cpp
)
target_include_directories(durak_messages PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
    ${CMAKE_CURRENT_SOURCE_DIR}/rapidjson/include
)

# websocket + static file server used by DurakServer (plain POSIX sockets, no extra dependencies)
add_library(durak_networking STATIC
    src/network_server.cpp
    src/ws_util.cpp
)
target_include_directories(durak_networking PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_link_libraries(durak_networking PUBLIC durak_messages Threads::Threads)

# legacy raw TCP client networking (desktop OpenGL client), needs the sockpp submodule
if(DURAK_BUILD_DESKTOP_CLIENT)
    add_subdirectory(sockpp)
    add_library(durak_networking_client STATIC src/network_client.cpp)
    target_include_directories(durak_networking_client PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/sockpp/include)
    target_link_libraries(durak_networking_client PUBLIC durak_messages sockpp Threads::Threads)
endif()
