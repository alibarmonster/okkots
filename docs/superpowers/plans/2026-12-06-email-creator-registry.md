# Email accounts and on-chain username registry: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the X/Twitch identity model with email-only Privy accounts (embedded wallet for everyone) and a new on-chain `OkkotsNames` username registry that gift pages, the indexer, the gasless relayer routes, the faucet and the claim route all read.

**Architecture:** A new ownerless contract `OkkotsNames` maps `username → owner wallet` (one each way) with EIP-712 relayed registration and profile updates; Envio indexes it as a `Creator` entity next to the escrow. Next.js API routes verify the Privy access token server-side, check on-chain ownership, and relay every transaction from `RELAYER_PK` (registration, profile, faucet mint, gasless gifts, claims), so no user ever needs ETH. The client session becomes `{ wallet, username? }` and signs EIP-712 payloads with the Privy embedded wallet; signed-out viewers pay through an injected wallet (QR / deep link into MetaMask or Coinbase Wallet) with the same gasless permit route.

**Tech Stack:** Solidity 0.8.24 + Foundry (OpenZeppelin 5.1 `EIP712`, `ECDSA`, `Nonces`), Envio HyperIndex 3.17.1 (Hasura), Next.js 15 + React 19, `@privy-io/react-auth` 3.52 / `@privy-io/server-auth` 1.32, viem 2, vitest 3, `react-qr-code` (new).

**Spec:** `docs/superpowers/specs/2026-12-06-email-creator-registry-design.md` (read it with this plan).

## Global Constraints

- Work in `/home/alibar/Projects/alibar-side-project/okkots-registry` on branch `feat/email-creator-registry`. Never read, print or edit any `.env` file. Subagents never broadcast to Base Sepolia, never run `scripts/deploy-*.sh`, `DeployTestnet`, or `sync-deployment.mjs` against the real `deployments/base-sepolia.json`; those are operator checkpoints.
- Chain: Base Sepolia, chain id `84532`. Escrow `0xa5ED6FfB2AE590368D2B0bEF6560a83066A3CC0F`, AAPLt `0x132E7Db4957174270A4f6f3201cB5857B085970A`, mockUSDC `0xddBEDD17760745C709085F97d3F3240531AD187a` (6 decimals, permissionless `mint(address,uint256)`), mock swap router `0xf0fB7d5D29D8c9adA8fcC997C1BD62768A8A1940`, trusted signer = relayer = deployer `0xd0589Ed7E32C045eD599A92b00057A096b96935a`.
- Handle hashing stays `handleHash("okkots", username)` = `keccak256(abi.encode("okkots", username))`. Pinned value: `handleHash("okkots","alice") = 0xfe86df8d5bdf6d1b5f0fdbda1b316ee0723649ac322c58f0bef91b73b2c9249b`.
- Username rules (contract and frontend identical): 3–20 bytes, `[a-z0-9_]` only (uppercase rejected on-chain; the frontend lowercases input first). Reserved: `dashboard`, `claim`, `overlay`, `receipt`, `api`, `gift`, `admin`, `okkots`, `_next`. Display name ≤ 48 bytes, bio ≤ 160 bytes, both may be empty.
- `OkkotsNames` EIP-712 domain: name `"OkkotsNames"`, version `"1"`. Typehash strings, verbatim:
  - `Register(string name,address owner,string displayName,string bio,uint256 nonce,uint256 deadline)`
  - `SetProfile(string name,string displayName,string bio,uint256 nonce,uint256 deadline)`
- Faucet: `50_000_000n` raw mockUSDC (= $50), once per Privy user, flag key `okkotsFaucet` in Privy custom metadata, set before minting and cleared if the mint fails.
- Relayer floor: every relayer-funded route answers 503 when the relayer's balance is below `5_000_000_000_000_000n` wei (0.005 ETH).
- Privy config: `loginMethods: ["email"]`, `embeddedWallets: { ethereum: { createOnLogin: "all-users" }, showWalletUIs: false }`. Only `app/providers.tsx` and `lib/session.ts` import `@privy-io/react-auth`; server code uses `@privy-io/server-auth` (lazy `await import`, as `app/api/claim/route.ts` does today).
- Tests: contracts `cd contracts && forge test`; backend `cd backend && bun run config && bun run codegen && bun run test && bun run lint`; frontend `cd frontend && npx vitest run` and `npx tsc --noEmit 2>&1 | grep -c "error TS"`, which is 7 at baseline (1 in `test/claim-page.test.tsx`, 2 in `test/gift-form.test.tsx`, 4 in `test/pot-claim.test.tsx`) and must never go above the baseline. It can drop when Task 16 deletes `test/gift-form.test.tsx`.
- Commits: conventional (`feat(contracts): …`, `feat(indexer): …`, `feat(web): …`, `fix(web): …`, `chore: …`), no `Co-Authored-By` or "Generated with" trailers.
- Address casing: Envio stores event addresses checksummed; every indexer query filtering on an address passes `getAddress(addr)`.

## Review Focus

1. **A request with no access token while Privy is configured.** Today `/api/claim` falls back to the unverified dev path whenever no `Authorization` header is sent, even in production, so anyone could get a voucher by posting a handle. Expected: 401 whenever `NEXT_PUBLIC_PRIVY_APP_ID` is set. Pinned by Task 8's `"refuses the dev path when privy is configured"` test.
2. **An injected wallet on the wrong chain.** MetaMask rejects `eth_signTypedData_v4` when the domain's `chainId` differs from the active chain, so a signed-out viewer on mainnet would just see an opaque error. Expected: the page switches (or adds) Base Sepolia first. Pinned by Task 11's `ensureInjectedChain` tests.
3. **The indexer lags right after registration.** A creator who just registered, or a viewer opening their fresh `/username` link, must not see "not found" because Envio hasn't caught up yet. Expected: an indexer miss falls back to the on-chain read. Pinned by Task 4's `lookupCreator` / `lookupUsername` fallback tests.
4. **The embedded wallet doesn't exist yet when login completes.** With `createOnLogin: "all-users"`, the wallet appears a moment after `onComplete`. Expected: the session counts as signed in (no self-heal logout), the UI says it's setting up, and the first-sign-in faucet call waits for the wallet. Pinned by Task 10's session tests.
5. **The faucet fails halfway, or is hit twice at once.** Expected: if the mint fails or reverts, the flag is cleared so the user can retry. A low-gas 503 never sets the flag, and a second call while the first is in flight gets 409. Pinned by Task 7's route tests.

---

## File structure

**Contracts**
- Create `contracts/src/OkkotsNames.sol`: the registry.
- Create `contracts/test/OkkotsNames.t.sol`: its Foundry suite.
- Create `contracts/script/DeployNames.s.sol`: deploys only `OkkotsNames` and merges `names`/`namesStartBlock` into an existing deployment sheet.
- Modify `contracts/script/DeployTestnet.s.sol`: a full-stack redeploy also deploys `OkkotsNames`.

**Scripts / config**
- Create `scripts/deploy-names.sh`: the operator wrapper.
- Modify `scripts/sync-deployment.mjs`: carries `names` into the frontend sheet, `.env` and the Envio chain block.
- Modify `scripts/check-testnet.sh`: names checks.
- Modify `.env.example`, `frontend/.env.example`.

**Indexer**
- Modify `backend/config.template.yaml`, `backend/schema.graphql`, `backend/src/EventHandlers.ts`, `backend/scripts/write-config.ts`, `backend/test/schema.test.ts`.
- Create `backend/src/handlers/Names.ts` and `backend/test/names.test.ts`.

**Frontend libs**
- Create `frontend/lib/account.ts`: Privy linked-accounts → `{ wallet?, email? }`, shared by client and server.
- Create `frontend/lib/typed-data.ts`: the JSON-safe EIP-712 payload type and builder, shared by the Privy and injected signers.
- Create `frontend/lib/names.ts`: OkkotsNames ABI, typed data, reads, and `lookupCreator` / `lookupUsername`.
- Create `frontend/lib/faucet.ts`: constants, the client `requestFaucet`, and the balances-changed event.
- Create `frontend/lib/balances.ts`: mockUSDC and stock balance reads, and the low-balance error.
- Create `frontend/lib/injected.ts`: injected-wallet chain switch and typed-data signer.
- Create `frontend/lib/gasless-gift.ts`: the permit + SwapGiftAuth signing and the `/api/gift` POST, extracted from `GiftForm`.
- Create `frontend/lib/deeplinks.ts`: MetaMask / Coinbase Wallet dapp links.
- Create `frontend/lib/server/relayer.ts`, `frontend/lib/server/privy-account.ts`, `frontend/lib/server/ownership.ts`.
- Modify `frontend/lib/chain.ts`, `lib/registry.ts`, `lib/session.ts`, `lib/voucher.ts`, `lib/escrow.ts`, `lib/routing/sign-in.ts`.

**Routes**
- Create `frontend/app/api/register/route.ts`, `app/api/profile/route.ts`, `app/api/faucet/route.ts`, `app/api/wishlist/route.ts`.
- Modify `app/api/claim/route.ts` and `app/api/gift/route.ts`.

**UI**
- Modify `app/providers.tsx`, `components/landing/site-header.tsx`, `components/landing/start-gift-form.tsx`, `components/CreatorGiftPage.tsx`, `components/CreatorGiftWidget.tsx`, `components/ui/gift-widget/gift-widget.tsx`, `app/dashboard/page.tsx`, `components/dashboard/StudioShell.tsx`, `components/dashboard/PositionsSection.tsx`, `app/claim/[giftId]/page.tsx`, `app/claim/pot/[potId]/page.tsx`, `app/overlay/[platform]/[handle]/page.tsx`, `app/page.tsx`, `app/layout.tsx`.
- Create `components/GiftPaySection.tsx`, `components/dashboard/OnboardingCard.tsx`, `ProfileCard.tsx`, `WalletCard.tsx`, `WishlistCard.tsx`.
- Delete `app/gift/[platform]/[handle]/page.tsx`, `components/GiftForm.tsx`, `components/dashboard/UsernameCard.tsx`, `test/gift-form.test.tsx`, `test/usdc-gift.test.tsx`.

---

### Task 1: `OkkotsNames` contract and Foundry suite

**Files:**
- Create: `contracts/src/OkkotsNames.sol`
- Test: `contracts/test/OkkotsNames.t.sol`

**Interfaces:**
- Consumes: OpenZeppelin `EIP712`, `ECDSA` (`tryRecover`), `Nonces` (v5.1); `HandleLib` (test only).
- Produces (exact, later tasks encode these):

```solidity
contract OkkotsNames is EIP712, Nonces {
    string public constant PLATFORM = "okkots";
    uint256 public constant MIN_NAME_LENGTH = 3;
    uint256 public constant MAX_NAME_LENGTH = 20;
    uint256 public constant MAX_DISPLAY_NAME_LENGTH = 48; // bytes
    uint256 public constant MAX_BIO_LENGTH = 160;         // bytes
    bytes32 public constant REGISTER_TYPEHASH = keccak256("Register(string name,address owner,string displayName,string bio,uint256 nonce,uint256 deadline)");
    bytes32 public constant SET_PROFILE_TYPEHASH = keccak256("SetProfile(string name,string displayName,string bio,uint256 nonce,uint256 deadline)");

    error NameInvalid(); error NameReserved(); error NameTaken(); error OwnerHasName();
    error NotNameOwner(); error ProfileTooLong(); error SignatureExpired(); error InvalidSignature();

    event NameRegistered(bytes32 indexed nameHash, string name, address indexed owner, string displayName, string bio);
    event ProfileUpdated(bytes32 indexed nameHash, string displayName, string bio);

    constructor() EIP712("OkkotsNames", "1") {}
    function register(string calldata name, string calldata displayName, string calldata bio) external;
    function registerFor(string calldata name, address owner, string calldata displayName, string calldata bio, uint256 deadline, bytes calldata signature) external;
    function setProfile(string calldata name, string calldata displayName, string calldata bio) external;
    function setProfileFor(string calldata name, string calldata displayName, string calldata bio, uint256 deadline, bytes calldata signature) external;
    function ownerOf(string calldata name) external view returns (address);          // zero when free
    function nameOf(address owner) external view returns (string memory);            // "" when none
    function profileOf(string calldata name) external view returns (string memory displayName, string memory bio);
    function handleHashOf(string memory name) public pure returns (bytes32);          // keccak256(abi.encode(PLATFORM, name))
    function hashRegister(string calldata name, address owner, string calldata displayName, string calldata bio, uint256 nonce, uint256 deadline) public view returns (bytes32);
    function hashSetProfile(string calldata name, string calldata displayName, string calldata bio, uint256 nonce, uint256 deadline) public view returns (bytes32);
    // nonces(address) inherited from Nonces; one counter per owner shared by Register and SetProfile
}
```

