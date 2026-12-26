# Dependencies that read untrusted input

These packages read what comes from outside: requests, the files that people send, the answers of identity providers, of mail servers and of the AI that reads receipts. For each one, this page says what Reimbear runs of it and what it does not. When an advisory is published, that decides how urgent the upgrade is.

| Package | What we run | What we do not run | Where |
|---|---|---|---|
| `@node-saml/node-saml` | Building the address of a sign-in request, checking a posted response (`validatePostResponseAsync`), writing our metadata | Single logout, messages received by redirect, signed requests, encrypted assertions, sign-in started at the identity provider, the store in memory (tests only) | `apps/api/src/auth/sso/saml.ts` |
| `xml-crypto` | Verifying signatures, called by node-saml. Reading the algorithms of a signature (`loadSignature`), called by us | Signing (tests only), HMAC keys, WS-Security ids | node-saml, `apps/api/src/auth/sso/saml-algorithms.ts` |
| `@xmldom/xmldom` | `DOMParser`, on a SAML response | `XMLSerializer` in our own code, HTML documents | node-saml, xml-crypto, `apps/api/src/auth/sso/saml-algorithms.ts` |
| `xml2js` | `Parser`, on the response and the assertion, called by node-saml: the name id, the attributes and the conditions that it checks come from there | `Builder`, except to quote the status of a response that reports a failure | node-saml |
| `xpath` | Fixed expressions over a SAML response | Expressions made from input, in our own code | node-saml, xml-crypto, `apps/api/src/auth/sso/saml-algorithms.ts` |
| `openid-client` | Discovery, the authorization code flow with PKCE, state and nonce, verification of the ID token, the user-info endpoint | Every other grant, dynamic registration, encrypted tokens, request objects, DPoP, its Passport strategy | `apps/api/src/auth/sso/oidc.ts` |
| `undici` | `fetch` and `Agent`, for requests to identity providers, through a guard that refuses private addresses and follows no redirect. `request`, to download the official exchange rates from two fixed addresses, with a limit on the size and the time of an answer and without following a redirect | WebSocket, EventSource, cache, cookies, proxies, mocks | `apps/api/src/auth/sso/net-guard.ts`, `apps/api/src/rates/fetch.ts` |
| `fastify` | Routing, JSON bodies, validation by JSON schema, logging. One route reads a form, with a parser of ours | HTTP/2, file uploads | `apps/api/src/server.ts` and every route |
| `@fastify/cookie` | Reading the `Cookie` header of a request, and writing the cookies of a session and of a sign-in with an identity provider | Signed cookies | `apps/api/src/auth/cookies.ts` |
| `@fastify/static` | Sending a file of the built web app, whose name comes from a list read at the start and never from the request. The conditional and range headers of the request | Its own routes, folder listings, compressed copies, downloads | `apps/api/src/security/web-app.ts` |
| `nodemailer` | Sending over SMTP to the server that the administrator set | Other transports, attachments fetched from an address or a path | `apps/api/src/jobs/email.ts` |
| `sharp` | Opening one JPEG, PNG or WebP of at most 50 million pixels, turning it upright, making it smaller, and writing a WebP or a PNG without metadata. In a process of its own, which is killed after each file | Every other format that libvips reads, SVG, TIFF, GIF and HEIF among them: their loaders are blocked. Reading from a path or an address | `apps/api/src/preview/worker.ts` |
| `@hyzyla/pdfium` | Opening a PDF, counting its pages and drawing the first 20, form fields included. In the same process | Text extraction, passwords, the version for browsers | `apps/api/src/preview/worker.ts` |
| `@anthropic-ai/sdk` | Sending the images of a receipt to one fixed address, and reading the answer as text, which we then check against a schema (`messages.create`, `zodOutputFormat`) | Streaming, tools, files, batches, any other address outside of tests | `packages/reading/src/claude.ts` |
| `yazl` | Writing the ZIP of the receipts of an export, and that of the personal data of one person: files that people sent and a JSON file of ours, under names that we make | Adding files by path. It reads no archive | `apps/api/src/exports/archive.ts` |

## Copies and pins

- Our check of the signature algorithms must read a response exactly as node-saml does. `overrides` in `pnpm-workspace.yaml` therefore keeps one copy of `xml-crypto` and of `@xmldom/xmldom`, and `apps/api/test/dependency-pins.test.ts` fails when ours and node-saml's differ. An upgrade changes the override and `apps/api/package.json` together.
- `xpath` is installed three times: node-saml and Reimbear share one copy, `xml-crypto` and `xml-encryption` each ask for an older version. An advisory on `xpath` concerns all three.
- `xml-encryption` comes with node-saml and decrypts assertions. Reimbear sets no decryption key, so node-saml refuses an encrypted assertion before it decrypts anything.
- `undici` is a second copy beside the one inside Node.js. An advisory on `undici` may need an upgrade of both.
- `sharp` brings libvips and the image libraries under it, already compiled, in packages named `@img/sharp-*`. `@hyzyla/pdfium` holds PDFium compiled to WebAssembly. An advisory on one of these libraries, or on PDFium in Chromium, concerns the package that holds it, even when it does not name it.
- node-saml still accepts SHA-1, both in the algorithm of a signature and in the digest that it signs. Reimbear refuses both itself. Two cases of one test in `apps/api/test/saml-idp.test.ts` each fail on the day node-saml refuses one of them. Our check can go only when it refuses both.

## Advisories

Each new advisory on one of these packages, or on a package that they bring, gets a line, even when we do not run the affected code.

| Date | Advisory | Package and versions | Do we run the affected code? | What was done |
|---|---|---|---|---|
