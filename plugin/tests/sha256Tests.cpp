// The hashes the sessions are kept and proved by, against the examples of their standards.
#include "sha256.h"

#include <string>

#include "check.h"

int main()
{
	Check("SHA-256 of a text (FIPS 180-2)",
		  Sha256Hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

	// RFC 4231, the test cases 1, 2, 3 and 6.
	Check("HMAC-SHA-256 by a short key",
		  HmacSha256Hex(std::string(20, '\x0b'), "Hi There") == "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
	Check("by a text",
		  HmacSha256Hex("Jefe", "what do ya want for nothing?") == "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
	Check("of bytes that are no text",
		  HmacSha256Hex(std::string(20, '\xaa'), std::string(50, '\xdd')) ==
			  "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe");
	Check("by a key longer than a block of the hash",
		  HmacSha256Hex(std::string(131, '\xaa'), "Test Using Larger Than Block-Size Key - Hash Key First") ==
			  "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
	// As the sessions use it: the key is the hex of a hash, a block of the hash exactly.
	Check("by a key of a block exactly",
		  HmacSha256Hex(Sha256Hex("4e7a"), "000102030405060708090a0b0c0d0e0f") == "f9cda6df0e2eabd5a6311981f6c143e846a9ff75db48e3803f65d280d4404e11");

	return Finish();
}