Decisions the implementer cannot infer:
- `nameHash` in both events and every storage key is `handleHashOf(name)`, so the indexer gets the escrow's handle hash straight from the event.
- No owner, admin, transfer or rename.
- Strings in the typehash are hashed as `keccak256(bytes(s))` (EIP-712).
- `registerFor` order: `block.timestamp > deadline` → `SignatureExpired`; `ECDSA.tryRecover(hashRegister(..., nonces(owner), deadline), signature)` returning an error, or an address other than `owner` → `InvalidSignature`; then `_useNonce(owner)`; then the shared `_register(name, owner, displayName, bio)`.
- `_register` order: name length and charset → `NameInvalid`; reserved → `NameReserved`; owner already has a name → `OwnerHasName`; name taken → `NameTaken`; profile caps → `ProfileTooLong`.
- `register` calls `_register(name, msg.sender, ...)`.
- `setProfileFor` uses the same order with `ownerOf(name)` as the expected signer: an unregistered name → `NotNameOwner`, checked before the signature.
- `setProfile` requires `msg.sender == ownerOf(name)`, else `NotNameOwner`.
- Reserved names are matched by `keccak256(bytes(name))` against the 9 reserved strings in Global Constraints.

- [ ] **Step 0: Fetch submodules (the worktree has empty `contracts/lib/`)**

Run: `cd /home/alibar/Projects/alibar-side-project/okkots-registry && git submodule update --init --recursive && ls contracts/lib/openzeppelin-contracts/contracts/utils/Nonces.sol`
Expected: the path prints; `cd contracts && forge build` compiles the existing tree.

- [ ] **Step 1: Write the failing suite `contracts/test/OkkotsNames.t.sol`**

Use `makeAddrAndKey("owner")` for the signing owner and `vm.sign(pk, digest)` → `abi.encodePacked(r, s, v)`. Tests (each with its assertion):
- `test_handleHashOf_matchesHandleLibAndFrontend`: `names.handleHashOf("alice") == HandleLib.hash("okkots", "alice")` and `== 0xfe86df8d5bdf6d1b5f0fdbda1b316ee0723649ac322c58f0bef91b73b2c9249b`.
- `test_register_storesOwnerNameAndProfile`: after `vm.prank(alice); names.register("alice","Alice","gm")`, check `ownerOf("alice") == alice`, `nameOf(alice) == "alice"`, and `profileOf` returns `("Alice","gm")`. Also `vm.expectEmit` on `NameRegistered(handleHashOf("alice"), "alice", alice, "Alice", "gm")`.
- `test_acceptsBoundaryNames`: `"abc"`, `"a_1"`, and a 20-char `"abcdefghij0123456789"` all register (one owner each).
- `test_rejectsInvalidNames`: `"ab"`, a 21-char name, `"Alice"`, `"al-ice"`, `"al ice"`, `"alicé"` and `""` each revert `NameInvalid` (call through `vm.expectRevert(OkkotsNames.NameInvalid.selector)`).
- `test_rejectsEveryReservedName`: loop over the 9 reserved names, each reverts `NameReserved`.
- `test_rejectsTakenName`: a second owner registering `"alice"` reverts `NameTaken`.
- `test_rejectsSecondNameForOwner`: the same owner registering `"alice2"` reverts `OwnerHasName`.
- `test_profileCaps`: a 48-byte display name and 160-byte bio pass; 49 or 161 bytes revert `ProfileTooLong`.
- `test_registerFor_relayedByAnyone`: owner signs `hashRegister("alice", owner, "Alice", "gm", 0, deadline)`, `vm.prank(relayer)` submits, owner gets the name, and `nonces(owner) == 1`.
- `test_registerFor_wrongSigner`: signed by another key → `InvalidSignature`.
- `test_registerFor_expired`: `vm.warp(deadline + 1)` → `SignatureExpired`.
- `test_registerFor_replay`: resubmitting the same signature after success → `InvalidSignature` (the nonce moved).
- `test_registerFor_malformedSignature`: a 64-byte signature → `InvalidSignature`.
- `test_setProfile_ownerUpdatesAndEmits`: emits `ProfileUpdated(handleHashOf("alice"), "Alice B", "gm again")`, and `profileOf` reflects it.
- `test_setProfile_nonOwner`: another sender → `NotNameOwner`; an unregistered name → `NotNameOwner`.
- `test_setProfileFor_relayed`, `test_setProfileFor_wrongSigner`, `test_setProfileFor_expired`, `test_setProfileFor_replay`: same shape as the `registerFor` tests.
- `test_digestsMatchFrontend`: `deployCodeTo("OkkotsNames.sol:OkkotsNames", address(0x1000000000000000000000000000000000000001))`, `vm.chainId(84532)`, then:
  - `hashRegister("alice", 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266, "Alice", "gm", 0, 1900000000) == 0x37e712506a5db236d3758229031a6323b604fec674556ce1719a8a6d83f7e174`
  - `hashSetProfile("alice", "Alice B", "gm again", 1, 1900000000) == 0x62f893271ff97a2b07128e0eb93209c0b9fe0ea1209954a3f82273d6c62d04bc`

- [ ] **Step 2: Run it, expect a compile failure**

Run: `cd contracts && forge test --match-path test/OkkotsNames.t.sol`
Expected: FAIL, `OkkotsNames.sol` not found.

- [ ] **Step 3: Implement `contracts/src/OkkotsNames.sol` with the interface above**

Store `mapping(bytes32 => address) _owners`, `mapping(address => string) _names`, and `mapping(bytes32 => Profile) _profiles` (a struct of two strings). NatSpec in the repo's style (see `HandleLib.sol`).

- [ ] **Step 4: Run the suite and the whole tree**

Run: `cd contracts && forge test --match-path test/OkkotsNames.t.sol -vv && forge test`
Expected: all PASS, including `test_digestsMatchFrontend`. The full suite stays green.

- [ ] **Step 5: Commit**

```bash
git add contracts/src/OkkotsNames.sol contracts/test/OkkotsNames.t.sol
git commit -m "feat(contracts): add OkkotsNames on-chain username registry"
```

---

### Task 2: Deploy script, deployment sheet and sync

**Files:**
- Create: `contracts/script/DeployNames.s.sol`, `scripts/deploy-names.sh` (executable)
- Modify: `contracts/script/DeployTestnet.s.sol`, `scripts/sync-deployment.mjs`, `scripts/check-testnet.sh`, `.env.example`, `frontend/.env.example`, `frontend/lib/chain.ts`
- Test: `frontend/test/sync-deployment.test.ts`

**Interfaces:**
- Consumes: `OkkotsNames` (Task 1).
- Produces:
  - Deployment sheet keys: `names` (address) and `namesStartBlock` (uint, the `block.number` at deploy). Every existing key is preserved.
  - `DeployNames.run()`: requires `block.chainid == 84532` ("Base Sepolia (84532) only"). Reads `DEPLOYER_PK` and `DEPLOYMENT_FILE` (default `"base-sepolia.json"`, resolved as `<projectRoot>/../deployments/<file>`), then reads that existing sheet and deploys `new OkkotsNames()`. It re-serializes `deployer, stock, feed, usdc, swapRouter, escrow, nft, trustedSigner` (addresses), `quoter` (only when `vm.keyExistsJson(existing, ".quoter")`), `startBlock`, `chainId`, plus `names` and `namesStartBlock`, then `vm.writeJson` back to the same file.
  - `DeployTestnet.run()` also deploys `OkkotsNames` and serializes `names` + `namesStartBlock = block.number`.
  - `frontend/lib/chain.ts`: the `DeploymentSheet.contracts` key union gains `"names"`. Two new functions:
    - `findNamesAddress(sheet?: DeploymentSheet): Address | undefined` reads `NEXT_PUBLIC_NAMES_ADDRESS` first, else the sheet.
    - `getNamesAddress(sheet?: DeploymentSheet): Address` throws `Error("names registry not configured: set NEXT_PUBLIC_NAMES_ADDRESS")`.
  - `sync-deployment.mjs`, when `raw.names` is present (validated with `assertAddress`):
    - `frontend/lib/deployment.json` gets `contracts.names`.
    - The root `.env` gets `NEXT_PUBLIC_NAMES_ADDRESS` and `NAMES_ADDRESS` (both empty string when absent).
    - The backend chain block gains a second contract entry, `name: OkkotsNames`, with the lowercased `address` and `start_block: <namesStartBlock>` (falls back to `startBlock` when `namesStartBlock` is missing). When `names` is absent, the entry is omitted.
  - `scripts/deploy-names.sh`: same shape as `deploy-testnet.sh`. It sources the root `.env`, requires `DEPLOYER_PK`, refuses below 0.001 ETH, runs `forge script script/DeployNames.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast -vvv`, prints the sheet path, then runs `node scripts/sync-deployment.mjs deployments/base-sepolia.json`.
  - `check-testnet.sh`: when the sheet has `names`, it adds two lines: names has code, and `cast call $NAMES 'handleHashOf(string)(bytes32)' alice` equals `cast keccak $(cast abi-encode 'f(string,string)' okkots alice)`. Without `names` it prints `skip  names (not in sheet)`.

- [ ] **Step 1: Write the failing sync tests in `frontend/test/sync-deployment.test.ts`**

Add two cases:
- `"carries the names registry into the frontend sheet, .env and both backend configs"`: a sheet with `names: "0x8901234567890123456789012345678901234567"` and `namesStartBlock: 19300000` gives:
  - `sheet.contracts.names === names`
  - `.env` containing `NEXT_PUBLIC_NAMES_ADDRESS=${names}` and `NAMES_ADDRESS=${names}`
  - `config.yaml` and `config.hosted.yaml` both containing `- name: OkkotsNames`, `address: "${names.toLowerCase()}"` and `start_block: 19300000`
- `"omits OkkotsNames when the sheet has no names"`: no `OkkotsNames` in `config.hosted.yaml`, and `.env` contains `NEXT_PUBLIC_NAMES_ADDRESS=` (empty).

Plus `"findNamesAddress prefers NEXT_PUBLIC_NAMES_ADDRESS over the sheet"`: env set → env value; env unset with a sheet → `sheet.contracts.names`; neither → `undefined`, and `getNamesAddress()` throws the message above. Add `"NEXT_PUBLIC_NAMES_ADDRESS"` to `ENV_KEYS`.

- [ ] **Step 2: Run, expect FAIL**

Run: `cd frontend && npx vitest run test/sync-deployment.test.ts`
Expected: FAIL (no names handling, `findNamesAddress` not exported).

- [ ] **Step 3: Implement the sync, `chain.ts`, both forge scripts, `deploy-names.sh`, `check-testnet.sh`, and the env examples**

In `.env.example`, add `NEXT_PUBLIC_NAMES_ADDRESS=` under chain / web app ("OkkotsNames registry; written by sync-deployment") and `NAMES_ADDRESS=` next to `ESCROW_ADDRESS`. In `frontend/.env.example`, add the matching comment line.

- [ ] **Step 4: Verify the frontend tests and the forge build**

Run: `cd frontend && npx vitest run test/sync-deployment.test.ts && cd ../contracts && forge build`
Expected: PASS, and both scripts compile.

- [ ] **Step 5: Exercise `DeployNames` against a throwaway anvil sheet (never the real one)**

```bash
cd /home/alibar/Projects/alibar-side-project/okkots-registry
anvil --chain-id 84532 --port 8546 >/dev/null 2>&1 & ANVIL=$!; sleep 2
cp deployments/base-sepolia.json deployments/anvil-names-check.json
(cd contracts && DEPLOYER_PK=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 DEPLOYMENT_FILE=anvil-names-check.json \
  forge script script/DeployNames.s.sol --rpc-url http://127.0.0.1:8546 --broadcast)
python3 -c "import json;n=json.load(open('deployments/anvil-names-check.json'));o=json.load(open('deployments/base-sepolia.json'));assert all(str(n[k]).lower()==str(o[k]).lower() for k in o),'lost a key';assert n['names'].startswith('0x') and isinstance(n['namesStartBlock'],int);print('ok')"
rm deployments/anvil-names-check.json; kill $ANVIL
git status --short deployments/   # must print nothing
```
Expected: `ok`, and `deployments/base-sepolia.json` is unchanged.

- [ ] **Step 6: Run the full frontend suite (nothing else regressed)**

