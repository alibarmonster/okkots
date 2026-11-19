// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {AggregatorV3Interface} from "./interfaces/AggregatorV3Interface.sol";
import {IB20} from "./interfaces/IB20.sol";
import {HandleLib} from "./libraries/HandleLib.sol";
import {StonkGiftErrors} from "./StonkGiftErrors.sol";

/// @title Escrow holding every StonkGift deposit, pot and payout.
/// @notice Owns the approved-token registry and gift custody. Deposits
///         capture a cost basis from the token's feed; claims and refunds
///         land on this contract in later tasks.
contract StonkGiftEscrow is Ownable2Step, StonkGiftErrors {
    /// @notice Feed and policy configuration for one B20 token.
    struct ApprovedToken {
        bool enabled;
        address feed;
        bytes32 policyId;
    }

    /// @notice How a gift unlocks: a timestamp or a signed-off milestone.
    enum UnlockType {
        TIME,
        MILESTONE
    }

    /// @notice Lifecycle of a gift; leaves PENDING at most once.
    enum GiftStatus {
        PENDING,
        CLAIMED,
        REFUNDED
    }

    /// @notice One deposited gift, in raw token units.
    struct Gift {
        address sender;
        address token;
        uint256 amount;
        uint256 costBasisUSD;
        uint64 priceUpdatedAt;
        uint64 unlockTimestamp;
        uint64 expiryTimestamp;
        UnlockType unlockType;
        GiftStatus status;
        bytes32 milestoneHash;
        bytes32 handleHash;
    }

    /// @notice Everything `depositGift` needs; strings are capped per field.
    struct DepositParams {
        address token;
        uint256 amount;
        string platform;
        string handle;
        string cardTheme;
        string message;
        uint64 unlockTimestamp;
        uint64 expiryTimestamp;
        UnlockType unlockType;
        bytes32 milestoneHash;
        uint256 maxCostBasisUSD;
    }

    uint256 internal constant MAX_MESSAGE_LENGTH = 280;
    uint256 internal constant MAX_PLATFORM_LENGTH = 16;
    uint256 internal constant MAX_THEME_LENGTH = 32;
    uint256 internal constant MIN_CLAIM_WINDOW = 24 hours;

    /// @notice Address whose EIP-712 signatures authorize claims.
    address public trustedSigner;

    mapping(address => ApprovedToken) private _approvedTokens;
    mapping(bytes32 => Gift) private _gifts;
    mapping(address => uint256) public depositNonce;

    event ApprovedTokenSet(address indexed token, bool enabled, address feed, bytes32 policyId);
    event TrustedSignerChanged(address indexed signer);

    event GiftCreated(
        bytes32 indexed giftId,
        address indexed sender,
        bytes32 indexed handleHash,
        address token,
        uint256 amount,
        uint256 costBasisUSD,
        uint64 priceUpdatedAt,
        uint64 unlockTimestamp,
        uint64 expiryTimestamp,
        uint8 unlockType,
        string platform,
        string handle,
        string cardTheme,
        string message
    );

    constructor() Ownable(msg.sender) {}

    /// @notice Registry entry for `token`; all fields zero when unregistered.
    function approvedToken(address token) public view returns (ApprovedToken memory) {
        return _approvedTokens[token];
    }

    /// @notice Stored gift for `giftId`; all fields zero when unknown.
    function gifts(bytes32 giftId) public view returns (Gift memory) {
        return _gifts[giftId];
    }

    /// @notice Registers a B20 token with its price feed and transfer policy,
    ///         or disables it. Owner only.
    /// @param token B20 token address.
    /// @param enabled Whether deposits of `token` are accepted.
    /// @param feed Chainlink-style aggregator for `token`.
    /// @param policyId Transfer policy id; zero means unrestricted.
    function setApprovedToken(address token, bool enabled, address feed, bytes32 policyId) external onlyOwner {
        _approvedTokens[token] = ApprovedToken({enabled: enabled, feed: feed, policyId: policyId});
        emit ApprovedTokenSet(token, enabled, feed, policyId);
    }

    /// @notice Deposits raw token units and records the gift with its cost basis.
    /// @dev Cap and window checks run in spec order (message, handle, platform,
    ///      theme, then unlock/expiry) before any funds move; the feed answer is
    ///      captured before the transfer so a reverted deposit moves nothing.
    /// @param p Deposit parameters; `amount` in raw units.
    /// @return giftId Unique per (chain, contract, sender, nonce), so two
    ///         identical deposits in one block never collide.
    function depositGift(DepositParams calldata p) external returns (bytes32 giftId) {
        if (!_approvedTokens[p.token].enabled) revert TokenNotApproved();
        if (p.amount == 0) revert AmountZero();

        if (bytes(p.message).length > MAX_MESSAGE_LENGTH) revert MessageTooLong();
        bytes32 handleHash = HandleLib.hash(p.platform, p.handle);
        if (bytes(p.platform).length > MAX_PLATFORM_LENGTH) revert PlatformTooLong();
        if (bytes(p.cardTheme).length > MAX_THEME_LENGTH) revert ThemeTooLong();

        if (p.expiryTimestamp <= p.unlockTimestamp) revert UnlockAfterExpiry();
        if (p.expiryTimestamp < block.timestamp + MIN_CLAIM_WINDOW) revert ExpiryTooSoon();

        uint256 costBasisUSD;
        uint64 priceUpdatedAt;
        {
            address feed = _approvedTokens[p.token].feed;
            (, int256 answer,, uint256 updatedAt,) = AggregatorV3Interface(feed).latestRoundData();
            // casting to 'uint256' is safe because feed answers are positive prices
            // forge-lint: disable-next-line(unsafe-typecast)
            costBasisUSD = uint256(answer);
            // casting to 'uint64' is safe because feed round timestamps fit in uint64 until year 2554
            // forge-lint: disable-next-line(unsafe-typecast)
            priceUpdatedAt = uint64(updatedAt);
        }
        // zero means the sender skips the slippage guard
        if (p.maxCostBasisUSD != 0 && costBasisUSD > p.maxCostBasisUSD) revert PriceMoved();

        {
            IB20 b20 = IB20(p.token);
            uint256 balanceBefore = b20.balanceOf(address(this));
            SafeERC20.safeTransferFrom(IERC20(p.token), msg.sender, address(this), p.amount);
            if (b20.balanceOf(address(this)) - balanceBefore != p.amount) revert AmountMismatch();
        }

        giftId = keccak256(abi.encode(address(this), block.chainid, msg.sender, depositNonce[msg.sender]));
        ++depositNonce[msg.sender];

        Gift storage gift = _gifts[giftId];
        gift.sender = msg.sender;
        gift.token = p.token;
        gift.amount = p.amount;
        gift.costBasisUSD = costBasisUSD;
        gift.priceUpdatedAt = priceUpdatedAt;
        gift.unlockTimestamp = p.unlockTimestamp;
        gift.expiryTimestamp = p.expiryTimestamp;
        gift.unlockType = p.unlockType;
        gift.status = GiftStatus.PENDING;
        gift.milestoneHash = p.milestoneHash;
        gift.handleHash = handleHash;

        _recordGift(giftId, p);
    }

    /// @dev Announces a fully stored gift. Isolated because the event's
    ///      14 arguments (four of them strings) fill a whole stack frame.
    /// @param giftId Id of the gift already written to `_gifts`.
    /// @param p Original deposit; only the display strings are read here.
    function _recordGift(bytes32 giftId, DepositParams calldata p) private {
        Gift storage gift = _gifts[giftId];
        emit GiftCreated(
            giftId,
            gift.sender,
            gift.handleHash,
            gift.token,
            gift.amount,
            gift.costBasisUSD,
            gift.priceUpdatedAt,
            gift.unlockTimestamp,
            gift.expiryTimestamp,
            uint8(gift.unlockType),
            p.platform,
            p.handle,
            p.cardTheme,
            p.message
        );
    }

    /// @notice Rotates the address whose signatures authorize claims. Owner only.
    /// @param signer New trusted claim signer.
    function setTrustedSigner(address signer) external onlyOwner {
        trustedSigner = signer;
        emit TrustedSignerChanged(signer);
    }

    /// @dev Owner failures revert with the system's own selector instead of
    ///      OpenZeppelin's `OwnableUnauthorizedAccount`.
    function _checkOwner() internal view override {
        if (owner() != msg.sender) revert NotOwner();
    }
}
