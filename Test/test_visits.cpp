#include <gtest/gtest.h>
#include "../Server/include/visits.hpp"

#include <filesystem>
#include <fstream>
#include <unistd.h>

// visitors and first games per link (Server/src/visits.cpp)
class VisitsTest : public ::testing::Test {
protected:
    std::filesystem::path dir;
    void SetUp() override {
        dir = std::filesystem::temp_directory_path() / ("durak_visits_" + std::to_string(::getpid()));
        std::filesystem::create_directories(dir);
        ASSERT_TRUE(Visits::start(dir.string()));
    }
    void TearDown() override { std::filesystem::remove_all(dir); }
};

TEST_F(VisitsTest, CountsPerLinkAndDayAndSurvivesARestart) {
    Visits::countVisitor("search-ads", "2026-12-24");
    Visits::countVisitor("search-ads", "2026-12-24");
    Visits::countFirstGame("search-ads", "2026-12-24");
    Visits::countVisitor("direct", "2026-12-25");
    const std::string expected = R"({"2026-12-24":{"search-ads":{"visitors":2,"first_games":1}},)"
                                 R"("2026-12-25":{"direct":{"visitors":1,"first_games":0}}})";
    EXPECT_EQ(Visits::json(), expected);
    ASSERT_TRUE(Visits::start(dir.string()));
    EXPECT_EQ(Visits::json(), expected) << "the numbers must survive an update of the server";
}

TEST_F(VisitsTest, MadeUpLinksCanNotGrowTheFileForever) {
    for(int i = 0; i < 300; i++) Visits::countVisitor("link" + std::to_string(i), "2026-12-24");
    const std::string json = Visits::json();
    EXPECT_NE(json.find(R"("other":{"visitors":200,)"), std::string::npos) << json;
    Visits::countVisitor("Not A Link", "2026-12-26");
    Visits::countVisitor(std::string(33, 'a'), "2026-12-26");
    EXPECT_EQ(Visits::json(), json) << "invalid names are not counted";
}

TEST_F(VisitsTest, AnUnreadableFileIsNotOverwritten) {
    std::ofstream(dir / "visits.json") << "{broken";
    EXPECT_FALSE(Visits::start(dir.string()));
    Visits::countVisitor("direct");
    std::ifstream in(dir / "visits.json");
    EXPECT_EQ(std::string(std::istreambuf_iterator<char>(in), {}), "{broken");
}
