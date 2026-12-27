# @openfort/openfort-js

## 2.8.2

### Patch Changes

- [#418](https://github.com/openfort-xyz/openfort-js/pull/418) [`cbeb857`](https://github.com/openfort-xyz/openfort-js/commit/cbeb857eb243dfa3e4af228200c2075f2fc14030) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Omit `chainType` on iframe sign requests when not provided instead of defaulting to `'EVM'`.

- [#419](https://github.com/openfort-xyz/openfort-js/pull/419) [`bab4bd6`](https://github.com/openfort-xyz/openfort-js/commit/bab4bd62733433825cdcbefec20b3bed581fb270) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Update `axios` to `1.22.0` and remediate transitive security advisories.

## 2.8.1

### Patch Changes

- [#412](https://github.com/openfort-xyz/openfort-js/pull/412) [`5b7067a`](https://github.com/openfort-xyz/openfort-js/commit/5b7067adee8df3cfd93fe31713c2e089112a00e9) Thanks [@n00m4d](https://github.com/n00m4d)! - Simplified authentication, wallet messaging, and storage. Isolated session refresh and wallet state subscriptions across SDK instances and removed redundant requests.

## 2.8.0

### Minor Changes

- [#409](https://github.com/openfort-xyz/openfort-js/pull/409) [`9f9d8f2`](https://github.com/openfort-xyz/openfort-js/commit/9f9d8f218a7b6c9e3376a6d588af40c0eee8d8b4) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Added `metadata` to `User`. `user.get()` returns the custom metadata your backend sets on the user.

## 2.7.0

### Minor Changes

- [#406](https://github.com/openfort-xyz/openfort-js/pull/406) [`42610ef`](https://github.com/openfort-xyz/openfort-js/commit/42610ef2f12127a3bbe4beb04e6f4c12c50844a8) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Add default public RPCs for MIZUHIKI Awaji testnet (6497) and MIZUHIKI mainnet (6498).

## 2.6.4

### Patch Changes

- [#393](https://github.com/openfort-xyz/openfort-js/pull/393) [`34a13bb`](https://github.com/openfort-xyz/openfort-js/commit/34a13bb1b88fa303532177227f5c98da6911ea0d) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Bump @openfort/shield-js to 0.2.2.

## 2.6.3

### Patch Changes

- [#390](https://github.com/openfort-xyz/openfort-js/pull/390) [`3f7ade4`](https://github.com/openfort-xyz/openfort-js/commit/3f7ade417e62e7f1ce401c7beab5db56caff7b96) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Updated axios to 1.20.0, which fixes the axios security advisories reported against 1.18.1 (including GHSA-vh66-26gq-q6x8 and GHSA-9fr6-4gfg-395g). follow-redirects in the lockfile is now 1.16.1.

## 2.6.2

### Patch Changes

- [#385](https://github.com/openfort-xyz/openfort-js/pull/385) [`12105c9`](https://github.com/openfort-xyz/openfort-js/commit/12105c95e57540417ede181ac6b292ca969aecf3) Thanks [@0xbri3t](https://github.com/0xbri3t)! - Kept the session when validating it fails on a network error, timeout or server error. Only a rejected session (401, 403, or an expired or revoked session) now logs the user out, so going offline no longer signs users out.

## 2.6.1

### Patch Changes

- [#380](https://github.com/openfort-xyz/openfort-js/pull/380) [`b1f0069`](https://github.com/openfort-xyz/openfort-js/commit/b1f0069cf968dd457050e218d4e7b285175978b0) Thanks [@jamalavedra](https://github.com/jamalavedra)! - `ListAccountsParams.order` is now typed `'asc' | 'desc'`. It previously used an enum the package did not export, so callers had no way to pass it without a type error.

- [#378](https://github.com/openfort-xyz/openfort-js/pull/378) [`90776a0`](https://github.com/openfort-xyz/openfort-js/commit/90776a0ca84133bf2b22fdce161e9a02f805af2a) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Every `OpenfortError` raised from an API response now has `statusCode`. Telemetry reads that field to skip 400 and 401, so wrong OTPs, expired tokens and key mismatches no longer reach Sentry.

## 2.6.0

### Minor Changes

- [#376](https://github.com/openfort-xyz/openfort-js/pull/376) [`1702045`](https://github.com/openfort-xyz/openfort-js/commit/17020452c02dea01e6937ab14f13c5e405b6ab58) Thanks [@n00m4d](https://github.com/n00m4d)! - First party cookies

## 2.5.0

### Minor Changes

- [#373](https://github.com/openfort-xyz/openfort-js/pull/373) [`6d0c5a7`](https://github.com/openfort-xyz/openfort-js/commit/6d0c5a7dfd245cc6ce09f44cd6e55861334a1d2e) Thanks [@joalavedra](https://github.com/joalavedra)! - Narrowed `OpenfortEvents.ON_SIGNED_MESSAGE` to the signatures it documents. The
  event was emitted from the embedded signer's `sign()`, the single chokepoint for
  all signing, so it also fired for transaction signing, user operations, session
  key registration and revocation, delegation, and authorization signing — anything
  counting the event counted far more than messages. It is now emitted only from
  the message and typed-data paths: `signMessage()`, `signTypedData()`,
  `personal_sign` and `eth_signTypedData(_v4)`.

  Submitting a transaction intent signature no longer reports one either. That path
  signed its `nextAction.hash` by calling `signMessage()` internally; it now uses a
  dedicated non-emitting method.

  Added a `type` discriminator to `SignedMessagePayload`: `'message'` for
  `personal_sign` / `signMessage()`, `'typedData'` for EIP-712. The `signature`
  field now always carries the value returned to the caller, ERC-6492-wrapped
  where applicable.

### Patch Changes

- [#369](https://github.com/openfort-xyz/openfort-js/pull/369) [`90735b4`](https://github.com/openfort-xyz/openfort-js/commit/90735b4e1c20971c735f426f3bac2c63e9025dc1) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Remove KL1 testnet (chain 3008) from the default chain RPC list

## 2.4.2

### Patch Changes

- [#367](https://github.com/openfort-xyz/openfort-js/pull/367) [`bdd1fd4`](https://github.com/openfort-xyz/openfort-js/commit/bdd1fd4d2b9e64ace6473b5b724943a47a07a668) Thanks [@n00m4d](https://github.com/n00m4d)! - Transactions v2 response values naming change

## 2.4.1

### Patch Changes

- [#365](https://github.com/openfort-xyz/openfort-js/pull/365) [`fbe3c8b`](https://github.com/openfort-xyz/openfort-js/commit/fbe3c8bdcb2c0f51338a8ce5f3654ab949b52160) Thanks [@n00m4d](https://github.com/n00m4d)! - Transactions v2 arguments naming change

## 2.4.0

### Minor Changes

- [#363](https://github.com/openfort-xyz/openfort-js/pull/363) [`70584a1`](https://github.com/openfort-xyz/openfort-js/commit/70584a191d62ba7326ce7c4d595769b951359c03) Thanks [@n00m4d](https://github.com/n00m4d)! - Transactions V2

## 2.3.0

### Minor Changes

- [#357](https://github.com/openfort-xyz/openfort-js/pull/357) [`a518488`](https://github.com/openfort-xyz/openfort-js/commit/a51848800ada415d0760d57ea1514fc2e6f3a09d) Thanks [@joalavedra](https://github.com/joalavedra)! - Added the headless onramp surface to `openfort.funding`: sessionless `methods()` discovery, `embedded.identity()`, buyer `limits()` (auth-intent and verified-phone forms), `startLimitUpgrade()`, and an `angles` capability filter on methods, quotes, and commits so clients that can only open a browser (React Native) never resolve a flow they cannot execute. Regenerated the backend client against the funding routing branch, which also removed the `subdivision` and quote `refundTo` parameters that no longer exist in the API contract.

## 2.2.1

### Patch Changes

- [#360](https://github.com/openfort-xyz/openfort-js/pull/360) [`f597b8a`](https://github.com/openfort-xyz/openfort-js/commit/f597b8a45b45e0d056ce9fc9b386364ae0b31d88) Thanks [@n00m4d](https://github.com/n00m4d)! - Load only the four `@sentry/browser` pieces the SDK uses instead of the whole namespace, so bundlers drop Replay and Feedback: the `import { Openfort }` bundle shrinks from ~239 kB to ~152 kB (brotli). Telemetry behaviour is unchanged.

## 2.2.0

### Minor Changes

- [#348](https://github.com/openfort-xyz/openfort-js/pull/348) [`59cb163`](https://github.com/openfort-xyz/openfort-js/commit/59cb1634817a166adbf14753185d3353955b7932) Thanks [@joalavedra](https://github.com/joalavedra)! - Added session-scoped onramp methods, embedded checkout helpers, the embedded-flow identity and limits reads (`funding.embedded.identity`, `funding.embedded.limits`), the wallet-pay limit helpers (`funding.walletPay.limits`, `funding.walletPay.startLimitUpgrade`), and testnet funding-chain selection. Regenerated the backend client against the current `/v2/funding` contract. Restricted `fund()` to non-interactive crypto payment methods.

  Local cross-repository verification: start the API with a disposable database, a test project with hosted card funding enabled, `COINBASE_API_URL=http://127.0.0.1:3199`, and `COINBASE_WEBHOOK_SECRET=smoke_secret`; then run `OPENFORT_PUBLISHABLE_KEY=pk_test_... COINBASE_WEBHOOK_SECRET=smoke_secret pnpm smoke:funding-onramp`.

## 2.1.0

### Minor Changes

- [#342](https://github.com/openfort-xyz/openfort-js/pull/342) [`7d86256`](https://github.com/openfort-xyz/openfort-js/commit/7d86256e2df74a8b54d81f7f9f4e69bd1d1fce53) Thanks [@n00m4d](https://github.com/n00m4d)! - Generate request ID

## 2.0.0

### Major Changes

- [#344](https://github.com/openfort-xyz/openfort-js/pull/344) [`8b51874`](https://github.com/openfort-xyz/openfort-js/commit/8b518748656a8a88002369116334dc337c7a659b) Thanks [@jamalavedra](https://github.com/jamalavedra)! - This release contains security and correctness improvements. Upgrading is
  recommended for all users.

  **Type declarations**

  `dist/index.d.ts` previously imported several modules by bare specifier, which
  do not resolve from a consumer's `node_modules`. Since `skipLibCheck` defaults
  to `true` in most projects this surfaced as types resolving to `any` rather
  than as an error — for example, `openfort.user.get()` resolved to
  `Promise<any>` instead of `Promise<User>`. Declarations now resolve correctly,
  so these types are restored. If your project relied on the loosened types, you
  may see new type errors; they reflect the intended API.

  **Breaking: internal exports removed**

  `OpenfortInternal`, `SDKConfiguration` and `SDKOverrides` were exported
  unintentionally and are no longer part of the public API. They were never
  documented or supported. If you import any of them, replace the usage with a
  supported API or open an issue describing the use case.

  **Runtime improvements**

  - Debug logging redacts sensitive fields. If you enable `debug`, values whose
    key names contain fragments such as `key`, `token`, `secret` or `share` are
    replaced before anything is written to the console.
  - Error telemetry attaches an allowlisted set of fields instead of request and
    response objects, with an additional scrubbing step before events are sent.
  - Retries are limited to idempotent requests (GET/HEAD/OPTIONS/PUT/DELETE),
    including on network errors, so operations such as signature submission are
    never repeated automatically.
  - Requests have a 30 second default timeout per attempt; transaction
    confirmation waits get a larger dedicated budget.
  - `eth_signTypedData_v4` verifies that the requested `from` address matches
    the connected account. A `domain.chainId`, when present, must name the
    connected chain; domains that omit it (per EIP-712 every domain field is
    optional) are signed as before.
  - `wallet_revokePermissions` without a `permissionContext` now fails with
    `INVALID_PARAMS` instead of returning an empty object typed as a completed
    revocation.
  - EIP-7702 authorization inputs are validated before signing, and a malformed
    signer response is rejected instead of being padded into a plausible-looking
    signature.

  **Fixed: `require()` of this package threw on `new Openfort()`**

  The CommonJS build called a dependency's module namespace object instead of its
  default export, so constructing the client from a CJS consumer failed with
  `TypeError: axiosRetry is not a function`. The build now emits the interop
  helper that unwraps the default export, and both the ESM and CJS entry points
  are loaded in CI to keep it that way.

  **New: `errors` and `types` entry points**

  `@openfort/openfort-js/errors` and `@openfort/openfort-js/types` expose the
  error classes and the shared types and enums without reaching the client. The
  root entry point initializes the global event emitter when it loads, so it
  cannot be tree-shaken; importing an error class through it pulled in signing,
  telemetry, and HTTP. Importing `OpenfortError` from `/errors` costs 433 B
  minified and brotlied, against 237 kB for the root entry point.

  ```ts
  import { OpenfortError } from "@openfort/openfort-js/errors";
  import type { User } from "@openfort/openfort-js/types";
  ```

  **Errors**

  Errors now record the SDK version, accept and forward `cause`, and expose
  `walk()` for inspecting the cause chain.

  Errors may also carry a link to the documentation page for the failure,
  readable as `error.docsUrl` and appended to `error.message`. Messages without
  such a link are unchanged. Ecosystem SDKs that publish their own documentation
  can repoint these links:

  ```ts
  import { setErrorConfig } from "@openfort/openfort-js";

  setErrorConfig({ docsBaseUrl: "https://docs.example.com/wallet" });
  ```

  `DEFAULT_DOCS_BASE_URL` is exported alongside it, so a wrapper can restore the
  default without hard-coding a copy of the URL.

  **Type-only exports are no longer runtime properties**

  Types such as `User` and `AuthResponse` were emitted as runtime properties
  bound to `undefined`. They are now erased, so they no longer appear in
  `Object.keys(require('@openfort/openfort-js'))`. Importing them as types is
  unaffected; only code that enumerated the module's runtime keys sees a
  difference.

  **Packaging**

  The published bundle is no longer minified and ships sourcemaps with the
  original TypeScript embedded, so stack traces from within the SDK are readable
  and debuggers can step into SDK frames without the package shipping `src/`.

  `typescript` is declared as an optional peer dependency (`>=5.9.3`) to state
  the oldest compiler the published declarations are tested against. Package
  managers do not install it and JavaScript consumers are unaffected.

  The shipped code targets `es2022` and relies on native class semantics for
  `instanceof` on error classes. Toolchains that downlevel classes inside
  `node_modules` (older Metro or Babel presets) will break `instanceof
OpenfortError`; exclude this package from transpilation or match the target.

## 1.6.0

### Minor Changes

- [#340](https://github.com/openfort-xyz/openfort-js/pull/340) [`d380e77`](https://github.com/openfort-xyz/openfort-js/commit/d380e775ae112b88bf132f936a3e8ac42f313697) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Drop zkSync support and align the built-in RPC endpoints with the chains Openfort supports.

  `sendCalls`, `registerSession`, and `revokeSession` no longer special-case chain ids 300 and 324 when signing the transaction's `signableHash`. Raw-hash signing (no EIP-191 prefix) is now selected solely by account type — EIP-7702 delegated accounts — which is what every supported chain needs.

  `defaultChainRpcs` now covers only the chains Openfort supports (see https://www.openfort.io/docs/configuration/chains). The endpoints for opBNB Testnet (5611), Titan (84358), Clankermon (510525), Open Loot (510530, 510531), Saakuru (7225878), Zora (7777777, 999999999), Ancient8 (888888888, 28122024), and Degen (666666666) were removed.

  Requesting a chain with no built-in endpoint now throws a `JsonRpcError` naming the chain instead of silently connecting to `http://localhost:8545`. Pass your own endpoint to keep using one of the removed chains:

  ```ts
  const provider = await openfort.embeddedWallet.getEthereumProvider({
    chains: { 7777777: "https://rpc.zora.energy" },
  });
  ```

## 1.5.3

### Patch Changes

- [#326](https://github.com/openfort-xyz/openfort-js/pull/326) [`b0f10eb`](https://github.com/openfort-xyz/openfort-js/commit/b0f10eb3f3a1c9a59ef27c37edb4ba01ecd18561) Thanks [@jamalavedra](https://github.com/jamalavedra)! - Harden iframe connection reliability: per-call RPC timeouts with typed errors (`IframeRpcTimeoutError`, `IframeConnectionDestroyedError`), a transparent one-shot handshake retry, and a new `onEmbeddedWalletConnectionLost` event with per-reason semantics (`rpc-timeout`, `handshake-timeout`, `iframe-reloaded`). Teardown no longer sends a penpal DESTROY to React Native WebView children (which permanently deafened them), the EIP-1193 provider rebuilds its signer after a connection loss instead of failing until logout, logout is bounded against a frozen iframe and flushes embed-side state even after a page reload, and mid-session embed reloads are reported exactly once (no false positives from the deprecated wire protocol's duplicate ACKs).

## 1.5.2

### Patch Changes

- [#324](https://github.com/openfort-xyz/openfort-js/pull/324) [`6296c0b`](https://github.com/openfort-xyz/openfort-js/commit/6296c0bc55b47790872d752a771dbed53120c209) Thanks [@isardmart](https://github.com/isardmart)! - Funding resource now delegates to the generated `BackendApiClients.fundingApi` instead of hand-rolling HTTP calls, so its request/response shapes track the published OpenAPI spec. Public funding types and method signatures are unchanged.

## 1.5.1

### Patch Changes

- [#322](https://github.com/openfort-xyz/openfort-js/pull/322) [`59a2bfa`](https://github.com/openfort-xyz/openfort-js/commit/59a2bfae230fcbb62e35256a74c8740b96340fa1) Thanks [@isardmart](https://github.com/isardmart)! - Remove the non-functional `cex` variant from `FundingPaymentMethodInput`. Centralized-exchange funding goes through `funding.payLink`, not `setPaymentMethod` — the `cex` payment method was always rejected by the API.

## 1.5.0

### Minor Changes

- [#314](https://github.com/openfort-xyz/openfort-js/pull/314) [`cd12242`](https://github.com/openfort-xyz/openfort-js/commit/cd12242a3530aa4141c38e71a0b0304818c1c5f5) Thanks [@isardmart](https://github.com/isardmart)! - Add the `cex` payment method to `openfort.funding`: fund a wallet via a guided withdrawal from a centralized exchange. `sessions.create`, `sessions.setPaymentMethod`, and `fund()` accept `{ type: 'cex', cex, source }`, and a settled session's `paymentMethod.cex` carries the withdrawal guidance (`exchange`, `network`, `minWithdrawal`, `requiresMemo`).

- [#312](https://github.com/openfort-xyz/openfort-js/pull/312) [`7548414`](https://github.com/openfort-xyz/openfort-js/commit/754841426fa37a664e0d3ef0b1c2f86f8eba5511) Thanks [@0xbri3t](https://github.com/0xbri3t)! - Add the `openfort.funding` namespace for cross-chain wallet deposits: create, advance, and poll deposit sessions (`sessions.create` / `setPaymentMethod` / `get` / `wait`), a one-call `fund()` helper, `payLink()`, and `chains()`. Funding request failures throw a typed `RequestError` with the status and never include the raw backend body.

## 1.4.0

### Minor Changes

- [#310](https://github.com/openfort-xyz/openfort-js/pull/310) [`f49b68e`](https://github.com/openfort-xyz/openfort-js/commit/f49b68ec2ae075c5363c23d49e4507d4cb0ae0b4) Thanks [@isardmart](https://github.com/isardmart)! - Make error telemetry resilient and opt-out. `InternalSentry.init` no longer lets the dynamic `import('@sentry/browser')` crash the host app — the import can fail to resolve in some bundlers (notably Metro / React Native), so failures are now caught and telemetry is simply skipped (queued capture calls stay unsent). Added a `disableTelemetry` flag to `OpenfortSDKConfiguration` to turn telemetry off entirely.

### Patch Changes

- [#309](https://github.com/openfort-xyz/openfort-js/pull/309) [`bf773fe`](https://github.com/openfort-xyz/openfort-js/commit/bf773feb15dff2fa57762170c387bb6854e03a3f) Thanks [@isardmart](https://github.com/isardmart)! - Surface clearer errors. The EIP-1193 `request()` now awaits the underlying call so asynchronous failures (e.g. a node rejecting `eth_sendTransaction`) are caught and wrapped as `JsonRpcError` instead of leaking the raw node response. Common messages — insufficient funds, execution reverted, nonce conflicts, gas errors — are normalized to short, readable text (unknown messages pass through unchanged). The "Storage is not accessible" error now explains the likely cause (e.g. an unsigned React Native build can't use the keychain).

- [#307](https://github.com/openfort-xyz/openfort-js/pull/307) [`5a46a94`](https://github.com/openfort-xyz/openfort-js/commit/5a46a94d6b83bde29435462dd32ecf85a3fd9ac7) Thanks [@isardmart](https://github.com/isardmart)! - `personal_sign` now accepts plain UTF-8 messages (e.g. SIWE / EIP-4361 sign-in), not only hex-encoded ones — matching MetaMask/ethers/viem. Hex input produces the identical EIP-191 hash (no regression); plain strings that were previously run through `hexToString` and mangled now produce a valid signature.

## 1.3.9

### Patch Changes

- [#305](https://github.com/openfort-xyz/openfort-js/pull/305) [`2b2f940`](https://github.com/openfort-xyz/openfort-js/commit/2b2f9407cfad3ad185dd2c5acf39d722b72cf5f7) Thanks [@isardmart](https://github.com/isardmart)! - fixed strict origin referer policy

## 1.3.8

### Patch Changes

- [#302](https://github.com/openfort-xyz/openfort-js/pull/302) [`e797c1e`](https://github.com/openfort-xyz/openfort-js/commit/e797c1e7b3b97de82d6cb00a2f813544804b64a3) Thanks [@isardmart](https://github.com/isardmart)! - Surface a penpal handshake `CONNECTION_TIMEOUT` as a typed `IframeHandshakeTimeoutError` instead of the native-app "configure your origin" copy, which misled web embeds whose origin was correctly configured (Sentry OPENFORT-JS-D0). The original PenpalError is preserved as `cause`; non-timeout handshake failures keep the existing hint.

- [#301](https://github.com/openfort-xyz/openfort-js/pull/301) [`f1688ab`](https://github.com/openfort-xyz/openfort-js/commit/f1688abcc914c1b13b49128c53ab9261822badd0) Thanks [@condor-openfort](https://github.com/apps/condor-openfort)! - chore(observability): tag Sentry events with sdk.name + sdk.version and set release from package.json

## 1.3.7

### Patch Changes

- [#296](https://github.com/openfort-xyz/openfort-js/pull/296) [`a658717`](https://github.com/openfort-xyz/openfort-js/commit/a6587173a04bbd61f29fb01e286ff14a486dac26) Thanks [@isardmart](https://github.com/isardmart)! - Bound iframe `sign()` against a frozen signer: 90s timeout (self-healing on retry), empty-signature guard, and a destroy-race checkpoint; exports `IframeSignTimeoutError` and `IframeSignEmptyResponseError`

## 1.3.6

### Patch Changes

- [#291](https://github.com/openfort-xyz/openfort-js/pull/291) [`1eddeb2`](https://github.com/openfort-xyz/openfort-js/commit/1eddeb2074bf69542bdd986ab93bdf903bb5f2ae) Thanks [@condor-openfort](https://github.com/apps/condor-openfort)! - Fix iframe destroy race: guard against half-initialized client and stop surfacing misleading "configure your origin" error during teardown races.

  `ReactNativeMessenger`'s public methods were declared with ES6 method shorthand. When `penpal`'s `connect()` captured `messenger.destroy` as a bare function reference and later invoked it via `connectionDestroyedHandler()`, `this` was `undefined` and the call threw `TypeError: Cannot read property 'isInitialized' of undefined` (Sentry OPENFORT-JS-HD, 76 events / 8 users on RN/iOS clients). `IframeManager.doInitialize()`'s generic catch wrapped that `TypeError` in the misleading "Failed to establish iFrame connection / configure your origin in the dashboard" copy, leading customers to suspect their dashboard origin config when the real cause was a teardown race.

  This change:

  - converts the 8 public methods on `ReactNativeMessenger` (`initialize`, `sendMessage`, `addMessageHandler`, `removeMessageHandler`, `handleMessage`, `setupMessagePort`, `destroy`, `reset`) to arrow-function class fields so `this` survives bare capture — matching `WindowMessenger`;
  - makes `IframeManager.destroy()` idempotent and adds a `private isDestroyed` flag; `initialize()` and `doInitialize()` observe the flag at entry and between awaits;
  - introduces `SessionEndedBeforeSetupError` ("Wallet session ended before setup completed."), thrown only on the teardown-race path. The original "configure your origin" hint is **preserved** for genuine handshake failures.

## 1.3.5

### Patch Changes

- [#289](https://github.com/openfort-xyz/openfort-js/pull/289) [`7a86df7`](https://github.com/openfort-xyz/openfort-js/commit/7a86df77e5741c44211e70b532a0d63799dc3537) Thanks [@isardmart](https://github.com/isardmart)! - fix(evm): correct EIP-7702 delegated-account handling to prevent AA24 signature errors — re-authorize when the EOA is delegated to a different implementation, and sign the raw v0.8 hash for all delegated accounts (CaliburV9 and others, not only Calibur)

## 1.3.4

### Patch Changes

- [#280](https://github.com/openfort-xyz/openfort-js/pull/280) [`b0c733b`](https://github.com/openfort-xyz/openfort-js/commit/b0c733b097729f8bd42464dfa4d5356aa686e28c) Thanks [@n00m4d](https://github.com/n00m4d)! - Import wallet feature

## 1.3.3

### Patch Changes

- [#267](https://github.com/openfort-xyz/openfort-js/pull/267) [`593299c`](https://github.com/openfort-xyz/openfort-js/commit/593299c438caf68d45de912087f2e13288ee769b) Thanks [@jamalavedra](https://github.com/jamalavedra)! - chore(deps): semver-safe bump of dev and runtime dependencies

  - @sentry/browser, @sentry/core: 9.15 → 9.47
  - typescript: 5.8 → 5.9
  - biome: 2.2 → 2.4
  - vitest: 2.1.8 → 2.1.9
  - @rollup/plugin-\* and rollup: pinned to current latest within ranges
  - knip, publint, playwright, changesets: minor bumps

## 1.3.2

### Patch Changes

- [#264](https://github.com/openfort-xyz/openfort-js/pull/264) [`0484796`](https://github.com/openfort-xyz/openfort-js/commit/04847961467f2e7c77855a501b2424d8189b0c07) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update deps

## 1.3.1

### Patch Changes

- [#248](https://github.com/openfort-xyz/openfort-js/pull/248) [`176a74e`](https://github.com/openfort-xyz/openfort-js/commit/176a74e597ac43150dd56f8995ade94891cfbd3b) Thanks [@isardmart](https://github.com/isardmart)! - Rename policyId to feeSponsorshipId and fix RPC provider for custom chains and fixed auht sample mail login error

## 1.3.0

### Minor Changes

- [#251](https://github.com/openfort-xyz/openfort-js/pull/251) [`5ae40a2`](https://github.com/openfort-xyz/openfort-js/commit/5ae40a2d86f9249d5201c87301983aaee871905c) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update naming from policyId to feeSponsorshipId and fix RPC for customc hains

## 1.2.1

### Patch Changes

- [#242](https://github.com/openfort-xyz/openfort-js/pull/242) [`87b2f0f`](https://github.com/openfort-xyz/openfort-js/commit/87b2f0fb2a53c5be02fc2febe60f0e9594c495d8) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update deps

## 1.2.0

### Minor Changes

- [#239](https://github.com/openfort-xyz/openfort-js/pull/239) [`8fcdba6`](https://github.com/openfort-xyz/openfort-js/commit/8fcdba6c961c06a2b614640e13d6298f7d6cd18a) Thanks [@n00m4d](https://github.com/n00m4d)! - Drop hardcoded smart account list

## 1.1.7

### Patch Changes

- [#235](https://github.com/openfort-xyz/openfort-js/pull/235) [`cf1f6d2`](https://github.com/openfort-xyz/openfort-js/commit/cf1f6d22edd5fe70657ffac6df515496d586b1c4) Thanks [@jamalavedra](https://github.com/jamalavedra)! - improve base64 compat

## 1.1.6

### Patch Changes

- [#232](https://github.com/openfort-xyz/openfort-js/pull/232) [`9a1e1d9`](https://github.com/openfort-xyz/openfort-js/commit/9a1e1d9372c13a20f97d3d6fa14dd7fb89cec1af) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update passkey iframe

## 1.1.5

### Patch Changes

- [#224](https://github.com/openfort-xyz/openfort-js/pull/224) [`8f033cb`](https://github.com/openfort-xyz/openfort-js/commit/8f033cb69daaa3048e1be88f27b0b1e9779da047) Thanks [@isardmart](https://github.com/isardmart)! - add passkey errors typed

## 1.1.4

### Patch Changes

- [#226](https://github.com/openfort-xyz/openfort-js/pull/226) [`325404f`](https://github.com/openfort-xyz/openfort-js/commit/325404fa5cfbf8be9af2ee60f70a7d964ad1bcb3) Thanks [@n00m4d](https://github.com/n00m4d)! - Delete user value from accounts respone

## 1.1.3

### Patch Changes

- [#220](https://github.com/openfort-xyz/openfort-js/pull/220) [`d8965b5`](https://github.com/openfort-xyz/openfort-js/commit/d8965b57707d23adbdab51d58e93a840de9392b2) Thanks [@n00m4d](https://github.com/n00m4d)! - Update generated API client

## 1.1.2

### Patch Changes

- [#221](https://github.com/openfort-xyz/openfort-js/pull/221) [`e1cf5a8`](https://github.com/openfort-xyz/openfort-js/commit/e1cf5a8bd0aaebf8ec346feb265be742c08a45b7) Thanks [@jamalavedra](https://github.com/jamalavedra)! - fix third party auth headers

## 1.1.1

### Patch Changes

- [#217](https://github.com/openfort-xyz/openfort-js/pull/217) [`7f02c50`](https://github.com/openfort-xyz/openfort-js/commit/7f02c50f90f2dc5878588b242a0a8a912e6a4f93) Thanks [@jamalavedra](https://github.com/jamalavedra)! - fix document logout rn

## 1.1.0

### Minor Changes

- [#213](https://github.com/openfort-xyz/openfort-js/pull/213) [`25516c0`](https://github.com/openfort-xyz/openfort-js/commit/25516c055cd8595380038bacfdb88e9d5de1573b) Thanks [@jamalavedra](https://github.com/jamalavedra)! - change sdk methods for wallet auth

## 1.0.6

### Patch Changes

- [#211](https://github.com/openfort-xyz/openfort-js/pull/211) [`46dd383`](https://github.com/openfort-xyz/openfort-js/commit/46dd3835bff4a8f2872b5d4dbb5816d31725e7be) Thanks [@n00m4d](https://github.com/n00m4d)! - fix url auth methods

## 1.0.5

### Patch Changes

- [#209](https://github.com/openfort-xyz/openfort-js/pull/209) [`5d4e9a8`](https://github.com/openfort-xyz/openfort-js/commit/5d4e9a81751c66184fee7ddf9ee30b8a1f7405aa) Thanks [@n00m4d](https://github.com/n00m4d)! - Update generated API client

## 1.0.4

### Patch Changes

- [#197](https://github.com/openfort-xyz/openfort-js/pull/197) [`e263169`](https://github.com/openfort-xyz/openfort-js/commit/e263169408eb9423ce2e54a9fbfda876358dfa84) Thanks [@n00m4d](https://github.com/n00m4d)! - Update generated API client structure

## 1.0.3

### Patch Changes

- [#206](https://github.com/openfort-xyz/openfort-js/pull/206) [`c203b97`](https://github.com/openfort-xyz/openfort-js/commit/c203b975ef5ca0a2d1e50155bfc3b9988213b2e2) Thanks [@jamalavedra](https://github.com/jamalavedra)! - improve error handling and session validation

## 1.0.2

### Patch Changes

- [#201](https://github.com/openfort-xyz/openfort-js/pull/201) [`5699e73`](https://github.com/openfort-xyz/openfort-js/commit/5699e7360f2b5594bb6e586accbe528876760c31) Thanks [@jamalavedra](https://github.com/jamalavedra)! - remove list user accounts

## 1.0.1

### Patch Changes

- [#198](https://github.com/openfort-xyz/openfort-js/pull/198) [`7b0eb7a`](https://github.com/openfort-xyz/openfort-js/commit/7b0eb7a1f0b880ac43ef6305836453893ffba078) Thanks [@jamalavedra](https://github.com/jamalavedra)! - fix verify email type

## 1.0.0

### Major Changes

- [#160](https://github.com/openfort-xyz/openfort-js/pull/160) [`dc8c0c2`](https://github.com/openfort-xyz/openfort-js/commit/dc8c0c2da920bfe4d157d22264140b999d95bcf2) Thanks [@n00m4d](https://github.com/n00m4d)! - V2 authentication

## 0.10.39

### Patch Changes

- [#192](https://github.com/openfort-xyz/openfort-js/pull/192) [`26927e6`](https://github.com/openfort-xyz/openfort-js/commit/26927e6c5a75fc096809c91c5b26c363f63db416) Thanks [@jamalavedra](https://github.com/jamalavedra)! - error propagation init

## 0.10.38

### Patch Changes

- [#190](https://github.com/openfort-xyz/openfort-js/pull/190) [`10891fa`](https://github.com/openfort-xyz/openfort-js/commit/10891fa22f9d3c4f2d9484c3838f8803f148d126) Thanks [@jamalavedra](https://github.com/jamalavedra)! - isolated storage by key

## 0.10.37

### Patch Changes

- [#188](https://github.com/openfort-xyz/openfort-js/pull/188) [`c4456f4`](https://github.com/openfort-xyz/openfort-js/commit/c4456f44b1d5bd232ddc97bd7976f5a3edbea27b) Thanks [@jamalavedra](https://github.com/jamalavedra)! - fix wallet_getAssets

## 0.10.36

### Patch Changes

- [#182](https://github.com/openfort-xyz/openfort-js/pull/182) [`abbcc97`](https://github.com/openfort-xyz/openfort-js/commit/abbcc97e062e3794cf4a3d0c4107d7ae09c85587) Thanks [@jamalavedra](https://github.com/jamalavedra)! - chore: release

## 0.10.35

### Patch Changes

- [#179](https://github.com/openfort-xyz/openfort-js/pull/179) [`5d54c7a`](https://github.com/openfort-xyz/openfort-js/commit/5d54c7afd15ffef9a4a464175cc552fa07368f9e) Thanks [@martimayoral](https://github.com/martimayoral)! - Add support for delegated accounts and fix account implementation enum for EIP-7702 compatibility

- [#177](https://github.com/openfort-xyz/openfort-js/pull/177) [`10a8e8c`](https://github.com/openfort-xyz/openfort-js/commit/10a8e8c97bbb358320b4d84e28a3cfc956c320b4) Thanks [@martimayoral](https://github.com/martimayoral)! - fix vulnerability in glob package

## 0.10.34

### Patch Changes

- [#167](https://github.com/openfort-xyz/openfort-js/pull/167) [`18d5b53`](https://github.com/openfort-xyz/openfort-js/commit/18d5b530022ee72fb2a51f21d4c78ea09d1ddd4f) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update better-auth tp

## 0.10.33

### Patch Changes

- [#165](https://github.com/openfort-xyz/openfort-js/pull/165) [`49f07f1`](https://github.com/openfort-xyz/openfort-js/commit/49f07f147596bc7b0334179dc333ee55e16e80dd) Thanks [@jamalavedra](https://github.com/jamalavedra)! - new wallet_getAssets and improve flush on 401

## 0.10.32

### Patch Changes

- [#163](https://github.com/openfort-xyz/openfort-js/pull/163) [`9875151`](https://github.com/openfort-xyz/openfort-js/commit/987515111caaf2c411bdf5347480e8b66fe1c94c) Thanks [@martimayoral](https://github.com/martimayoral)! - fix revoke permissions policy

## 0.10.31

### Patch Changes

- [#158](https://github.com/openfort-xyz/openfort-js/pull/158) [`7265f03`](https://github.com/openfort-xyz/openfort-js/commit/7265f03588b3532498908fb87ae6d4fc6626fcd3) Thanks [@martimayoral](https://github.com/martimayoral)! - distinct logs between shield and sdk

## 0.10.30

### Patch Changes

- [#156](https://github.com/openfort-xyz/openfort-js/pull/156) [`d21ba5e`](https://github.com/openfort-xyz/openfort-js/commit/d21ba5e27ecaa2291658afe2a9c356290b5787a5) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update iframe to use native app identifier

## 0.10.29

### Patch Changes

- [#146](https://github.com/openfort-xyz/openfort-js/pull/146) [`d5aafca`](https://github.com/openfort-xyz/openfort-js/commit/d5aafcac6a07dce7981af01dd41227bb52177eb0) Thanks [@martimayoral](https://github.com/martimayoral)! - fix linting

## 0.10.28

### Patch Changes

- [#144](https://github.com/openfort-xyz/openfort-js/pull/144) [`6e3d002`](https://github.com/openfort-xyz/openfort-js/commit/6e3d002ae12d6ccddfc282e97fb56daf87dd378b) Thanks [@jamalavedra](https://github.com/jamalavedra)! - native app identifier

## 0.10.27

### Patch Changes

- [#141](https://github.com/openfort-xyz/openfort-js/pull/141) [`cf616a9`](https://github.com/openfort-xyz/openfort-js/commit/cf616a92c6ffbd0d9f1d62996918f48955ce7bcd) Thanks [@jamalavedra](https://github.com/jamalavedra)! - fix race condition in token reset

## 0.10.26

### Patch Changes

- [#138](https://github.com/openfort-xyz/openfort-js/pull/138) [`45a0e41`](https://github.com/openfort-xyz/openfort-js/commit/45a0e41b94e84a38a9e03463f560826f60590fa1) Thanks [@jamalavedra](https://github.com/jamalavedra)! - simplify events, trigger on any sign payload

## 0.10.25

### Patch Changes

- [#136](https://github.com/openfort-xyz/openfort-js/pull/136) [`7d755b9`](https://github.com/openfort-xyz/openfort-js/commit/7d755b95d39daa2414de62594fcc4ab2cf372205) Thanks [@jamalavedra](https://github.com/jamalavedra)! - events for openfortjs

## 0.10.24

### Patch Changes

- [#134](https://github.com/openfort-xyz/openfort-js/pull/134) [`3a96fc0`](https://github.com/openfort-xyz/openfort-js/commit/3a96fc00e2c652587bb033130d8d198195f89e2d) Thanks [@jamalavedra](https://github.com/jamalavedra)! - eoa transaction support

- [#130](https://github.com/openfort-xyz/openfort-js/pull/130) [`4cb6fb8`](https://github.com/openfort-xyz/openfort-js/commit/4cb6fb8b6d31e6e3dec872aae4459907b9b583aa) Thanks [@Huguet57](https://github.com/Huguet57)! - fix sendCalls

## 0.10.23

### Patch Changes

- [#131](https://github.com/openfort-xyz/openfort-js/pull/131) [`79497fd`](https://github.com/openfort-xyz/openfort-js/commit/79497fd0d7e68e1884cdfe15050b0e9431dc29e8) Thanks [@jamalavedra](https://github.com/jamalavedra)! - update sentry logs and remove unused

- [#127](https://github.com/openfort-xyz/openfort-js/pull/127) [`39dc10a`](https://github.com/openfort-xyz/openfort-js/commit/39dc10a5384c4296d7c7563df2e1a13620eca0ff) Thanks [@jamalavedra](https://github.com/jamalavedra)! - decrease sentry errors

## [0.10.22] - 2025-10-09

### Chore

- update package manager and linter

## [0.10.21] - 2025-09-30

### Chore

- change message on the OTP rate limit error on the sample

## [0.10.20] - 2025-09-30

### Feat

- update sample to support Shield projects with 2FA enabled

## [0.10.19] - 2025-09-25

### Fix

- configure embedded wallet with different chainId does switch chain

## [0.10.18] - 2025-09-14

### Feat

- update recovery method to passkey

## [0.10.17] - 2025-09-10

### Feat

- improve session key validation

## [0.10.16] - 2025-09-09

### Feat

- new iframe error handling

## [0.10.15] - 2025-09-08

### Fix

- configuration with passkeys

## [0.10.14] - 2025-09-08

### Fix

- Fix import human-id dependency

## [0.10.13] - 2025-09-06

### Fix

- simplify passkey

## [0.10.12] - 2025-09-05

### Fix

- rm automatic passkey id and name assignment

## [0.10.11] - 2025-09-05

### Feat

- Passkey default rid and rdname

## [0.10.10] - 2025-09-05

### Feat

- Passkey shield protection

## [0.10.9] - 2025-09-05

### Feat

- Send more information for set recovery method on the iFrame

## [0.10.8] - 2025-09-03

### Feat

- Wallet returns recovery method

## [0.10.7] - 2025-09-03

### Fix

- Change account selecting during configure. Now it selects accounts by chain id if it's present

## [0.10.6] - 2025-09-03

### Feat

- Remove token refreshed event and related code

## [0.10.5] - 2025-08-29

### Feat

- Change API methods which configure method calls. Now it calls V2 methods
- Dropped configuration attempts after "not configured" error from the iFrame

## [0.10.4] - 2025-08-29

### Feat

- Export type ThirdPartyAuthConfiguration

## [0.10.3] - 2025-08-29

### Feat

- Update third party auth getToken

## [0.10.2] - 2025-08-29

### Feat

- change arguments for sign and export iFrame methods, make configuration mandatory

## [0.10.1] - 2025-08-26

### Feat

- avoid redundant auth

## [0.10.0] - 2025-08-25

### Feat

- Authenticate third party has moved to callback function in constructor

## [0.9.12] - 2025-08-14

### Fix

- Solana sample

### Feat

- sign method uses chain type from the local storage

## [0.9.8] - 2025-08-14

### Feat

- Improve logout handling

## [0.9.8] - 2025-08-13

### Fix

- Missing encryption session account creation

## [0.9.7] - 2025-08-12

### Fix

- Missing deps

## [0.9.6] - 2025-08-05

### Feat

- Add support for create and recover embedded signer
- Fix personal_sign for smart account
- Fix timeout with iframe when doing getEthereumProvider
- Support signature verifications for un-deployed accounts

## [0.9.5] - 2025-07-30

### Fix

- Third party auth logout

## [0.9.4] - 2025-07-30

### Feat

- improved react native support
- removed unused storage dependencies
- updated LTD from .xyz to .io

## [0.9.3] - 2025-07-04

### Chore

- clean up solana accounts and sample

## [0.9.2] - 2025-07-02

### Fix

- remove redundant signer chain

## [0.9.1] - 2025-07-02

### Fix

- increase time to wait for iframe to load

## [0.9.0] - 2025-07-01

### Feat

- Provide crypto digest implementation
- provide storage implementation
- namespace based structure
- request retrial on network error
- more robust iframe communication

## [0.8.44] - 2025-05-21

### Feat

- Edit RPCs

## [0.8.43] - 2025-05-21

### Chore

- update uuid generation
- iframe origin

## [0.8.42] - 2025-05-14

### Chore

- Export more auth types

## [0.8.41] - 2025-05-12

### Feat

- error monitoring
- non node apps update global
- event url origin comparison

## [0.8.40] - 2025-05-07

### Feat

- improve login response

## [0.8.39] - 2025-05-06

### Fix

- google and apple native login

## [0.8.36] - 2025-04-02

### Fix

- eip 1193 provider sign message

## [0.8.35] - 2025-04-01

### Chore

- update auth methods

## [0.8.34] - 2025-04-01

### Chore

- update openapi code generation

## [0.8.33] - 2025-03-31

### Fix

- validate credentials for non browser apps

## [0.8.32] - 2025-03-21

### Feat

- reduce size SDK

## [0.8.31] - 2025-03-12

### Fix

- error handling eth_sendTransaction

## [0.8.30] - 2025-03-10

### Feat

- tree shacking for better bundle size

## [0.8.29] - 2025-03-10

### Feat

- improve error handling

## [0.8.28] - 2025-02-25

### Feat

- add eth_estimateGas to EVMProvider

## [0.8.27] - 2025-02-19

### Feat

- error handling improvements in EIP-1193

## [0.8.25] - 2025-02-07

### Feat

- logout on revoke

## [0.8.24] - 2025-02-07

### Fix

- Revoke session

## [0.8.23] - 2025-02-07

### Feat

- return client type and connector type

## [0.8.22] - 2025-02-06

### Fix

- switch chain
- wrong password for recovery types

## [0.8.15] - 2024-12-31

### Feat

- Support for platforms not using crypto
- Support for ownerAddress returned on getAccount

## [0.8.13] - 2024-11-26

### Feat

- Add support for ERC-7715 and EIP-5792
- Add new zkSync smart accounts

## [0.8.12] - 2024-10-31

### Added

- Link Third Party Auth Provider

## [0.8.11] - 2024-10-23

### Added

- Support for new chains

## [0.8.10] - 2024-09-27

### Added

- Telegram Mini App auth provider

## [0.8.9] - 2024-09-27

### Added

- Telegram auth provider

## [0.8.8] - 2024-09-27

### Add

- Update reference

## [0.8.7] - 2024-08-12

### Add

- Set recovery method for embedded signer

## [0.8.6] - 2024-07-29

### Fix

- Singleton iframe Manager

## [0.8.5] - 2024-07-29

### Fix

- Fix error handling for ecosystems

## [0.8.4] - 2024-07-26

### Fix

- Update authentication without signout

## [0.8.3] - 2024-07-26

### Feat

- Add getAccount method

## [0.8.2] - 2024-07-25

### Fix

- Remove redundant auth delete

## [0.8.1] - 2024-07-24

### Fix

- Player mismatch on login logs out the current player

## [0.7.26] - 2024-07-19

### Added

- et_accounts also initializes the address and signer

## [0.7.25] - 2024-07-19

### Added

- Allow for getEthereumProvider without configured embedded signer

## [0.7.24] - 2024-07-19

### Added

- Pass player id through configure request

## [0.7.23] - 2024-07-19

### Fixed

- Rollback to previous version

## [0.7.22] - 2024-07-18

### Updated

- Do not cache device id

## [0.7.21] - 2024-07-18

### Fixed

- Handle missing project entropy

## [0.7.20] - 2024-07-18

### Fixed

- AccountType to shieldAuthType type mismatch

## [0.7.19] - 2024-07-16

### Fixed

- Handle export private key response

## [0.7.18] - 2024-07-16

### Fixed

- Encrypt session support

## [0.7.17] - 2024-07-15

### Added

- Added encryption session support
- Export private key
- Flush signer when missing recovery password

## [0.7.16] - 2024-07-15

### Fix

- Refresh token when using third party auth

## [0.7.15] - 2024-07-05

### Added

- Openfort ecosystems support

## [0.7.14] - 2024-07-03

### Added

- Update internal openapi code generation

## [0.7.13] - 2024-06-25

### Fixed

- Missing Token Type and Auth Provider on Shield Authentication

## [0.7.12] - 2024-06-21

### Added

- Support for Discord and Epic Games OAuth

## [0.7.11] - 2024-06-20

### Fix

- Fix refresh token when using openfort auth

## [0.7.10] - 2024-06-20

### Fix

- Fix SDK configuration

## [0.7.9] - 2024-06-20

### Fix

- Fix Shield authentication

## [0.7.8] - 2024-06-11

### Added

- Add new linking/unlink methods

## [0.7.7] - 2024-06-04

### Added

- Add new linking methods

## [0.7.6] - 2024-06-01

### Added

- Verified email support and update reference

## [0.7.5] - 2024-05-31

### Added

- Support for password reset and email verification
- Auth sample

## [0.7.4] - 2024-05-31

### Added

- Facebook login support

## [0.7.3] - 2024-05-31

### Added

- Add export of EIP-1193 provider

## [0.7.2] - 2024-05-31

### Added

- Add new authentication endpoints with openfort

## [0.7.1] - 2024-05-29

### Fix

- Add missing rollup configuration for the SDK with openapi code generation

## [0.7.0] - 2024-05-28

### Feat

- Automatic code generation from openapi spec
- Changed the way the SDK is initialized
- More consistent error handling
- User entropy and automatic recovery using same method
