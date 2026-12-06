// The bot arena's storage (Server/src/bots.cpp): what is accepted, limits, replacing and deleting.
#include <gtest/gtest.h>
#include "../Server/include/bots.hpp"

#include <filesystem>
#include <fstream>
#include <string>

namespace fs = std::filesystem;

namespace {

const std::string GOOD = "export default function decide(view) { return view.legalMoves[0]; }";

class BotsTest : public ::testing::Test {
protected:
    fs::path root;

    void SetUp() override {
        root = fs::temp_directory_path() / ("durak_bots_test_" + std::to_string(::testing::UnitTest::GetInstance()->random_seed())
                                            + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
        fs::remove_all(root);
        ASSERT_TRUE(Bots::configure((root / "bots").string(), (root / "arena").string()));
    }
    void TearDown() override {
        Bots::configure("", "");
        fs::remove_all(root);
    }

    std::string codeOf(const Bots::Bot& bot) {
        std::ifstream in(root / "bots" / bot.id / "bot.js");
        return std::string(std::istreambuf_iterator<char>(in), {});
    }
};

}

TEST(BotNames, Valid) {
    EXPECT_TRUE(Bots::validName("Alice"));
    EXPECT_TRUE(Bots::validName("my bot v2.1"));
    EXPECT_TRUE(Bots::validName("a_b-c"));
    EXPECT_TRUE(Bots::validName(std::string(24, 'x')));
    EXPECT_FALSE(Bots::validName(""));
    EXPECT_FALSE(Bots::validName(std::string(25, 'x')));
    EXPECT_FALSE(Bots::validName(" lead"));
    EXPECT_FALSE(Bots::validName("trail "));
    EXPECT_FALSE(Bots::validName("../etc"));
    EXPECT_FALSE(Bots::validName("<b>"));
}

TEST_F(BotsTest, UploadAndList) {
    std::string error;
    ASSERT_TRUE(Bots::upload("owner-a", "alice", "First", GOOD, error)) << error;
    const auto mine = Bots::ofOwner("owner-a");
    ASSERT_EQ(mine.size(), 1u);
    EXPECT_EQ(mine[0].name, "First");
    EXPECT_EQ(mine[0].owner_name, "alice");
    EXPECT_EQ(mine[0].id.size(), 16u);
    EXPECT_EQ(codeOf(mine[0]), GOOD);
    EXPECT_TRUE(Bots::ofOwner("owner-b").empty());
}

TEST_F(BotsTest, RejectsBadCode) {
    std::string error;
    EXPECT_FALSE(Bots::upload("o", "n", "NoDecide", "int main() { return 0; }", error));
    EXPECT_FALSE(Bots::upload("o", "n", "Import", "import fs from 'node:fs';\n" + GOOD, error));
    EXPECT_FALSE(Bots::upload("o", "n", "Import2", GOOD + "\nimport {x} from './x.js'", error));
    EXPECT_FALSE(Bots::upload("o", "n", "Nul", GOOD + std::string(1, '\0'), error));
    EXPECT_FALSE(Bots::upload("o", "n", "bad/name", GOOD, error));
    EXPECT_TRUE(Bots::ofOwner("o").empty());
    // "import" inside a name or a dynamic import() is not an import statement
    EXPECT_TRUE(Bots::upload("o", "n", "Words", "const important = 1;\n" + GOOD, error)) << error;
}

// without "export default" a bot is C++: stored as bot.cpp (the arena compiles it); a new upload in the
// other language replaces the old file
TEST_F(BotsTest, CppBotsAreStoredAsCpp) {
    std::string error;
    const std::string cpp = "Move decide(const View& view) { return view.legalMoves[0]; }";
    ASSERT_TRUE(Bots::upload("o", "n", "Cpp", cpp, error)) << error;
    const auto bots = Bots::ofOwner("o");
    ASSERT_EQ(bots.size(), 1u);
    const fs::path dir = root / "bots" / bots[0].id;
    EXPECT_TRUE(fs::exists(dir / "bot.cpp"));
    EXPECT_FALSE(fs::exists(dir / "bot.js"));
    ASSERT_TRUE(Bots::upload("o", "n", "Cpp", GOOD, error)) << error;
    EXPECT_TRUE(fs::exists(dir / "bot.js"));
    EXPECT_FALSE(fs::exists(dir / "bot.cpp"));
}

TEST_F(BotsTest, SameNameReplaces) {
    std::string error;
    ASSERT_TRUE(Bots::upload("o", "n", "Bot", GOOD, error));
    const std::string id = Bots::ofOwner("o")[0].id;
    const std::string newer = GOOD + "\n// v2";
    ASSERT_TRUE(Bots::upload("o", "n", "Bot", newer, error));
    const auto mine = Bots::ofOwner("o");
    ASSERT_EQ(mine.size(), 1u);
    EXPECT_EQ(mine[0].id, id);
    EXPECT_EQ(codeOf(mine[0]), newer);
    // another owner may use the same name
    ASSERT_TRUE(Bots::upload("p", "m", "Bot", GOOD, error));
    EXPECT_NE(Bots::ofOwner("p")[0].id, id);
}

TEST_F(BotsTest, LimitPerOwner) {
    std::string error;
    for(std::size_t i = 0; i < Bots::MAX_BOTS_PER_OWNER; i++) {
        ASSERT_TRUE(Bots::upload("o", "n", "Bot" + std::to_string(i), GOOD, error)) << error;
    }
    EXPECT_FALSE(Bots::upload("o", "n", "OneMore", GOOD, error));
    EXPECT_FALSE(error.empty());
    // replacing still works, and so does a new one after deleting
    EXPECT_TRUE(Bots::upload("o", "n", "Bot0", GOOD, error));
    EXPECT_TRUE(Bots::remove("o", "Bot1"));
    EXPECT_TRUE(Bots::upload("o", "n", "OneMore", GOOD, error));
    EXPECT_EQ(Bots::ofOwner("o").size(), Bots::MAX_BOTS_PER_OWNER);
}

TEST_F(BotsTest, OnlyOwnerDeletes) {
    std::string error;
    ASSERT_TRUE(Bots::upload("o", "n", "Bot", GOOD, error));
    EXPECT_FALSE(Bots::remove("someone-else", "Bot"));
    EXPECT_FALSE(Bots::remove("o", "Missing"));
    EXPECT_EQ(Bots::ofOwner("o").size(), 1u);
    EXPECT_TRUE(Bots::remove("o", "Bot"));
    EXPECT_TRUE(Bots::ofOwner("o").empty());
}

TEST_F(BotsTest, Report) {
    std::string error;
    ASSERT_TRUE(Bots::upload("o", "n", "Bot", GOOD, error));
    const std::string id = Bots::ofOwner("o")[0].id;
    EXPECT_EQ(Bots::report(id), "");
    fs::create_directories(root / "arena" / "reports");
    std::ofstream(root / "arena" / "reports" / (id + ".json")) << "{\"games\":5}";
    EXPECT_EQ(Bots::report(id), "{\"games\":5}");
    EXPECT_EQ(Bots::report("../../etc/passwd"), "");
}

TEST(BotsOff, NothingWithoutFolder) {
    Bots::configure("", "");
    std::string error;
    EXPECT_FALSE(Bots::enabled());
    EXPECT_FALSE(Bots::upload("o", "n", "Bot", GOOD, error));
    EXPECT_TRUE(Bots::ofOwner("o").empty());
}
