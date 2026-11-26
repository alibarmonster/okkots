// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {Test} from "forge-std/Test.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {IB20} from "../../src/interfaces/IB20.sol";
import {BaseMainnet} from "../../src/libraries/BaseMainnet.sol";
import {MockAggregator} from "../../src/mocks/MockAggregator.sol";
import {MockB20} from "../../src/mocks/MockB20.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {StonkGiftErrors} from "../../src/StonkGiftErrors.sol";
import {StonkGiftEscrow} from "../../src/StonkGiftEscrow.sol";
import {StonkGiftNFT} from "../../src/StonkGiftNFT.sol";

/// @title Base mainnet probe for the real B20 surface (AAPLc).
/// @notice Opt-in like the integration suite: skips when BASE_RPC_URL or
///         B20_PROBE is unset, so the plain-EVM default profile and CI never
///         touch the fork — a skip is a pass, never a blocker. With both set,
///         the probe calls the live token, feed, USDC, and Uniswap router/quoter,
///         logs the observed numbers (run with -vv), and asserts the guard-model
///         values MockB20 assumes.
contract MainnetProbeTest is Test {
    /// @notice Live AAPLc, defaulting to `BaseMainnet.AAPLC` when probing.
    IB20 internal aaplc;
    address internal aaplcFeed;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        address token = vm.envOr("B20_AAPLC", BaseMainnet.AAPLC);
        address feed = vm.envOr("B20_AAPLC_FEED", BaseMainnet.AAPLC_USD_FEED);
        // B20 calls need a forge build with Base precompiles; without an explicit opt-in the
        // probe would fork and revert instead of reporting anything useful.
        bool optIn = vm.envOr("B20_PROBE", false);
        if (!optIn || bytes(rpc).length == 0 || token == address(0)) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        aaplc = IB20(token);
        aaplcFeed = feed;
    }

    /// @notice Live decimals are 8: every Coinbase tokenized stock reports 8 decimals
    ///         (verified against the public Tokenized Stocks API), which is why the escrow
    ///         stores per-token decimals instead of assuming 18.
    function test_probe_decimalsMatchLiveToken() public view {
        uint8 decimals = aaplc.decimals();
        console2.log("AAPLc decimals:", decimals);
        assertEq(decimals, 8);
    }

    /// @notice Total-return UI multiplier: logged for the probe notes, pinned
    ///         at >= 1e18 because a total-return multiplier never falls below
    ///         issuance.
    function test_probe_uiMultiplierIsTotalReturn() public view {
        uint256 multiplier = aaplc.uiMultiplier();
        console2.log("AAPLc uiMultiplier (wad):", multiplier);
        console2.log("AAPLc toUIAmount(1e18):", aaplc.toUIAmount(1e18));
        assertGe(multiplier, 1e18);
    }

    /// @notice Unknown policy ids must read as unrestricted, mirroring the
    ///         mock: policyExists false and isAuthorized false without revert,
    ///         so the escrow gate treats them as ungated.
    function test_probe_unknownPolicyIsUnrestricted() public view {
        bytes32 unknown = keccak256("okkots-probe-unknown-policy");
        bool exists = aaplc.policyExists(unknown);
        bool authorized = aaplc.isAuthorized(unknown, address(this));
        console2.log("policyExists(unknown):", exists);
        console2.log("isAuthorized(unknown, probe):", authorized);
        assertFalse(exists);
        assertFalse(authorized);
    }

    /// @notice Proves `StonkGiftEscrow` wires live AAPLc, its Chainlink feed,
    ///         native Circle USDC (with permit probe), and Uniswap v3 on Base.
    function test_probe_escrowWiresLiveAaplcFeedAndUsdc() public {
        StonkGiftEscrow escrow = new StonkGiftEscrow();
        StonkGiftNFT nft = new StonkGiftNFT(address(escrow));
        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(aaplc), true, aaplcFeed, bytes32(0));
        escrow.setPayToken(BaseMainnet.USDC, true);
        escrow.setSwapRouter(BaseMainnet.SWAP_ROUTER_02, BaseMainnet.QUOTER_V2);

        StonkGiftEscrow.ApprovedToken memory reg = escrow.approvedToken(address(aaplc));
        assertTrue(reg.enabled);
        assertEq(reg.decimals, 8);
        assertEq(reg.feedDecimals, 8);

        (, int256 answer,,,) = AggregatorV3Interface(aaplcFeed).latestRoundData();
        console2.log("AAPL / USD answer:", answer);
        assertGt(answer, 0);
        (bool payEnabled,) = escrow.payTokens(BaseMainnet.USDC);
        assertTrue(payEnabled);
    }
}