Run: `cd frontend && npx vitest run`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add contracts/script/DeployNames.s.sol contracts/script/DeployTestnet.s.sol scripts/deploy-names.sh scripts/sync-deployment.mjs scripts/check-testnet.sh .env.example frontend/.env.example frontend/lib/chain.ts frontend/test/sync-deployment.test.ts
git commit -m "feat(contracts): deploy script and deployment sync for OkkotsNames"
```

---

### Task 3: Indexer `Creator` entity

**Files:**
- Modify: `backend/config.template.yaml`, `backend/schema.graphql`, `backend/src/EventHandlers.ts`, `backend/scripts/write-config.ts`, `backend/test/schema.test.ts`
- Create: `backend/src/handlers/Names.ts`
- Test: `backend/test/names.test.ts`

**Interfaces:**
- Consumes: event signatures from Task 1; the chain-block shape from Task 2.
- Produces (the frontend queries these through Hasura in Task 4):

```graphql
# One registered okkots username, keyed by the username itself.
type Creator {
  id: ID!               # username, e.g. "alice"
  name: String!
  owner: String!        # checksummed address, as Envio stores it
  handleHash: Bytes! @index
  displayName: String!
  bio: String!
  createdAt: BigInt!    # unix seconds of the NameRegistered block
}
```

- Template contract entry, added under `contracts:`:
  ```yaml
  - name: OkkotsNames
    handler: src/EventHandlers.ts
    events:
      - event: "NameRegistered(bytes32 indexed nameHash, string name, address indexed owner, string displayName, string bio)"
      - event: "ProfileUpdated(bytes32 indexed nameHash, string displayName, string bio)"
  ```
- `src/handlers/Names.ts` exports `type NameRegisteredEvent`, `type ProfileUpdatedEvent` (from `Global["config"]["evm"]["contracts"]["OkkotsNames"]`), and two handlers:
  - `onNameRegistered: EvmOnEventHandler<NameRegisteredEvent>` sets `Creator { id: name, name, owner, handleHash: nameHash, displayName, bio, createdAt: BigInt(event.block.timestamp) }`.
  - `onProfileUpdated: EvmOnEventHandler<ProfileUpdatedEvent>` finds the row with `context.Creator.getWhere({ handleHash: { _eq: p.nameHash } })` and sets `{ ...row, displayName, bio }`. With no row it does nothing and does not throw.
- `write-config.ts` reads `NAMES_ADDRESS` (default zero placeholder, same `parseAddress`) and appends `- name: OkkotsNames` / `address: "<lower>"` after the escrow entry, using the chain `start_block`.

- [ ] **Step 1: Write the failing tests**

`backend/test/names.test.ts` (copy the fake-context pattern from `test/wishlists.test.ts`, adding `getWhere: async (f) => [...store.values()].filter((e) => e.handleHash === f.handleHash._eq)`; the event fixtures include `block: { timestamp: 1765000000 }`):
- `"NameRegistered stores the creator keyed by username"`: all seven fields; `createdAt === 1765000000n`; `handleHash` equals the event `nameHash`.
- `"ProfileUpdated rewrites display name and bio, keeping owner and createdAt"`.
- `"ProfileUpdated for an unknown name hash is a no-op"`: no throw, store size 0.
- `"two creators stay independent"`.

`backend/test/schema.test.ts`: add `"Creator"` to `ENTITIES` and rename the "six" test titles to "seven".

- [ ] **Step 2: Run, expect FAIL**

Run: `cd backend && bun run config && bun run codegen && bun run test`
Expected: FAIL (`../src/handlers/Names` missing; codegen has no `Creator`).

- [ ] **Step 3: Implement the template, schema, handlers, registration in `EventHandlers.ts` (`indexer.onEvent({ contract: "OkkotsNames", event: "NameRegistered" }, onNameRegistered)` and likewise for `ProfileUpdated`), and `write-config.ts`**

- [ ] **Step 4: Run, expect PASS, plus the typecheck**

Run: `cd backend && bun run config && bun run codegen && bun run test && bun run lint`
Expected: all PASS.

- [ ] **Step 5: Confirm Envio accepts the hosted config the sync writes when names are present (per-contract `start_block`)**

```bash
cd /home/alibar/Projects/alibar-side-project/okkots-registry/backend
TMP=$(mktemp -d); mkdir -p "$TMP/deployments" "$TMP/frontend/lib" "$TMP/backend"
cp config.template.yaml "$TMP/backend/"
node -e 'const s=require("../deployments/base-sepolia.json");s.names="0x8901234567890123456789012345678901234567";s.namesStartBlock=s.startBlock+1;require("fs").writeFileSync(process.argv[1]+"/deployments/base-sepolia.json",JSON.stringify(s))' "$TMP"
node ../scripts/sync-deployment.mjs --root "$TMP" base-sepolia
cp "$TMP/backend/config.hosted.yaml" ./config.names-check.yaml
npx envio codegen --config config.names-check.yaml
rm config.names-check.yaml; rm -rf "$TMP"; bun run codegen
git status --short   # only this task's files
```
Expected: codegen succeeds on the generated hosted config, and the real `deployments/` and `config.hosted.yaml` are untouched.

- [ ] **Step 6: Commit**

```bash
git add backend/config.template.yaml backend/schema.graphql backend/src/EventHandlers.ts backend/src/handlers/Names.ts backend/scripts/write-config.ts backend/test/names.test.ts backend/test/schema.test.ts
git commit -m "feat(indexer): index OkkotsNames as Creator entities"
```

---

### OPERATOR CHECKPOINT OP-1: deploy `OkkotsNames` to Base Sepolia (main session with the user)

Prerequisites: Tasks 1–3 are merged on the branch, and the deployer `0xd0589Ed7E32C045eD599A92b00057A096b96935a` holds Base Sepolia ETH.

1. `./scripts/deploy-names.sh`. This deploys only `OkkotsNames`, merges `names` + `namesStartBlock` into `deployments/base-sepolia.json`, and syncs `frontend/lib/deployment.json`, the root `.env` (`NEXT_PUBLIC_NAMES_ADDRESS`, `NAMES_ADDRESS`), `backend/config.yaml` and `backend/config.hosted.yaml`.
2. `./scripts/check-testnet.sh`. All lines `ok`, including the two names checks.
3. Record the values that come back:
   - **NAMES_ADDRESS** = `deployments/base-sepolia.json:.names`
   - **NAMES_START_BLOCK** = `.namesStartBlock`
4. `git add deployments/base-sepolia.json frontend/lib/deployment.json backend/config.hosted.yaml && git commit -m "chore: record OkkotsNames Base Sepolia deployment"`

Consumed by:
- OP-2 (`config.hosted.yaml`).
- At runtime, by every task that calls `findNamesAddress()`/`getNamesAddress()` (Tasks 4, 6, 9, 12–14), via `frontend/lib/deployment.json`.
- OP-3 (`NEXT_PUBLIC_NAMES_ADDRESS` on Vercel) and OP-4.

No code task blocks on this: they test with env vars and mocks.

### OPERATOR CHECKPOINT OP-2: redeploy the Envio indexer (main session with the user)

1. Redeploy on Envio Cloud from `backend/config.hosted.yaml` on this branch (schema changed: the new `Creator` entity and the `OkkotsNames` contract).
2. Record the values that come back:
   - **INDEXER_HTTP** (`…/v1/graphql`)
   - **INDEXER_WS** (same host over `wss://`)
3. Smoke test: `curl -s -X POST $INDEXER_HTTP -H 'content-type: application/json' --data '{"query":"{ Creator(limit: 1) { id } }"}'` returns `{"data":{"Creator":[]}}` (no error).

Consumed by: OP-3 (Vercel env) and OP-4. Local runs can put them in the root `.env` themselves.

---

### Task 4: Frontend registry libraries

**Files:**
- Create: `frontend/lib/account.ts`, `frontend/lib/typed-data.ts`, `frontend/lib/names.ts`
- Modify: `frontend/lib/registry.ts` (`validateUsername` rules only; the localStorage registry stays until Task 16)
- Test: `frontend/test/names.test.ts`, `frontend/test/account.test.ts`, `frontend/test/registry.test.ts`

**Interfaces:**
- Consumes:
  - `findNamesAddress`/`getNamesAddress`, `getChainId`, `getPublicClient`, `type Client` (`lib/chain.ts`)
  - `indexerQuery` (`lib/indexer.ts`)
  - `handleHash` (`lib/voucher.ts`)
- Produces:
  - `lib/account.ts`:
    - `interface PrivyAccount { wallet?: Address; email?: string }`
    - `function privyAccount(linkedAccounts: unknown[]): PrivyAccount`. The wallet is the first `type: "wallet"` with `walletClientType` `"privy"` or `"privy-v2"`; the email is the first `type: "email"`'s `address`.
  - `lib/typed-data.ts`:
    - `type TypedField = { name: string; type: string }`
    - `interface TypedDataPayload { domain: { name: string; version: string; chainId: number; verifyingContract: Address }; types: Record<string, readonly TypedField[]>; primaryType: string; message: Record<string, string | number> }`
    - `type SignTypedData = (payload: TypedDataPayload) => Promise<Hex>`
    - `const EIP712_DOMAIN_FIELDS: readonly TypedField[]` (name, version, chainId uint256, verifyingContract address)
    - `function typedDataPayload(args: { domain: TypedDataPayload["domain"]; types: Record<string, readonly TypedField[]>; primaryType: string; message: Record<string, unknown> }): TypedDataPayload`. It adds `EIP712Domain: EIP712_DOMAIN_FIELDS` to `types`, turns bigints into decimal strings, and leaves numbers/strings as they are. The result survives `JSON.stringify`.
  - `lib/names.ts`:
    - `const NAMES_EIP712_NAME = "OkkotsNames"`, `const NAMES_EIP712_VERSION = "1"`
    - `REGISTER_TYPES`, `SET_PROFILE_TYPES` (`as const`, field order exactly as the typehashes)
    - `interface RegisterMessage { name: string; owner: Address; displayName: string; bio: string; nonce: bigint; deadline: bigint }`
    - `interface SetProfileMessage { name: string; displayName: string; bio: string; nonce: bigint; deadline: bigint }`
    - `function namesDomain(verifyingContract: Address, chainId: number): TypedDataPayload["domain"]`
    - `function registerDigest(m: RegisterMessage, domain): Hex`, `function setProfileDigest(m: SetProfileMessage, domain): Hex` (viem `hashTypedData`)
    - `function registerTypedData(m: RegisterMessage, domain): TypedDataPayload`, `function setProfileTypedData(m: SetProfileMessage, domain): TypedDataPayload`
    - `const namesAbi` (viem `parseAbi` of `registerFor`, `setProfileFor`, `ownerOf`, `nameOf`, `profileOf`, `nonces`, `handleHashOf`, with the Task 1 signatures)
    - `function encodeRegisterFor(m: Omit<RegisterMessage, "nonce">, signature: Hex): Hex`, `function encodeSetProfileFor(m: Omit<SetProfileMessage, "nonce">, signature: Hex): Hex`
    - `readOwnerOf(name: string, client: Client = getPublicClient()): Promise<Address>`, `readNameOf(owner: Address, client?): Promise<string>`, `readNamesNonce(owner: Address, client?): Promise<bigint>`, `readProfileOf(name: string, client?): Promise<{ displayName: string; bio: string }>`. All read `getNamesAddress()`.
    - `interface CreatorProfile { username: string; owner: Address; displayName: string; bio: string; handleHash: Hex }`
    - `function lookupCreator(raw: string, client?: Client): Promise<CreatorProfile | null>`. An invalid username returns `null` with no I/O. Then the indexer: `Creator(where: { id: { _eq: $id } }, limit: 1) { id name owner handleHash displayName bio }`. An indexer error, missing config, or no row falls back to the chain: `readOwnerOf` zero → `null`, else `readProfileOf`. `handleHash` is always `handleHash("okkots", username)`.
    - `function lookupUsername(owner: Address, client?: Client): Promise<string | undefined>`. The indexer is `Creator(where: { owner: { _eq: $owner } }, limit: 1) { name }` with `$owner = getAddress(owner)`; an error or no row falls back to `readNameOf`, and `""` becomes `undefined`.
  - `lib/registry.ts`:
    - `const USERNAME_MIN = 3`, `const USERNAME_MAX = 20`
    - `const RESERVED_USERNAMES: readonly string[] = ["dashboard","claim","overlay","receipt","api","gift","admin","okkots","_next"]`
    - `const DISPLAY_NAME_MAX_BYTES = 48`, `const BIO_MAX_BYTES = 160`
    - `validateUsername(raw: string): { handle?: string; error?: string }`. It trims, strips leading `@`/`/`, lowercases, then checks `^[a-z0-9_]{3,20}$` and the reserved list. The error copy is exact:
      - `"Enter a username."`
      - `"Usernames are 3–20 characters: lowercase letters, numbers and underscores."`
      - `` `"${name}" is reserved.` ``
    - `validateProfile(p: { displayName: string; bio: string }): string | undefined` returns `"Display name is too long (48 bytes max)."` or `"Bio is too long (160 bytes max)."`, measured in UTF-8 bytes.

- [ ] **Step 1: Write the failing tests**

