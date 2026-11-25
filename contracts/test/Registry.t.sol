// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {StonkGiftErrors} from "../src/StonkGiftErrors.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";

contract RegistryTest is Test {
    StonkGiftEscrow internal escrow;
    MockB20 internal token;
    MockAggregator internal feed;
    address internal rando = makeAddr("rando");
    bytes32 internal policyId = bytes32("pot-policy");
    uint256 internal constant SIGNER_PK = 0xA11CE;
    address internal alice = makeAddr("alice");
    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));

    function setUp() public {
        escrow = new StonkGiftEscrow();
        // real mocks: registration reads `decimals()` and `policyExists` off
        // the token and the feed's own decimals off the aggregator, so both
        // must be wired before the registry entry is written
        token = new MockB20("AAPLt", "AAPL", 18);
        token.setPolicy(policyId, rando, true);
        feed = new MockAggregator(100e8, 8);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);
        escrow.setTrustedSigner(vm.addr(SIGNER_PK));
    }

    function test_setApprovedToken_emitsAndStores() public {
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.ApprovedTokenSet(address(token), true, address(feed), policyId, 18);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);

        StonkGiftEscrow.ApprovedToken memory stored = escrow.approvedToken(address(token));
        assertTrue(stored.enabled);
        assertEq(stored.feed, address(feed));
        assertEq(stored.policyId, policyId);
        assertEq(stored.feedDecimals, 8);
        assertEq(stored.decimals, 18);
    }

    function test_setApprovedToken_onlyOwner() public {
        vm.prank(rando);
        vm.expectRevert(StonkGiftErrors.NotOwner.selector);
        escrow.setApprovedToken(address(token), true, address(feed), policyId);
    }

    /// @dev Signed wishlist authorization for `token` under `HANDLE_HASH`.
    function _wish(address token_) internal view returns (bytes memory) {
        StonkGiftEscrow.WishlistAuth memory auth = StonkGiftEscrow.WishlistAuth({
            handleHash: HANDLE_HASH,
            token: token_,
            deadline: block.timestamp + 1 hours
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashWishlistAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Wishlist auth with a custom deadline.
    function _wishAt(address token_, uint256 deadline) internal view returns (bytes memory) {
        StonkGiftEscrow.WishlistAuth memory auth =
            StonkGiftEscrow.WishlistAuth({handleHash: HANDLE_HASH, token: token_, deadline: deadline});
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, escrow.hashWishlistAuth(auth));
        return abi.encodePacked(r, s, v);
    }

    function _wishAuth(address token_, uint256 deadline)
        internal
        pure
        returns (StonkGiftEscrow.WishlistAuth memory)
    {
        return StonkGiftEscrow.WishlistAuth({handleHash: HANDLE_HASH, token: token_, deadline: deadline});
    }

    function test_setStockWishlist_recordsAndEmits() public {
        StonkGiftEscrow.WishlistAuth memory auth = _wishAuth(address(token), block.timestamp + 1 hours);
        vm.expectEmit(true, true, true, true);
        emit StonkGiftEscrow.StockWishlisted(HANDLE_HASH, address(token));
        // anyone may submit: the voucher, not the caller, is the authority
        vm.prank(rando);
        escrow.setStockWishlist(auth, _wish(address(token)));

        assertEq(escrow.wishlistOf(HANDLE_HASH), address(token));
    }

    function test_setStockWishlist_clearsWithZeroToken() public {
        StonkGiftEscrow.WishlistAuth memory auth = _wishAuth(address(token), block.timestamp + 1 hours);
        escrow.setStockWishlist(auth, _wish(address(token)));

        StonkGiftEscrow.WishlistAuth memory clear = _wishAuth(address(0), block.timestamp + 1 hours);
        escrow.setStockWishlist(clear, _wish(address(0)));
        assertEq(escrow.wishlistOf(HANDLE_HASH), address(0));
    }

    function test_setStockWishlist_expiredVoucherReverts() public {
        // sign before expectRevert: the hash staticcall would consume it
        bytes memory sig = _wishAt(address(token), block.timestamp - 1);
        StonkGiftEscrow.WishlistAuth memory auth = _wishAuth(address(token), block.timestamp - 1);
        vm.expectRevert(StonkGiftErrors.Expired.selector);
        escrow.setStockWishlist(auth, sig);
    }

    function test_setStockWishlist_wrongSignerReverts() public {
        StonkGiftEscrow.WishlistAuth memory auth = _wishAuth(address(token), block.timestamp + 1 hours);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, escrow.hashWishlistAuth(auth));
        vm.expectRevert(StonkGiftErrors.InvalidSignature.selector);
        escrow.setStockWishlist(auth, abi.encodePacked(r, s, v));
    }

    function test_setStockWishlist_unapprovedTokenReverts() public {
        MockB20 other = new MockB20("Other", "Oth", 18);
        bytes memory sig = _wish(address(other));
        StonkGiftEscrow.WishlistAuth memory auth = _wishAuth(address(other), block.timestamp + 1 hours);
        vm.expectRevert(StonkGiftErrors.TokenNotApproved.selector);
        escrow.setStockWishlist(auth, sig);
    }

    function test_wishlist_isAdvisoryForDeposits() public {
        // the streamer asked for this token…
        StonkGiftEscrow.WishlistAuth memory auth = _wishAuth(address(token), block.timestamp + 1 hours);
        escrow.setStockWishlist(auth, _wish(address(token)));

        // …but a gifter may still deposit a different approved token
        MockB20 other = new MockB20("MSFt", "MSFT", 18);
        MockAggregator otherFeed = new MockAggregator(300e8, 8);
        other.setPolicy(policyId, rando, true);
        escrow.setApprovedToken(address(other), true, address(otherFeed), policyId);
        other.mint(alice, 1000e18);
        vm.startPrank(alice);
        other.approve(address(escrow), type(uint256).max);
        bytes32 giftId = escrow.depositGift(
            StonkGiftEscrow.DepositParams({
                token: address(other),
                amount: 5e18,
                platform: "x",
                handle: "whale",
                cardTheme: "neon",
                message: "gm",
                unlockTimestamp: uint64(block.timestamp + 1 hours),
                expiryTimestamp: uint64(block.timestamp + 48 hours),
                unlockType: StonkGiftEscrow.UnlockType.TIME,
                milestoneHash: bytes32(0),
                maxCostBasisUSD: 0
            })
        );
        vm.stopPrank();

        StonkGiftEscrow.Gift memory gift = escrow.gifts(giftId);
        assertEq(gift.token, address(other));
        assertEq(uint8(gift.status), uint8(StonkGiftEscrow.GiftStatus.PENDING));
        // and the wishlist is untouched by the deposit
        assertEq(escrow.wishlistOf(HANDLE_HASH), address(token));
    }
}
