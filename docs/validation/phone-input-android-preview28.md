# Android phone-input address and TV text · preview.28

Date: 2026-12-03. Preview.27 installed on 117 as versionCode 29 after release
SHA256 checks passed (`503aff147584933696c1ee2888f5edddbc538e5593c1f6ebf4e4037cab65454e`).
The user found an empty QR field. A screenshot showed
`route ip+net: netlinkrib: permission denied`: Go interface enumeration is
blocked for this Android 11 app process. The successful browser tests had not
covered this Android restriction.

The Android shell now obtains the current Wi-Fi/Ethernet IPv4 from
ConnectivityManager LinkProperties and exposes only that address through a
small `lanAddress()` bridge. ACCESS_NETWORK_STATE is a normal manifest
permission. VPN/cellular interfaces are skipped. Each new/refresh input
request obtains the address again, so it is not frozen at startup. Go validates
the host as a private/link-local IPv4 and binds the temporary listener to that
local address; it never enumerates interfaces when a valid hint is present.
Browser/desktop hosts retain Go address discovery. Discovery errors now show
an actionable Chinese message instead of a netlink/OS error.

The QR dialog expands to 880px logical width, with title 30px, instructions
21px, status 19px, received value 23px and action labels 19px/minimum 52px
height. Existing cyan/violet colors, 272px QR and focus routes are preserved.
There is no pairing code.

Final checks, GitHub APK build and physical-device acceptance pending.