`test/names.test.ts`:
- `"registerDigest matches the contract"`: domain `namesDomain("0x1000000000000000000000000000000000000001", 84532)` and the message from Task 1's `test_digestsMatchFrontend` → `0x37e712506a5db236d3758229031a6323b604fec674556ce1719a8a6d83f7e174`.
- `"setProfileDigest matches the contract"` → `0x62f893271ff97a2b07128e0eb93209c0b9fe0ea1209954a3f82273d6c62d04bc`.
- `"handleHash('okkots','alice') is the pinned value"` → `0xfe86…249b`.
- `"registerTypedData is JSON-safe and carries EIP712Domain"`: `JSON.parse(JSON.stringify(p))` deep-equals `p`; `p.types.EIP712Domain` is defined; `p.message.nonce === "0"`.
- `"lookupCreator reads the indexer row"`: stub `fetch` and set `NEXT_PUBLIC_INDEXER_HTTP`; a fake client whose `readContract` is never called.
- `"lookupCreator falls back to the chain when the indexer has no row"`: the indexer returns `[]`; the fake client answers `ownerOf` with an owner and `profileOf` with `["Kai", "bio"]` → the profile.
- `"lookupCreator returns null for a free name"`: chain `ownerOf` gives the zero address.
- `"lookupCreator returns null for an invalid name without any I/O"`.
- `"lookupUsername sends the checksummed owner and falls back to nameOf"`.

`test/account.test.ts`: email plus `privy` wallet → both; `privy-v2` wallet accepted; an external `metamask` wallet ignored; nothing linked → `{}`.

`test/registry.test.ts`: keep the `getFeaturedStocks` cases. Add `"@Alice "` → `"alice"`; `"ab"`, 21 chars and `"al-ice"` → the format error; each reserved name → `"\"<name>\" is reserved."`; `validateProfile` at 48/49 and 160/161 bytes.

- [ ] **Step 2: Run, expect FAIL**

Run: `cd frontend && npx vitest run test/names.test.ts test/account.test.ts test/registry.test.ts`

- [ ] **Step 3: Implement the three modules and the `validateUsername`/`validateProfile` rules**

Leave the rest of `registry.ts` in place (`registerUsername` keeps calling the new `validateUsername`).

- [ ] **Step 4: Run the full frontend suite and tsc**

Run: `cd frontend && npx vitest run && npx tsc --noEmit 2>&1 | grep -c "error TS"`
Expected: PASS; count ≤ 7. Existing tests that registered 1–2 character or uppercase names, if any, are updated to valid names.

- [ ] **Step 5: Commit**

```bash
git add frontend/lib/account.ts frontend/lib/typed-data.ts frontend/lib/names.ts frontend/lib/registry.ts frontend/test/names.test.ts frontend/test/account.test.ts frontend/test/registry.test.ts
git commit -m "feat(web): OkkotsNames client library and shared username rules"
```

---

### Task 5: Server foundations: relayer, Privy account, ownership check

**Files:**
- Create: `frontend/lib/server/relayer.ts`, `frontend/lib/server/privy-account.ts`, `frontend/lib/server/ownership.ts`
- Modify: `frontend/app/api/gift/route.ts` (send through `requireRelayer`, so the balance floor applies)
- Test: `frontend/test/relayer.test.ts`, `frontend/test/privy-account.test.ts`, `frontend/test/ownership.test.ts`, `frontend/test/gift-relay.test.ts`

**Interfaces:**
- Consumes: `privyAccount` (Task 4), `readNameOf`/`readOwnerOf` (Task 4), `handleHash` (`lib/voucher.ts`), `getChainId` (`lib/chain.ts`).
- Produces:
  - `lib/server/relayer.ts`:
    - `const RELAYER_MIN_BALANCE_WEI = 5_000_000_000_000_000n`
    - `interface Relayer { address: Address; send(tx: { to: Address; data: Hex }): Promise<Hex>; waitForSuccess(hash: Hex): Promise<void> }`. `waitForSuccess` throws `Error("transaction reverted")` on a reverted receipt.
    - `function relayChain(chainId?: number): Chain` (the `defineChain` block now in `/api/gift`; RPC = `NEXT_PUBLIC_RPC_URL`, else the public Sepolia or mainnet RPC)
    - `function requireRelayer(readBalance?: (a: Address) => Promise<bigint>): Promise<Relayer | Response>`. With `RELAYER_PK` unset it returns 503 `{ error: "relayer not configured: set RELAYER_PK" }`; below the floor, 503 `{ error: "the relayer is low on gas — try again later" }`. `readBalance` defaults to a viem public client's `getBalance`.
  - `lib/server/privy-account.ts`:
    - `interface VerifiedAccount { userId: string; wallet: Address; email?: string; customMetadata: Record<string, string | number | boolean> }`
    - `function privyConfigured(): boolean` (both `NEXT_PUBLIC_PRIVY_APP_ID` and `PRIVY_APP_SECRET` set)
    - `function bearerToken(header: string | null): string | undefined`
    - `function verifyAccount(request: Request): Promise<VerifiedAccount | Response>`:
      - no bearer → 401 `{ error: "sign in first: missing access token" }`
      - unconfigured → 503 `{ error: "privy not configured: set NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET" }`
      - verify or getUser throws → 401 `` `invalid privy access token: ${message}` ``
      - no embedded wallet → 403 `{ error: "your account has no embedded wallet yet — try again in a moment" }`
      - The wallet comes from `privyAccount(user.linkedAccounts)`, never from the request body.
    - `function setAccountMetadata(userId: string, metadata: Record<string, string | number | boolean>): Promise<void>` (`PrivyClient.setCustomMetadata`)
  - `lib/server/ownership.ts`:
    - `type OwnershipCheck = { ok: true; username: string } | { ok: false; error: string }`
    - `function checkHandleOwner(wallet: Address, targetHandleHash: Hex, client?: Client): Promise<OwnershipCheck>`:
      - `readNameOf(wallet)` is `""` → `{ ok: false, error: "this account has no okkots username yet" }`
      - `handleHash("okkots", name)` ≠ target (case-insensitive) or `readOwnerOf(name)` ≠ wallet → `{ ok: false, error: "this belongs to another creator's username" }`
  - `/api/gift`: the same request and response contract. It sends via `relayer.send` (Builder Code suffix kept), and the relayer's 503 passes through unchanged.

- [ ] **Step 1: Write the failing tests**

