// IsOwnOrigin and NameInHost: what tells a request of a page of another site from the player's own.
#include "server/requestOrigin.h"

#include "check.h"

int main()
{
	Check("the page's own origin", IsOwnOrigin("http://192.168.1.5:3333", "192.168.1.5:3333", ""));
	Check("an origin by name", IsOwnOrigin("http://mypc.local:3333", "mypc.local:3333", ""));
	Check("case does not matter", IsOwnOrigin("http://MyPC.Local:3333", "mypc.local:3333", ""));
	Check("another site", !IsOwnOrigin("http://evil.example", "192.168.1.5:3333", ""));
	Check("another port of the same host", !IsOwnOrigin("http://192.168.1.5:3334", "192.168.1.5:3333", ""));
	Check("another host on the same port", !IsOwnOrigin("http://192.168.1.6:3333", "192.168.1.5:3333", ""));
	Check("a null origin", !IsOwnOrigin("null", "192.168.1.5:3333", ""));
	Check("an empty origin", !IsOwnOrigin("", "192.168.1.5:3333", ""));
	Check("an origin with no host", !IsOwnOrigin("http://", "192.168.1.5:3333", ""));
	Check("an origin of another scheme", !IsOwnOrigin("ftp://192.168.1.5:3333", "192.168.1.5:3333", ""));
	Check("an origin with a path", !IsOwnOrigin("http://192.168.1.5:3333/", "192.168.1.5:3333", ""));
	Check("an origin with a user", !IsOwnOrigin("http://192.168.1.5:3333@evil.example", "192.168.1.5:3333", ""));
	Check("no Host to compare with", !IsOwnOrigin("http://192.168.1.5:3333", "", ""));
	Check("a default port the Host names", IsOwnOrigin("http://mypc", "mypc:80", ""));
	Check("a default port the origin names", IsOwnOrigin("http://mypc:80", "mypc", ""));
	Check("the default port of HTTPS", IsOwnOrigin("https://music.example.com", "music.example.com:443", ""));
	Check("the port of HTTPS is not the default of HTTP", !IsOwnOrigin("http://music.example.com", "music.example.com:443", ""));
	Check("an IPv6 address", IsOwnOrigin("http://[fe80::1]:3333", "[fe80::1]:3333", ""));
	Check("through a proxy that keeps the Host", IsOwnOrigin("https://music.example.com", "music.example.com", ""));
	Check("the dev server's proxy, which names where it was reached",
		  IsOwnOrigin("http://localhost:3334", "localhost:3333", "localhost:3334"));
	Check("the dev server opened from a phone", IsOwnOrigin("http://192.168.1.5:3334", "localhost:3333", "192.168.1.5:3334"));
	Check("a chain of proxies", IsOwnOrigin("https://music.example.com", "127.0.0.1:3333", "10.0.0.2:8080, music.example.com"));
	Check("another site behind a proxy", !IsOwnOrigin("http://evil.example", "localhost:3333", "localhost:3334"));

	Check("an IPv4 address needs no name", NameInHost("192.168.1.5:3333").empty());
	Check("an IPv4 address with no port", NameInHost("10.0.0.1").empty());
	Check("an IPv6 address", NameInHost("[fe80::1]:3333").empty());
	Check("localhost", NameInHost("localhost:3333").empty());
	Check("localhost in capitals", NameInHost("LOCALHOST").empty());
	Check("no Host", NameInHost("").empty());
	Check("a dot alone is a name", !NameInHost(".:3333").empty());
	Check("a host that is none is a name", !NameInHost("a/b").empty() && !NameInHost("user@mypc").empty());
	Check("a name without its port", NameInHost("test.admin.lan:3333") == "test.admin.lan");
	Check("a name in lower case", NameInHost("MyPC.Local:3333") == "mypc.local");
	Check("a name without the dot at its end", NameInHost("mypc.local.:3333") == "mypc.local");
	Check("a name with no port", NameInHost("evil.example") == "evil.example");
	Check("numbers out of range are a name", NameInHost("256.1.1.1:3333") == "256.1.1.1");
	Check("three numbers are a name", NameInHost("10.0.1:3333") == "10.0.1");
	Check("five numbers are a name", NameInHost("10.0.0.1.5:3333") == "10.0.0.1.5");
	Check("a number with a sign is a name", NameInHost("10.0.0.+1:3333") == "10.0.0.+1");
	return Finish();
}