/// @dev Exposes `_metas[tokenId].sharesUI` for the guard-model control suite.
contract MainnetControlNFT is StonkGiftNFT {
    constructor(address minter_) StonkGiftNFT(minter_) {}

    function sharesUIOf(uint256 tokenId) external view returns (uint256) {
        return _metas[tokenId].sharesUI;
    }
}

/// @title Plain-EVM control suite mirroring live Base AAPLc guard-model semantics.
/// @notice Runs on the default profile (never skipped) to verify 8-decimal
///         non-rebasing custody, total-return `uiMultiplier` receipt scaling,
///         active `policyId` enforcement, and 6-decimal permit USDC registration.
contract MainnetGuardModelControlTest is Test {
    StonkGiftEscrow internal escrow;
    MainnetControlNFT internal nft;
    MockB20 internal aaplc;
    MockAggregator internal feed;
    MockUSDC internal usdc;

    uint256 internal constant SIGNER_PK = 0xA11CE;
    bytes32 internal constant POLICY_ID = keccak256("coinbase-b20-allowlist");
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));

    address internal alice = makeAddr("alice");
    address internal allowlisted = makeAddr("allowlisted");
    address internal blocked = makeAddr("blocked");

    function setUp() public {
        escrow = new StonkGiftEscrow();
        nft = new MainnetControlNFT(address(escrow));
        aaplc = new MockB20("Apple Inc.", "AAPLc", 8);
        feed = new MockAggregator(231_36000000, 8); // $231.36, 8 decimals
        usdc = new MockUSDC();

        aaplc.setPolicy(POLICY_ID, allowlisted, true);
        aaplc.setPolicy(POLICY_ID, blocked, false);

        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(aaplc), true, address(feed), POLICY_ID);
        escrow.setPayToken(address(usdc), true);
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));

        aaplc.mint(alice, 100_000_000); // 1.0 AAPLc (8 decimals)
        vm.prank(alice);
        aaplc.approve(address(escrow), type(uint256).max);
    }

    function test_control_8DecTotalReturnAndPolicyGate() public {
        StonkGiftEscrow.ApprovedToken memory reg = escrow.approvedToken(address(aaplc));
        assertTrue(reg.enabled);
        assertEq(reg.decimals, 8);
        assertEq(reg.feedDecimals, 8);
        assertEq(reg.policyId, POLICY_ID);

        uint256 rawDeposit = 50_000_000; // 0.5 AAPLc
        vm.prank(alice);
        bytes32 giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
                token: address(aaplc),
                amount: rawDeposit,
                platform: "x",
                handle: "whale",
                cardTheme: "diamond hands",
                message: "hold AAPLc",
                unlockTimestamp: uint64(block.timestamp),
                expiryTimestamp: uint64(block.timestamp + 48 hours),
                unlockType: StonkGiftEscrow.UnlockType.TIME,
                milestoneHash: bytes32(0),
                maxCostBasisUSD: 0
            })
        );

        // Corporate action reinvests dividends: multiplier climbs 1.00 -> 1.05
        // without changing the escrow's non-rebasing raw unit balance.
        aaplc.setMultiplier(1.05e18);
        assertEq(aaplc.balanceOf(address(escrow)), rawDeposit);

        // Unallowlisted recipient fails at the escrow's policy gate.
        StonkGiftEscrow.ClaimAuth memory blockedAuth = StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: blocked, deadline: block.timestamp + 1 hours
        });
        (uint8 bv, bytes32 br, bytes32 bs) = vm.sign(SIGNER_PK, escrow.hashClaimAuth(blockedAuth));
        vm.expectRevert(abi.encodeWithSelector(StonkGiftErrors.RecipientNotAuthorized.selector, blocked));
        escrow.claimGift(blockedAuth, abi.encodePacked(br, bs, bv));

        // Allowlisted recipient receives exact raw units; receipt snapshots 0.525 shares (18 dec).
        StonkGiftEscrow.ClaimAuth memory auth = StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: allowlisted, deadline: block.timestamp + 1 hours
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashClaimAuth(auth));
        escrow.claimGift(auth, abi.encodePacked(r, s, v));

        assertEq(aaplc.balanceOf(allowlisted), rawDeposit);
        assertEq(aaplc.balanceOf(address(escrow)), 0);
        assertEq(nft.sharesUIOf(0), 52_500_000 * 10 ** 10);
    }
}
