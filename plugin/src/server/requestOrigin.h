#pragma once

#include <string>
#include <string_view>

// Whether `origin`, the Origin of a request, is the player itself: the host and port the request was sent to, or the
// ones a proxy in front of the player was reached at (X-Forwarded-Host). A page of another site cannot set that
// header: the player answers no CORS preflight.
bool IsOwnOrigin(std::string_view origin, std::string_view host, std::string_view forwardedHost);

// The name in `host`, the Host of a request, in lower case, without the port and the dot at its end. Unless it is one
// of the computer's, another site may have pointed it at the computer's address (DNS rebinding). Empty for an address,
// for localhost and for no Host, which no browser sends.
std::string NameInHost(std::string_view host);
