MangaFire request signing attribution

Signing.ts and SiteKeys.ts adapt VrfSigner.kt from keiyoushi/extensions-source.
https://github.com/keiyoushi/extensions-source/blob/d39460e4fa78c36ea33b51eead0e2a8539167833/src/all/mangafire/src/eu/kanade/tachiyomi/extension/all/mangafire/VrfSigner.kt

Reference retrieved and live verified on 2026-12-21.

Upstream license: Apache License 2.0, included in Apache-2.0.txt.
Modifications: TypeScript port, bundled portable cryptography, and inert browser stand-ins instead of a WebView.
The adapter does not load third party extension code at runtime. It does run the website's own signing script to read its daily keys.
HTTP 403 diagnostics must be investigated against the current website protocol before changing the signing code.

Bundled MIT licensed libraries: @noble/ciphers and @noble/hashes (Paul Miller), fflate (Arjun Barrett). Their license texts are in MIT.txt.
