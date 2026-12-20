#pragma once

#include <optional>
#include <stop_token>
#include <string>
#include <vector>

// The names the name servers give the IPv4 address (its PTR records), none where they say they know none; nullopt
// where they give no answer in a few seconds. Asked so that the system leaves out what the computer knows of itself:
// about one of its own addresses it answers with the computer's name. Blocks its thread; a stop request ends the wait.
std::optional<std::vector<std::string>> LookUpPtrNames(const std::string &ipv4, std::stop_token stop = {});