- `relayer.test.ts` (mock `viem`'s `createWalletClient` as `gift-relay.test.ts` does today):
  - `"503 names RELAYER_PK when unset"`
  - `"503 when the balance is below 0.005 ETH"` (`readBalance` → `4_999_999_999_999_999n`)
  - `"returns a relayer at exactly the floor"`, and its `send` hits `createWalletClient().sendTransaction` with `{ to, data }`
- `privy-account.test.ts` (mock `@privy-io/server-auth` as `claim-route.test.ts` does):
  - 401 without a bearer
  - 503 unconfigured
  - 401 when `verifyAuthToken` rejects
  - 403 with an email but no embedded wallet
  - success returns `{ userId, wallet, email, customMetadata }`, with `customMetadata` defaulting to `{}`
  - `setAccountMetadata` forwards to `setCustomMetadata(userId, metadata)`
- `ownership.test.ts` (fake client whose `readContract` switches on `functionName`):
  - owner of `alice` vs `handleHash("okkots","alice")` → ok
  - no name → the "no okkots username" error
  - name `bob` vs alice's hash → the "another creator" error
  - `ownerOf` disagreeing → the "another creator" error
- `gift-relay.test.ts`: replace the `viem` mock with `vi.mock("../lib/server/relayer", …)`, where `requireRelayer` resolves a fake `{ address, send: mocks.sendTransaction, waitForSuccess }`. Change `"fails closed with 503 when RELAYER_PK is unset"` so `requireRelayer` resolves the 503 `Response` and the route returns it unchanged. Keep the other three cases as they are.

- [ ] **Step 2: Run, expect FAIL**

Run: `cd frontend && npx vitest run test/relayer.test.ts test/privy-account.test.ts test/ownership.test.ts test/gift-relay.test.ts`

- [ ] **Step 3: Implement the three modules; refactor `/api/gift` to `requireRelayer` + `relayer.send(withBuilderCode(...))`**

- [ ] **Step 4: Full suite and tsc**

Run: `cd frontend && npx vitest run && npx tsc --noEmit 2>&1 | grep -c "error TS"`
Expected: PASS; ≤ 7.

- [ ] **Step 5: Commit**

```bash
git add frontend/lib/server frontend/app/api/gift/route.ts frontend/test/relayer.test.ts frontend/test/privy-account.test.ts frontend/test/ownership.test.ts frontend/test/gift-relay.test.ts
git commit -m "feat(web): shared relayer, privy account and ownership checks for API routes"
```

---

### Task 6: `/api/register` and `/api/profile`

**Files:**
- Create: `frontend/app/api/register/route.ts`, `frontend/app/api/profile/route.ts`
- Test: `frontend/test/register-route.test.ts`, `frontend/test/profile-route.test.ts`

**Interfaces:**
- Consumes:
  - `verifyAccount` (Task 5), `requireRelayer` (Task 5)
  - `validateUsername`, `validateProfile` (Task 4)
  - `readNameOf`, `readOwnerOf`, `readNamesNonce`, `registerDigest`, `setProfileDigest`, `namesDomain`, `encodeRegisterFor`, `encodeSetProfileFor` (Task 4)
  - `findNamesAddress`, `getChainId` (`lib/chain.ts`)
- Produces (Task 13's cards call these):
  - `POST /api/register`, `Authorization: Bearer <privy token>`, body `{ name: string; displayName: string; bio: string; deadline: string; signature: Hex }`. Responses, checked in this order:
    1. 400 `{ error: "invalid JSON body" }`
    2. `verifyAccount`'s Response
    3. 400 `{ error: <validateUsername error> }`. This also fires when `name` isn't already normalized (`validateUsername(name).handle !== name`).
    4. 400 `{ error: <validateProfile error> }`
    5. 400 `{ error: "deadline and a 65-byte signature are required" }`
    6. 503 `{ error: "names registry not configured: set NEXT_PUBLIC_NAMES_ADDRESS" }`
    7. 409 `` `this account already has a username: ${existing}` ``
    8. 409 `` `@${name} is taken` ``
    9. 403 `{ error: "signature does not match your account" }`. Recover `registerDigest({ name, owner: account.wallet, displayName, bio, nonce: readNamesNonce(account.wallet), deadline }, namesDomain(names, getChainId()))` with viem `recoverAddress`.
    10. the relayer's Response
    11. 200 `{ txHash, name }` after `relayer.waitForSuccess`
    12. 500 `` `registration failed: ${message}` ``
  - `POST /api/profile`, same auth, body `{ displayName: string; bio: string; deadline: string; signature: Hex }`. The name is `readNameOf(account.wallet)`; empty → 409 `{ error: "register a username first" }`. Then the same profile validation, the `setProfileDigest` signer check (403), relay `setProfileFor`, wait, 200 `{ txHash }`, and 500 `` `profile update failed: ${message}` ``.

- [ ] **Step 1: Write the failing tests**

Mocks: `@privy-io/server-auth` (`getUserById` returns linked accounts with `{ type: "email", address: "kai@example.com" }` and `{ type: "wallet", walletClientType: "privy", address: OWNER }`, where `OWNER = privateKeyToAccount(OWNER_PK).address`); `../lib/server/relayer`; `../lib/names` partially (keep the real `registerDigest`/`encodeRegisterFor`, mock `readNameOf`, `readOwnerOf`, `readNamesNonce`). Set env `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `NEXT_PUBLIC_NAMES_ADDRESS`, `NEXT_PUBLIC_CHAIN_ID=84532`. Sign with `signTypedData({ privateKey: OWNER_PK, domain: namesDomain(NAMES, 84532), types: REGISTER_TYPES, primaryType: "Register", message })`.

`register-route.test.ts`:
- `"401 without a token"`
- `"400 for 'Al' and for the reserved 'dashboard'"`, with no relay
- `"409 when the account already has a name"`
- `"409 when the name is taken"`
- `"403 when another key signed"`
- `"relays registerFor to the names contract with the verified wallet as owner"`: decode `send`'s `data` with `namesAbi` → `functionName === "registerFor"`, args `[name, OWNER, displayName, bio, deadline, signature]`, `to === NAMES`; the response is `200 { txHash, name }`, and `waitForSuccess` was called with that hash
- `"passes the relayer's 503 through"`
- `"500 when the transaction reverts"`

`profile-route.test.ts`:
- 409 without a name
- 403 for the wrong signer
- relays `setProfileFor(name, displayName, bio, deadline, signature)` → 200
- 400 for a 161-byte bio

- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/register-route.test.ts test/profile-route.test.ts`
- [ ] **Step 3: Implement both routes** (the `json(status, body)` helper copied from the existing routes).
- [ ] **Step 4: Full suite and tsc.** `npx vitest run && npx tsc --noEmit 2>&1 | grep -c "error TS"` → PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/app/api/register frontend/app/api/profile frontend/test/register-route.test.ts frontend/test/profile-route.test.ts
git commit -m "feat(web): gasless username registration and profile relay routes"
```

---

### Task 7: Faucet route and client helper

**Files:**
- Create: `frontend/lib/faucet.ts`, `frontend/app/api/faucet/route.ts`
- Test: `frontend/test/faucet-route.test.ts`, `frontend/test/faucet-client.test.ts`

**Interfaces:**
- Consumes: `verifyAccount`, `setAccountMetadata`, `requireRelayer` (Task 5); `getPayTokenAddress` (`lib/chain.ts`).
- Produces:
  - `lib/faucet.ts` (no React):
    - `const FAUCET_AMOUNT = 50_000_000n`
    - `const FAUCET_FLAG = "okkotsFaucet"`
    - `const BALANCES_CHANGED_EVENT = "okkots:balances-changed"`
    - `type FaucetResult = { status: "granted"; txHash: Hex } | { status: "already-claimed" } | { status: "error"; error: string }`
    - `function requestFaucet(getAccessToken: () => Promise<string | undefined>, fetchImpl: typeof fetch = fetch): Promise<FaucetResult>`:
      - POST `/api/faucet` with a bearer
      - no token → `{ status: "error", error: "sign in first" }`
      - 200 → granted, and `window.dispatchEvent(new Event(BALANCES_CHANGED_EVENT))`
      - 409 → already-claimed
      - anything else → error with `body.error ?? "faucet failed: HTTP <status>"`
  - `POST /api/faucet` (no body). Order:
    1. `verifyAccount`
    2. flag already true in `customMetadata` → 409 `{ error: "test USDC was already sent to this account" }`
    3. a module-level `Set<string>` of in-flight user ids. If it already holds the user → the same 409; else add the user, and remove it in a `finally`.
    4. `getPayTokenAddress()` unset → 503 `{ error: "pay token not configured: set NEXT_PUBLIC_PAY_TOKEN_ADDRESS" }`
    5. `requireRelayer()` Response passthrough (flag untouched)
    6. `setAccountMetadata(userId, { ...customMetadata, okkotsFaucet: true })`; if that throws → 500, no mint
    7. `relayer.send({ to: payToken, data: encodeFunctionData(mint(address to,uint256 amount), [wallet, FAUCET_AMOUNT]) })`, then `waitForSuccess`
    8. if step 7 throws: `setAccountMetadata(userId, <customMetadata without okkotsFaucet>)` → 500 `` `faucet mint failed: ${message}` ``
    9. 200 `{ txHash, amount: "50000000" }`

- [ ] **Step 1: Write the failing tests**

`faucet-route.test.ts` (Privy mocked with `getUserById` → `customMetadata: { theme: "dark" }` plus email + wallet; relayer mocked; `NEXT_PUBLIC_PAY_TOKEN_ADDRESS` set):
- `"401 without a token"`
- `"409 when the flag is already set"`, with no metadata write and no send
- `"sets the flag before minting 50 mockUSDC to the embedded wallet"`:
  - the `setCustomMetadata` invocation order is before `send` (`mock.invocationCallOrder`)
  - it was called with `{ theme: "dark", okkotsFaucet: true }`
  - the decoded calldata is `mint(wallet, 50000000n)` to the pay token
  - the response is 200
- `"clears the flag and keeps other metadata when the mint fails"`: `send` rejects → second `setCustomMetadata` call with `{ theme: "dark" }` → 500
- `"clears the flag when the mint reverts"`: `waitForSuccess` rejects
- `"a concurrent second call gets 409 while the first is in flight"`: hold `send` on a deferred promise, fire two requests, and the second resolves 409 before the first settles
- `"low relayer gas answers 503 and never sets the flag"`

`faucet-client.test.ts`: granted (and a `BALANCES_CHANGED_EVENT` listener fires), already-claimed on 409, error with the server message on 503, `"sign in first"` without a token (fetch not called).

- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/faucet-route.test.ts test/faucet-client.test.ts`
- [ ] **Step 3: Implement `lib/faucet.ts` and the route.**
- [ ] **Step 4: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/lib/faucet.ts frontend/app/api/faucet frontend/test/faucet-route.test.ts frontend/test/faucet-client.test.ts
git commit -m "feat(web): once-per-account 50 mockUSDC faucet"
```

---

### Task 8: `/api/claim`: registry ownership, relayed claim, dev path only without Privy

**Files:**
- Modify: `frontend/app/api/claim/route.ts`
- Test: `frontend/test/claim-route.test.ts` (rewrite the privy cases, keep the dev cases)

**Interfaces:**
- Consumes:
  - `verifyAccount`, `privyConfigured`, `bearerToken`, `requireRelayer`, `checkHandleOwner` (Task 5)
  - `readGift`, `encodeClaimGift`, `encodeClaimMilestoneGift`, `withBuilderCode`, `GiftStatus`, `UnlockType` (`lib/escrow.ts`)
  - `signVoucher`, `eip712Domain`, `handleHash` (`lib/voucher.ts`)
  - `getChainId`, `getEscrowAddress` (`lib/chain.ts`)
- Produces (Task 15 calls this):
  - The privy request: `POST /api/claim`, bearer, body `{ giftId }` (`recipient` ignored). Steps, in order:
    1. `verifyAccount`
    2. `readGift`; zero sender → 404 `` `unknown gift id ${giftId}` ``
    3. status ≠ PENDING → 409 `{ error: "this gift was already claimed or refunded" }`; `now >= expiryTimestamp` → 409 `{ error: "the claim window for this gift has closed" }`; TIME gift with `now < unlockTimestamp` → 409 `` `this gift unlocks at ${new Date(unlock*1000).toISOString()}` ``
    4. `checkHandleOwner(account.wallet, gift.handleHash)` not ok → 403 `{ error }`
    5. `SIGNER_PK` unset → 503 (current message)
    6. sign with `eip712Domain(getEscrowAddress(), getChainId())` and **recipient = `account.wallet`**. This fixes today's bug, where the domain used `chain.id` (8453) and signatures never verified on Base Sepolia.
    7. `requireRelayer`
    8. send `withBuilderCode({ to: escrow, data })`, then `waitForSuccess`
    9. 200 `{ auth, signature, txHash, recipient, mode: "privy" }`; 500 `` `claim failed: ${message}` ``
  - No token: if `privyConfigured()` → 401 `{ error: "sign in to claim" }`. Otherwise the existing dev path, unchanged (body `{ giftId, platform, handle, recipient }`; it returns a voucher with `mode: "dev"` and `sponsored`, never relays, and keeps the legacy `submit` 503), except that it also signs with `getChainId()`.
  - `privyIdentity` is no longer imported here.

- [ ] **Step 1: Write the failing tests**

Mock `../lib/server/relayer` and `../lib/names` (`readNameOf`, `readOwnerOf`). Set `NEXT_PUBLIC_CHAIN_ID=84532`.
- Keep `"still signs in dev mode and reports it"` and `"rejects a dev mismatch with 403"`, with Privy env unset.
- `"refuses the dev path when privy is configured"`: Privy env set, no header, dev body → 401, no signing.
- `"answers a token with 503 when privy is unconfigured"`: keep.
- `"403 when the signed-in account has no username"`: `readNameOf` → `""`.
- `"403 when the account's username does not own the gift"`: name `bob`, gift for `handleHash("okkots","alice")`.
- `"relays claimGift to the owner's embedded wallet, ignoring the body recipient"`:
  - body recipient `0x…dead`; `readNameOf` → `alice`, `readOwnerOf` → wallet
  - decode the `send` data → `claimGift` with auth recipient = wallet
  - `recoverTypedDataAddress` with `eip712Domain(ESCROW, 84532)` → the signer address of `SIGNER_PK`
  - 200 with `txHash`
- `"relays claimMilestoneGift for a milestone gift"`: selector check.
- `"409 for an already claimed gift, without relaying"`.
- `"answers an invalid token with 401"`: keep.

- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/claim-route.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/app/api/claim/route.ts frontend/test/claim-route.test.ts
git commit -m "feat(web): claim vouchers only for the on-chain username owner, relayed gaslessly"
```

---

### Task 9: Owner-gated pot claims and stock wishlist

**Files:**
- Modify: `frontend/app/api/claim/route.ts` (the `potId` branch), `frontend/lib/escrow.ts`, `frontend/lib/voucher.ts`
- Create: `frontend/app/api/wishlist/route.ts`
- Test: `frontend/test/pot-claim-route.test.ts`, `frontend/test/wishlist-route.test.ts`, `frontend/test/voucher.test.ts` (a new case)

**Interfaces:**
- Consumes: Task 5 helpers; `readPot` (`lib/escrow.ts`); `getFeaturedStocks` (`lib/registry.ts`); `readNameOf` (Task 4).
- Produces:
  - `lib/escrow.ts`:
    - `PotRow` gains `handleHash: Hex`, and `POT_QUERY` selects `handleHash`
    - `encodeClaimPot(potId: Hex, auth: MilestoneClaimAuth, signature: Hex): Hex` (ABI `claimPot(bytes32,(bytes32,bytes32,address,bytes32,uint256),bytes)`)
    - `encodeSetStockWishlist(auth: WishlistAuth, signature: Hex): Hex` (ABI `setStockWishlist((bytes32,address,uint256),bytes)`)
  - `lib/voucher.ts`:
    - `interface WishlistAuth { handleHash: Hex; token: Address; deadline: bigint }`
    - `WISHLIST_TYPES` (`WishlistAuth(bytes32 handleHash,address token,uint256 deadline)`)
    - `signWishlistVoucher(auth: WishlistAuth, domain: VoucherDomain, signerPk: Hex): Promise<Hex>`
  - `POST /api/claim` with body `{ potId }` (privy only):
    - without a token → 401 when Privy is configured, else 400 `{ error: "pot claims need a signed-in creator" }`
    - `verifyAccount`
    - `readPot(potId)` throws → 404 `` `unknown pot id ${potId}` ``
    - `pot.status !== "PENDING"` or `now >= expiry` → 409 `{ error: "this pot is already settled or expired" }`
    - milestone stage `PROPOSED`, `RESOLVED` or `REJECTED` → 409 `{ error: "this pot has a milestone proposal in flight — it settles through finalize and claim" }`. Allowed: no milestone row, `NONE`, `DISPUTED`.
    - `checkHandleOwner(wallet, pot.handleHash)` → 403
    - sign `MilestoneClaimAuth { giftId: potId, handleHash: pot.handleHash, recipient: wallet, milestoneHash: pot.milestoneHash, deadline }` with `getChainId()`, relay `claimPot`, wait → 200 `{ txHash, recipient, mode: "privy" }`
  - `POST /api/wishlist`, bearer, body `{ token: Address }` (the zero address clears):
    - `verifyAccount`
    - `readNameOf` empty → 403 `"this account has no okkots username yet"`
    - token not zero and not in `getFeaturedStocks()` addresses (case-insensitive) → 400 `{ error: "unknown stock" }`
    - `SIGNER_PK` unset → 503
    - sign `WishlistAuth { handleHash: handleHash("okkots", name), token, deadline: now + 3600 }`, relay `setStockWishlist`, wait → 200 `{ txHash }`

- [ ] **Step 1: Write the failing tests**

- `voucher.test.ts`: `"signWishlistVoucher recovers to the signer"`.
- `pot-claim-route.test.ts` (mock `readPot`, the names reads and the relayer):
  - `"401 without a token when privy is configured"`
  - `"409 while a milestone proposal is in flight"` (`PROPOSED`)
  - `"403 when the account does not own the pot's handle"`
  - `"relays claimPot to the owner for a pot with no proposal"`: decoded `claimPot(potId, auth)` with `auth.giftId === potId` and `auth.recipient === wallet`
  - `"relays for a DISPUTED pot"`
- `wishlist-route.test.ts`:
  - 403 without a username
  - 400 for an unknown stock
  - relays `setStockWishlist` with `handleHash("okkots","alice")` and AAPLt `0x132E7Db4957174270A4f6f3201cB5857B085970A` (mock `../lib/registry`'s `getFeaturedStocks` to return that stock, since the deployment sheet is disabled under Vitest)
  - zero address accepted (clear)

- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/pot-claim-route.test.ts test/wishlist-route.test.ts test/voucher.test.ts`
- [ ] **Step 3: Implement.** Update `test/indexer-queries.test.ts` if it asserts the pot query's field list.
- [ ] **Step 4: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/app/api/claim/route.ts frontend/app/api/wishlist frontend/lib/escrow.ts frontend/lib/voucher.ts frontend/test/pot-claim-route.test.ts frontend/test/wishlist-route.test.ts frontend/test/voucher.test.ts frontend/test/indexer-queries.test.ts
git commit -m "feat(web): owner-gated pot claims and stock wishlist relay"
```

---

### Task 10: Email-only session, providers and navbar

**Files:**
- Modify: `frontend/lib/session.ts`, `frontend/app/providers.tsx`, `frontend/lib/routing/sign-in.ts`, `frontend/lib/voucher.ts` (remove `SessionUser`, `privyIdentity`), `frontend/lib/chain.ts` (`appChain`), `frontend/components/landing/site-header.tsx`, `.env.example` (Privy comment)
- Modify, minimal compile/behaviour fixes for the new user shape only: `frontend/app/dashboard/page.tsx`, `frontend/app/claim/[giftId]/page.tsx`, `frontend/components/dashboard/StudioShell.tsx`
- Test: `frontend/test/session.test.tsx`, `frontend/test/sign-in-router.test.ts`, `frontend/test/landing-redesign.test.tsx`, `frontend/test/dashboard.test.tsx` (fixtures only)

**Interfaces:**
- Consumes: `privyAccount` (Task 4), `lookupUsername` (Task 4), `TypedDataPayload` (Task 4), `requestFaucet` (Task 7).
- Produces (every later UI task uses these exact names):

```ts
// lib/session.ts
export interface SessionUser { wallet: Address; username?: string }
export interface Session {
  mode: "privy" | "dev";
  ready: boolean;
  /** Privy holds a session AND the user has a linked email (stale non-email sessions count as signed out). */
  authenticated: boolean;
  /** authenticated && embedded wallet present; null otherwise. */
  user: SessionUser | null;
  /** True once the username lookup for user.wallet settled; true in dev mode and when signed out. */
  usernameReady: boolean;
  login(): Promise<void>;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | undefined>;
  /** Signs with the embedded wallet; rejects Error("sign in first") in dev mode or without a wallet. */
  signTypedData(payload: TypedDataPayload): Promise<Hex>;
  /** Re-runs the username lookup (after registering). */
  refreshUsername(): Promise<void>;
}
export interface PrivyState {
  ready: boolean; authenticated: boolean; isAuthenticated?: () => boolean;
  user: { linkedAccounts: unknown[] } | null;
  login(): void; logout(): Promise<void>; getAccessToken(): Promise<string | null>;
  signTypedData?(payload: TypedDataPayload, address: Address): Promise<Hex>;
}
export interface UsernameState { username?: string; usernameReady: boolean; refresh(): Promise<void> }
export function buildPrivySession(privy: PrivyState, names?: UsernameState): Session; // names defaults to { usernameReady: true, refresh: async () => {} }
export function devSession(): Session;            // user null, authenticated false, usernameReady true
export function useSession(): Session;            // SessionContext ?? devSession()
export function useResolvedUsername(wallet: Address | undefined, resolve?: (w: Address) => Promise<string | undefined>): UsernameState; // resolve defaults to lookupUsername
export function useFaucetOnFreshLogin(fresh: boolean, wallet: Address | undefined, request: () => Promise<unknown>): void; // calls request exactly once per fresh=true episode, as soon as wallet is defined
// lib/routing/sign-in.ts
export interface SignInEvent { wasAlreadyAuthenticated: boolean; pathname: string } // hasIdentity removed
// lib/chain.ts
export function appChain(): Chain; // baseSepolia when getChainId() === 84532, else base
```

- `buildPrivySession.login()`: if `privy.authenticated` and there is no linked email (a stale X/Twitch session), keep today's bounded logout → wait → login loop. If already authenticated with an email, do nothing. Otherwise call `privy.login()`.
- `providers.tsx`:
  - `PrivyProvider` config: `{ loginMethods: ["email"], embeddedWallets: { ethereum: { createOnLogin: "all-users" }, showWalletUIs: false }, defaultChain: appChain(), supportedChains: [appChain()], appearance: { theme: "light", accentColor: "#e0115f", landingHeader: "Sign in to okkots" } }`
  - `useSignTypedData()` bridged as `signTypedData(payload, address)` → `(await signTypedData(payload as never, { address, uiOptions: { showWalletUIs: false } })).signature as Hex`
  - `useLogin.onComplete` pushes `signedInRoute({ wasAlreadyAuthenticated, pathname })` and sets a `fresh` state when `!wasAlreadyAuthenticated`
  - `useFaucetOnFreshLogin(fresh, wallet, () => requestFaucet(getAccessToken))`
  - `useResolvedUsername(wallet)` feeds `buildPrivySession`
- `site-header.tsx`:
  - Remove `{ label: "Dashboard", href: "/dashboard" }` from `NAV_ITEMS`.
  - When `session.authenticated`, show a link to `/dashboard` whose text is `@${username}` when the user has a username, else `Account`, plus the Sign out button. Otherwise show Sign in.
  - Corner `topRight` → `Email sign-in, no wallet needed` / `OBS browser overlay`.
  - `bottomRight` when authenticated → `@username`, or `Signed in`.
- Minimal consumer fixes:
  - Dashboard: in privy mode, identity = `session.user?.username` with platform `"okkots"`; `ownerId` = `session.user?.wallet`; the badge reads `signed in as @<username>` or `signed in — no username yet`; the login button shows when `!session.authenticated`, labelled `Sign in with email`.
  - Claim page: the login gate uses `!session.authenticated`; the badge reads `signed in as @<username ?? short wallet>`.
  - StudioShell: Sign out vs Sign in keyed on `session.authenticated`.
  - These screens are reworked in Tasks 14–15.
- `.env.example` Privy comment: "enable Login methods → Email, and Embedded wallets (Ethereum, create on login for all users)".

- [ ] **Step 1: Write the failing tests**

`session.test.tsx` (rewrite; no Privy SDK loaded). `EMAIL` = `{ type: "email", address: "kai@example.com" }`, `WALLET` = `{ type: "wallet", walletClientType: "privy", address: "0xf39F…2266" }`:
- `"email + embedded wallet makes a signed-in user carrying the resolved username"`: `buildPrivySession(state, { username: "kai", usernameReady: true, refresh })` → `user` equals `{ wallet, username: "kai" }` and `authenticated` is true.
- `"email without a wallet yet is authenticated with no user, and login() does nothing"`: `privy.login` and `privy.logout` not called.
- `"a stale session without an email counts as signed out and login() logs out, waits, then logs in"`: adapt the existing two settle tests.
- `"logs in without logging out when unauthenticated"`: keep.
- `"signTypedData forwards the payload and the embedded wallet address"`.
- `"signTypedData rejects in dev mode"`: `devSession().signTypedData(p)` rejects `"sign in first"`.
- `"useResolvedUsername resolves, reports ready, and refresh re-resolves"`: renderHook with a fake resolver; `usernameReady` false then true; `refresh()` calls the resolver a second time.
- `"useResolvedUsername with no wallet is ready with no username"`.
- `"useResolvedUsername treats a resolver error as no username, ready"`.
- `"useFaucetOnFreshLogin waits for the wallet and fires once"`: rerender sequence `(true, undefined)` → `(true, W)` → `(true, W)` → request called once; `(false, W)` never calls.
- `"renders children unchanged when Privy is unconfigured"`: keep.
- `"dev session is labelled dev, has no user and no token"`.

`sign-in-router.test.ts`: drop the `hasIdentity` case and the field.

`landing-redesign.test.tsx` header cases: fixtures use `EMAIL + WALLET` and `{ username: "rani", usernameReady: true }`:
- link `@rani` → `/dashboard`
- with no username, the link is named `Account`
- the nav has no `Dashboard` item (`screen.queryByRole("link", { name: "Dashboard" })` is null inside the takeover nav)

`dashboard.test.tsx`: update the privy fixture the same way, and expect the portfolio read with `handleHash("okkots","alice")` for username `alice`.

- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/session.test.tsx test/sign-in-router.test.ts test/landing-redesign.test.tsx test/dashboard.test.tsx`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Full suite and tsc.** `npx vitest run && npx tsc --noEmit 2>&1 | grep -c "error TS"` → PASS; ≤ 7. `grep -rn "privyIdentity\|twitter_oauth\|twitch_oauth" frontend/app frontend/lib frontend/components` prints nothing.
- [ ] **Step 5: Commit**

```bash
git add frontend/lib/session.ts frontend/app/providers.tsx frontend/lib/routing/sign-in.ts frontend/lib/voucher.ts frontend/lib/chain.ts frontend/components/landing/site-header.tsx frontend/app/dashboard/page.tsx "frontend/app/claim/[giftId]/page.tsx" frontend/components/dashboard/StudioShell.tsx .env.example frontend/test/session.test.tsx frontend/test/sign-in-router.test.ts frontend/test/landing-redesign.test.tsx frontend/test/dashboard.test.tsx
git commit -m "feat(web): email-only Privy session with embedded wallet and registry username"
```

---

### Task 11: Gasless gift helpers and widget payer

**Files:**
- Create: `frontend/lib/gasless-gift.ts`, `frontend/lib/injected.ts`, `frontend/lib/balances.ts`
- Modify: `frontend/components/CreatorGiftWidget.tsx`, `frontend/components/ui/gift-widget/gift-widget.tsx` (`stockEnabled` prop)
- Test: `frontend/test/gasless-gift.test.ts`, `frontend/test/injected.test.ts`, `frontend/test/creator-gift-widget.test.tsx`, `frontend/test/gift-widget.test.tsx` (one case)

**Interfaces:**
- Consumes:
  - `typedDataPayload`, `SignTypedData` (Task 4)
  - `readPermitMeta`, `PERMIT_TYPES`, `readStockBalance`, `waitForTx`, `DEFAULT_POOL_FEE`, `SWAP_DEADLINE_SECONDS` (`lib/swap.ts`)
  - `readDepositNonce`, `type DepositParams`, `type SwapParams` (`lib/escrow.ts`)
  - `eip712Domain`, `SWAP_GIFT_TYPES`, `handleHash` (`lib/voucher.ts`)
  - `EthereumProvider` (`lib/paymaster.ts`)
  - `getPayTokenAddress`, `getEscrowAddress`, `getChainId` (`lib/chain.ts`)
  - `getFeaturedStocks` (`lib/registry.ts`)
- Produces:
  - `lib/gasless-gift.ts`:
    - `interface GaslessGiftRequest { donor: Address; deposit: DepositParams; swap: SwapParams }`
    - `interface GaslessGiftDeps { escrow: Address; chainId: number; readPermitMeta: typeof readPermitMeta; readDepositNonce: typeof readDepositNonce; fetch: typeof fetch }`
    - `function sendGaslessGift(req: GaslessGiftRequest, sign: SignTypedData, deps?: Partial<GaslessGiftDeps>): Promise<Hex>`. It signs **permit first, then SwapGiftAuth**, with exactly the domains and messages `GiftForm.submitUsdc`'s gasless branch builds today (permit domain from `readPermitMeta`, `spender = escrow`, `value = swap.amountIn`, `deadline = swap.deadline`; gift deadline = `swap.deadline`; `handleHash = handleHash(deposit.platform, deposit.handle)`). It POSTs the same `/api/gift` body, returns `txHash`, and throws `Error(body.error ?? "gasless gift relay failed: HTTP <status>")`.
  - `lib/injected.ts`:
    - `function ensureInjectedChain(ethereum: EthereumProvider, chainId: number): Promise<void>`. It calls `wallet_switchEthereumChain [{ chainId: "0x" + chainId.toString(16) }]`. On an error with `code === 4902` it calls `wallet_addEthereumChain` with `{ chainId, chainName, nativeCurrency, rpcUrls, blockExplorerUrls }` (taken from viem's `baseSepolia`/`base`), then switches again.
    - `function injectedSigner(ethereum: EthereumProvider, from: Address): SignTypedData`, which sends `eth_signTypedData_v4 [from, JSON.stringify(payload)]`
  - `lib/balances.ts`:
    - `interface AccountBalances { usdc: bigint; stock: bigint }`
    - `function readAccountBalances(owner: Address, client?: Client): Promise<AccountBalances>` (pay token from `getPayTokenAddress()`, `0n` when unset; stock = `getFeaturedStocks()[0].address`). Both this and `assertPayBalance` read through `readStockBalance` from `lib/swap.ts`, so tests mock that one function.
    - `class InsufficientBalanceError extends Error`
    - `function assertPayBalance(owner: Address, amount: bigint, who: "account" | "wallet", client?: Client): Promise<void>`. Exact messages, with `$X` = the balance formatted with 2 decimals:
      - account: `` `Your account has $X in test USDC, not enough for this gift.` ``
      - wallet: `` `This wallet has $X mockUSDC, not enough for this gift. Sign in with email to get $50 of test USDC on your account.` ``
  - `GiftWidget` gains `stockEnabled?: boolean` (default `true`). When `false`, the pay menu offers only USDC.
  - `CreatorGiftWidget` gains a required prop `payer: GiftPayer`:
    ```ts
    export type GiftPayer = { kind: "account"; wallet: Address; sign: SignTypedData } | { kind: "injected" };
    ```
    It passes `stockEnabled={payer.kind === "injected"}`. `onGift` with `pay === "usdc"`:
    - **account**: `from = payer.wallet`, `assertPayBalance(from, amount, "account")`, `sign = payer.sign`
    - **injected**: no `window.ethereum` → `Error("No wallet found. Install a browser wallet to send a gift.")`. Otherwise `ensureInjectedChain(window.ethereum, getChainId())`, `from = await connectWallet()`, `assertPayBalance(from, amount, "wallet")`, `sign = injectedSigner(window.ethereum, from)`.
    - then `txHash = await sendGaslessGift({ donor: from, deposit: buildDepositParams({ ...fields, amount: 0n }, nowSec), swap: { tokenIn: payToken, amountIn: req.amount, minStockOut: req.minStockOut ?? 1n, fee: DEFAULT_POOL_FEE, deadline: nowSec + BigInt(SWAP_DEADLINE_SECONDS) } }, sign)` and return `{ txHash, confirmed: waitForTx(txHash) }`. `pay === "stock"` keeps today's injected `depositGift` path.

- [ ] **Step 1: Write the failing tests**

- `gasless-gift.test.ts`:
  - `"signs the permit then SwapGiftAuth and posts /api/gift"`: the fake `sign` records payloads → `[0].primaryType === "Permit"`, `[1].primaryType === "SwapGiftAuth"`, `[1].domain.chainId === 84532`, `[1].message.handleHash === handleHash("okkots","alice")`; the fetch body `donor`, `permitSig`, `giftSig` match; returns `txHash`
  - `"throws the relay's error message"` (503 body)
- `injected.test.ts`:
  - `"switches to 0x14a34"`
  - `"adds Base Sepolia on 4902 and switches again"`: call order `switch, add, switch`
  - `"rethrows a user rejection (4001)"`
  - `"injectedSigner sends eth_signTypedData_v4 with the JSON payload"`
- `creator-gift-widget.test.tsx`: `vi.mock("../components/ui/gift-widget/gift-widget")` to capture props, then call the captured `onGift` with a USDC `GiftRequest`.
  - Account payer: `readStockBalance` (mocked `../lib/swap`) → 100 USDC; `sendGaslessGift` mocked → donor = account wallet, and `stockEnabled === false` was passed.
  - Account payer with balance 1 USDC and amount 5 USDC: rejects with the exact account message, and `sign` is never called.
  - Injected payer: `wallet_switchEthereumChain` is called before any `eth_signTypedData_v4`; low balance → the exact wallet message.
- `gift-widget.test.tsx`: `"stockEnabled=false leaves only USDC in the pay menu"`, asserting the `You pay` PickMenu button is disabled.

- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/gasless-gift.test.ts test/injected.test.ts test/creator-gift-widget.test.tsx test/gift-widget.test.tsx`
- [ ] **Step 3: Implement.** `CreatorGiftPage` (still on the localStorage registry until Task 12) passes `payer={{ kind: "injected" }}`, so the tree compiles.
- [ ] **Step 4: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/lib/gasless-gift.ts frontend/lib/injected.ts frontend/lib/balances.ts frontend/components/CreatorGiftWidget.tsx frontend/components/ui/gift-widget/gift-widget.tsx frontend/components/CreatorGiftPage.tsx frontend/test/gasless-gift.test.ts frontend/test/injected.test.ts frontend/test/creator-gift-widget.test.tsx frontend/test/gift-widget.test.tsx
git commit -m "feat(web): gasless USDC gifts from the account wallet or an injected wallet"
```

---

### Task 12: Gift page `/[username]` from the registry

**Files:**
- Modify: `frontend/components/CreatorGiftPage.tsx`, `frontend/components/landing/start-gift-form.tsx`, `frontend/package.json` + `frontend/bun.lock` (`react-qr-code`)
- Create: `frontend/components/GiftPaySection.tsx`, `frontend/lib/deeplinks.ts`
- Test: `frontend/test/gift-page.test.tsx`, `frontend/test/deeplinks.test.ts`, `frontend/test/landing-redesign.test.tsx`

**Interfaces:**
- Consumes:
  - `lookupCreator`, `CreatorProfile` (Task 4)
  - `useSession` (Task 10)
  - `CreatorGiftWidget` + `GiftPayer` (Task 11), `readAccountBalances` (Task 11)
  - `readWishlist` (`lib/escrow.ts`), `validateUsername`, `getFeaturedStocks` (`lib/registry.ts`)
- Produces:
  - `lib/deeplinks.ts`: `function walletDeepLinks(pageUrl: string): { metamask: string; coinbase: string }`
    - metamask = `"https://metamask.app.link/dapp/" + pageUrl without its scheme`
    - coinbase = `"https://go.cb-w.com/dapp?cb_url=" + encodeURIComponent(pageUrl)`
  - `CreatorGiftPage({ handle })`, states:
    - **loading**: `Looking up @<handle>…`
    - **not found**: h1 `@<name> is not registered on okkots` and a link `Create @<name>` → `/dashboard`, no widget
    - **error**: `role="alert"` with the message
    - **found**: hero with h1 `displayName || username`, `@username`, bio; `readWishlist(profile.handleHash)` (failure → none); then `<GiftPaySection username wishlist />`
  - `GiftPaySection({ username, wishlist })`:
    - **signed in** (`session.user`): a line `Paying from your okkots account · $<usdc> test USDC` (`readAccountBalances`) and the widget with `payer={{ kind: "account", wallet, sign: session.signTypedData }}`.
    - **otherwise**: the widget with `payer={{ kind: "injected" }}`, plus a `Sign in with email` button (`session.login`).
    - **otherwise, with no `window.ethereum`** (checked in an effect): a `Pay from a wallet app` panel with:
      - a `react-qr-code` `<QRCode value={pageUrl} />` wrapped in `data-testid="wallet-qr"` (`hidden md:block`)
      - anchors `Open in MetaMask` and `Open in Coinbase Wallet` (`walletDeepLinks(pageUrl)`)
      - the hint `Your wallet needs mockUSDC on Base Sepolia.`
    - `pageUrl = window.location.origin + "/" + username`.
  - `giftHref(raw: string): { href?: string; error?: string }`. It is `validateUsername`'s error, or `` `/${handle}` ``, with no registry lookup. The landing helper copy becomes `Enter a creator's okkots username, like /alice.`

- [ ] **Step 1: Install the QR library.** `cd frontend && bun add react-qr-code`. `package.json` and `bun.lock` update, and nothing else.

- [ ] **Step 2: Write the failing tests**

- `deeplinks.test.ts`: `walletDeepLinks("https://okkots.alibar.xyz/alice")` → `metamask === "https://metamask.app.link/dapp/okkots.alibar.xyz/alice"` and `coinbase === "https://go.cb-w.com/dapp?cb_url=https%3A%2F%2Fokkots.alibar.xyz%2Falice"`.
- `gift-page.test.tsx`: mock `../lib/names` `lookupCreator`, `../lib/session` `useSession`, `../lib/escrow` `readWishlist`/`readFeedPrice`, `../lib/balances` `readAccountBalances`, and `../components/CreatorGiftWidget` to a stub rendering `payer.kind`.
  - `"renders the registry profile"`: h1 `Kai`, text `@kai`, bio
  - `"shows not found with a create link for an unknown name"`
  - `"signed out without a wallet shows the QR and both deep links"`: hrefs as above with the jsdom origin
  - `"signed out with an injected wallet hides the QR"`
  - `"signed in pays from the account and shows its balance"`: `$50.00 test USDC`, stub shows `account`, no `wallet-qr`
  - `"surfaces a lookup error"`
- `landing-redesign.test.tsx`: replace the registry-based cases:
  - `giftHref("@Alice")` → `{ href: "/alice" }`
  - `giftHref("ab").error` is the format error
  - `CreatorGiftPage` render cases now mock `lookupCreator`

- [ ] **Step 3: Run, expect FAIL.** `cd frontend && npx vitest run test/gift-page.test.tsx test/deeplinks.test.ts test/landing-redesign.test.tsx`
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 6: Commit**

```bash
git add frontend/components/CreatorGiftPage.tsx frontend/components/GiftPaySection.tsx frontend/components/landing/start-gift-form.tsx frontend/lib/deeplinks.ts frontend/package.json frontend/bun.lock frontend/test/gift-page.test.tsx frontend/test/deeplinks.test.ts frontend/test/landing-redesign.test.tsx
git commit -m "feat(web): registry-backed gift pages with account and wallet-app pay paths"
```

---

### Task 13: Dashboard cards: onboarding, profile, wallet, wishlist

**Files:**
- Create: `frontend/components/dashboard/OnboardingCard.tsx`, `ProfileCard.tsx`, `WalletCard.tsx`, `WishlistCard.tsx`
- Test: `frontend/test/dashboard-cards.test.tsx`

**Interfaces:**
- Consumes:
  - `Session` (Task 10)
  - `validateUsername`, `validateProfile`, `getFeaturedStocks` (Task 4)
  - `readNamesNonce`, `registerTypedData`, `setProfileTypedData`, `namesDomain`, `lookupCreator` (Task 4)
  - `getNamesAddress`, `getChainId` (`lib/chain.ts`)
  - `requestFaucet`, `BALANCES_CHANGED_EVENT` (Task 7)
  - `readAccountBalances` (Task 11)
  - the routes from Tasks 6 and 9
- Produces (all four take `session: Session`):
  - `OnboardingCard({ session, onRegistered }: { session: Session; onRegistered(username: string): void })`
    - Labelled inputs `Username`, `Display name`, `Bio`; submit button `Create my page` (`Creating…` while busy).
    - Validation errors render in `role="alert"` without signing.
    - Flow: `nonce = readNamesNonce(wallet)`, `deadline = now + 600`, `sig = session.signTypedData(registerTypedData({ name, owner: wallet, displayName, bio, nonce, deadline }, namesDomain(getNamesAddress(), getChainId())))`, then POST `/api/register` with a bearer and `{ name, displayName, bio, deadline: String(deadline), signature: sig }`.
    - On 200: `await session.refreshUsername()` then `onRegistered(name)`. Otherwise show `body.error`.
  - `ProfileCard({ session, username })`
    - Loads `lookupCreator(username)` into `Display name` / `Bio`; `Save profile` signs `SetProfile` and POSTs `/api/profile`; the success text is `Profile saved`.
    - Keeps the `Copy gift link` and `Open gift page` (`/${username}`) actions from `UsernameCard`.
  - `WalletCard({ session })`
    - Shows the short wallet, `mockUSDC $<2dp>` and `AAPLt <amount>` from `readAccountBalances`, and refetches on `BALANCES_CHANGED_EVENT`.
    - A `Get 50 test USDC` button runs `requestFaucet(session.getAccessToken)`, with exact copy:
      - granted → `Sent 50 test USDC to your account.` (then refetch)
      - already-claimed → `Your 50 test USDC was already sent to this account.`
      - error → `role="alert"` with the error
  - `WishlistCard({ session })`
    - A select labelled `Stock you'd like` with options `No preference` (zero address) plus `getFeaturedStocks()`; `Save wishlist` POSTs `/api/wishlist { token }`; success text `Wishlist saved`.

- [ ] **Step 1: Write the failing tests** in `dashboard-cards.test.tsx`. Session fixture: `signTypedData`, `getAccessToken` → `"tok"`, `refreshUsername` as `vi.fn`s; `user = { wallet: W }`. Env `NEXT_PUBLIC_NAMES_ADDRESS`, `NEXT_PUBLIC_CHAIN_ID=84532`. Mock `../lib/names` reads and `../lib/balances`; stub `fetch`.
  - `"registers '@Kaito' as kaito"`: the signed payload has `primaryType === "Register"`, `message.name === "kaito"`, `message.owner === W`, `domain.chainId === 84532`; fetch `/api/register` with header `authorization: "Bearer tok"`; then `refreshUsername` then `onRegistered("kaito")`.
  - `"blocks 'ab' before signing"`.
  - `"shows the server's 409 message"`.
  - `"saves the profile through /api/profile with a SetProfile signature"`.
  - `"shows balances and grants the faucet"`: `12_500_000n` → `$12.50`; click → fetch `/api/faucet` → success copy; `readAccountBalances` called twice.
  - `"says when the faucet was already used"`: 409.
  - `"refetches balances on the balances-changed event"`.
  - `"saves the wishlist token"`.
- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/dashboard-cards.test.tsx`
- [ ] **Step 3: Implement** in the existing card style (`rounded-[36px] bg-card`, `IconBadge`).
- [ ] **Step 4: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/components/dashboard/OnboardingCard.tsx frontend/components/dashboard/ProfileCard.tsx frontend/components/dashboard/WalletCard.tsx frontend/components/dashboard/WishlistCard.tsx frontend/test/dashboard-cards.test.tsx
git commit -m "feat(web): studio onboarding, profile, wallet and wishlist cards"
```

---

### Task 14: Dashboard page on the registry

**Files:**
- Modify: `frontend/app/dashboard/page.tsx`, `frontend/components/dashboard/StudioShell.tsx`, `frontend/components/dashboard/PositionsSection.tsx`
- Delete: `frontend/components/dashboard/UsernameCard.tsx`
- Test: `frontend/test/dashboard.test.tsx` (rewrite the identity and registration cases)

**Interfaces:**
- Consumes: Task 13 cards; `Session`; `handleHash`; `readPortfolio`; the `indexerQuery` and `IncomingGiftsSection`, `StatsGrid`, `OverlayWidgetCard`, `QuickGiftLinkCard` as today.
- Produces:
  - `StudioShellProps` gains `tabs?: StudioTab[]` (default all five); the nav renders only the listed tabs.
  - `PositionsSectionProps`: `onConnect?` becomes optional, and `canRefund?: boolean` is added (default `true`). With `canRefund === false`, the refund buttons are hidden and the text reads `Refunds go back to the sending wallet; refunding from your account wallet isn't available yet.`
  - `fetchPositions(sender: Address): Promise<{ positions: Position[]; giftsSent: number }>`:
    - query 1 `Positions($sender: String!)` with `giftsSent: GiftEntity(where: { sender: { _eq: $sender } })` (no handle filter) and `contributions: ContributionEntity(where: { contributor: { _eq: $sender } })`
    - query 2, only when contributions exist: `PotEntity(where: { id: { _in: $ids } }) { id expiry token }` with `$ids: [String!]!`
    - `$sender = getAddress(sender)`
  - Page states, privy mode:
    - `!session.ready` → `loading`
    - `!session.authenticated` → a card with button `Sign in with email` (`session.login`)
    - `authenticated && (!session.user || !session.usernameReady)` → `Setting up your account…`
    - user **without** username → `StudioShell tabs={["overview","positions"]}`. Overview = `OnboardingCard` + `WalletCard` + `PositionsSection` (embedded wallet, `canRefund={false}`). `onRegistered` switches to the creator view.
    - user **with** username → all tabs, keyed to `handleHash("okkots", username)`. Overview = StatsGrid, attention, QuickGiftLinkCard, recent, OverlayWidgetCard, `WalletCard`, `PositionsSection` (`canRefund={false}`). Profile tab = `ProfileCard` + `WishlistCard` + `QuickGiftLinkCard`. `creatorHref = /${username}`.
  - Dev mode (no Privy): identity from `?username=` (labelled `dev session — identity from ?username=, unverified`), read-only: no onboarding, wallet or faucet; PositionsSection keeps its injected Connect/refund behaviour.

- [ ] **Step 1: Rewrite the failing tests** in `dashboard.test.tsx` (mock `../lib/names`, `../lib/balances`, `../lib/faucet`, and the Task 13 cards' network calls via `fetch` stubs):
  - Keep the indexer-unconfigured notice, skeleton, refund revert reason (dev mode), incoming gifts and read-failure cases, switching them to `nav.params = { username: "alice" }`.
  - `"asks a signed-out visitor to sign in with email"`
  - `"shows account setup while the wallet or username is pending"`
  - `"a signed-in account without a username gets onboarding, wallet and sent gifts, and only two tabs"`: the nav has `Overview` and `Sent & refunds` and no `Overlay`
  - `"a creator's studio reads the okkots handle hash"`: `readPortfolio` called with `handleHash("okkots","alice")`; the Overlay tab shows `/overlay/okkots/alice`
  - `"sent gifts are read for the embedded wallet across handles"`: the captured query has no `handleHash` and `variables.sender === getAddress(wallet)`
  - Delete the old `"registers an okkots-only username…"` localStorage test
- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/dashboard.test.tsx`
- [ ] **Step 3: Implement; delete `UsernameCard.tsx`.**
- [ ] **Step 4: Full suite and tsc.** PASS; ≤ 7.
- [ ] **Step 5: Commit**

```bash
git add frontend/app/dashboard/page.tsx frontend/components/dashboard frontend/test/dashboard.test.tsx
git commit -m "feat(web): creator studio keyed to the on-chain username, with a viewer view"
```

---

### Task 15: Claim pages for the signed-in owner

**Files:**
- Modify: `frontend/app/claim/[giftId]/page.tsx`, `frontend/app/claim/pot/[potId]/page.tsx`
- Test: `frontend/test/claim-page.test.tsx`, `frontend/test/pot-claim.test.tsx` (new cases only; do not add tsc errors to these files)

**Interfaces:**
- Consumes: `useSession` (Task 10); `POST /api/claim` (Tasks 8, 9); `handleHash`; `readGift`, `readPot`.
- Produces, behaviour only:
  - **Gift claim, privy mode:**
    - Not authenticated: button `Sign in to claim` (`session.login`) and the note `Sign in with the email account that owns @<gift.handle>.`
    - Signed in with a username whose `handleHash("okkots", username) !== gift.handleHash`, or with no username: the text `This gift is for @<gift.handle>. You're signed in as @<username>, which doesn't own that username.` (no username: `…as an account with no username yet…`), and the claim button disabled.
    - Owner: button `Claim gift` POSTs `{ giftId }` with a bearer. 200 → `Claimed to your account wallet` plus `Sent: <txHash>`; non-200 → `role="alert"` with `body.error`.
    - No `window.ethereum` needed.
  - **Gift claim, dev mode:** unchanged (voucher + `submitClaimCall`).
  - **Pot page, privy mode:** when authenticated, `pot.status === "PENDING"` and the milestone stage is absent, `NONE` or `DISPUTED`, show a button `Claim as creator` that POSTs `{ potId }` with a bearer → `Sent: <txHash>` or the error. The existing finalize/claimResolvedPot buttons are unchanged.

- [ ] **Step 1: Add the failing tests**
  - `claim-page.test.tsx`, with `useSession` mocked to a privy session:
    - `"an owner claims through the relayed route without a wallet"`: no `window.ethereum`; fetch called with `{ giftId }` and a bearer; tx hash shown
    - `"explains when the signed-in username does not own the gift"`: username `bob`, gift for okkots/alice; the button is disabled and fetch is not called
    - `"asks a signed-out visitor to sign in"`
    - Keep the three dev-mode paymaster cases.
  - `pot-claim.test.tsx`:
    - `"offers Claim as creator for a signed-in account on a pot with no proposal"`, posting `{ potId }`
    - `"no creator claim while a proposal is live"` (`PROPOSED`)
- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/claim-page.test.tsx test/pot-claim.test.tsx`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Full suite and tsc.** PASS; the count stays ≤ the Task 14 count.
- [ ] **Step 5: Commit**

```bash
git add "frontend/app/claim/[giftId]/page.tsx" "frontend/app/claim/pot/[potId]/page.tsx" frontend/test/claim-page.test.tsx frontend/test/pot-claim.test.tsx
git commit -m "feat(web): gasless claims for the signed-in username owner"
```

---

### Task 16: Remove the social identity leftovers

**Files:**
- Delete: `frontend/app/gift/[platform]/[handle]/page.tsx`, `frontend/components/GiftForm.tsx`, `frontend/test/gift-form.test.tsx`, `frontend/test/usdc-gift.test.tsx` (GiftForm's gasless path is covered by `gasless-gift.test.ts`)
- Modify:
  - `frontend/lib/registry.ts`: delete `CreatorProfile`, `STORAGE_KEY`, `DEFAULT_SEED`, `memoryStore`, `safeLocalStorage`, `readMergedStore`, `persistStore`, `getCreatorProfile`, `isRegisteredUsername`, `registerUsername`, `listRegisteredCreators`, `resetRegistryForTests`. Keep `OKKOTS_PLATFORM`, the featured stocks, and the Task 4 rules.
  - `frontend/app/overlay/[platform]/[handle]/page.tsx`: `notFound()` unless `platform === "okkots"`.
  - `frontend/app/page.tsx` and `frontend/app/layout.tsx`: copy.
  - `frontend/lib/gift.ts`: the header comment drops GiftForm.
- Test: `frontend/test/cleanup.test.ts`

**Interfaces:**
- Consumes: everything above. No new exports.
- Copy rules for `app/page.tsx` and `app/layout.tsx` (exact wording is the builder's): every "social login" / "X or Twitch login" / "claimed with a Twitch login" claim becomes email sign-in. Examples: step meta `one email sign-in`; body `They sign in with email to claim. Shares and a receipt NFT land.`; the layout description `…they claim it with an email sign-in, and chat watches it grow on stream.`. The Twitch/YouTube/Kick glyph cards stay (they're about where the overlay runs), but the Twitch card description becomes `Your gift overlay as a Twitch browser source.`.

- [ ] **Step 1: Write the failing `test/cleanup.test.ts`**
  - `"the social gift route is gone"`: `existsSync(path.join(process.cwd(), "app/gift"))` is false
  - `"the registry no longer exports a local username store"`: `import * as registry from "../lib/registry"`, and none of `registerUsername`, `getCreatorProfile`, `isRegisteredUsername`, `resetRegistryForTests` is `in registry`
  - `"the landing page makes no social-login claims"`: render `app/page` (as `scaffold.test.tsx` does) and `document.body.textContent` doesn't match `/social login|X or Twitch|Twitch login|Twitch account/i`
  - `"the overlay 404s for non-okkots platforms"`: `await expect(OverlayPage({ params: Promise.resolve({ platform: "x", handle: "alice" }) })).rejects.toThrow()`
- [ ] **Step 2: Run, expect FAIL.** `cd frontend && npx vitest run test/cleanup.test.ts`
- [ ] **Step 3: Delete and edit.** Then `grep -rnE 'registerUsername|getCreatorProfile|isRegisteredUsername|resetRegistryForTests|GiftForm|"/gift/|`/gift/' frontend/app frontend/components frontend/lib frontend/test` prints nothing. (`/api/gift` is unaffected.)
- [ ] **Step 4: Full verification**

Run: `cd frontend && npx vitest run && npx tsc --noEmit 2>&1 | grep -c "error TS" && npx next build`
Expected: PASS. The tsc count is ≤ 5 (the 2 `gift-form.test.tsx` errors are gone with the file). `next build` succeeds.

Then: `cd ../backend && bun run config && bun run codegen && bun run test && bun run lint`, and `cd ../contracts && forge test`. All PASS.
- [ ] **Step 5: Commit**

```bash
git add -A frontend
git commit -m "feat(web): drop X/Twitch gift routes, GiftForm and the local username store"
```

---

### OPERATOR CHECKPOINT OP-3: Privy, Vercel env and preview deploy (main session with the user)

1. Privy dashboard:
   - enable **Email** login and disable X/Twitch
   - enable **Embedded wallets → Ethereum**
   - allowed origins include `okkots.alibar.xyz` and the Vercel preview domain
2. Vercel project env (Preview and Production):
   - set `NEXT_PUBLIC_INDEXER_HTTP` = **INDEXER_HTTP** (OP-2)
   - set `NEXT_PUBLIC_INDEXER_WS` = **INDEXER_WS** (OP-2)
   - set `NEXT_PUBLIC_NAMES_ADDRESS` = **NAMES_ADDRESS** (OP-1)
   - confirm `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `SIGNER_PK`, `RELAYER_PK`, `NEXT_PUBLIC_CHAIN_ID=84532` are present
   - `NEXT_PUBLIC_*` are build-time, so redeploy after changing them
3. Push the branch and deploy a preview. The values that come back are the **preview URL**, consumed by OP-4.

### OPERATOR CHECKPOINT OP-4: end-to-end on Base Sepolia (main session with the user)

On the preview URL:
1. Sign in with email account A from the landing page → lands on `/dashboard`. The faucet grants 50 mockUSDC (WalletCard shows `$50.00`). Register username **`alice`** (display name `Alice`, bio `Streaming tech & markets. Gift a slice of a tokenized stock instead of a tip.`). This is the demo creator the landing page links to, and the relayer pays the gas.
2. Sign in with email account B in another browser profile; the faucet funds it. "Get 50 test USDC" then answers "already sent".
3. As B, open `/alice` and gift $5 with mockUSDC: two silent signatures, relayed by `/api/gift`, tx on sepolia.basescan.org.
4. As A, the overlay `/overlay/okkots/alice` and the dashboard's incoming gifts both show the gift.
5. As A, claim from `/claim/<giftId>`: relayed; AAPLt lands in A's embedded wallet; the receipt NFT link works. As B, the same claim page explains B doesn't own `@alice`.
6. Check the relayer's balance afterwards (`cast balance 0xd0589Ed7E32C045eD599A92b00057A096b96935a --rpc-url https://sepolia.base.org --ether`) and note the per-flow gas.

Then open the PR (`gh pr create`), body ending with the attribution line from the session reminder.
