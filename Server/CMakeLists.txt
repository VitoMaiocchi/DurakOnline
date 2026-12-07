cmake_minimum_required(VERSION 3.16)
project(DurakServer)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

file(GLOB SOURCES "${CMAKE_CURRENT_SOURCE_DIR}/src/*.cpp")

add_executable(DurakServer ${SOURCES})
target_include_directories(DurakServer PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
find_package(CURL REQUIRED) # Durak Ranked account checks (HTTPS to Supabase)
target_link_libraries(DurakServer durak_networking CURL::libcurl)
