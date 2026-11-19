// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

import {AggregatorV3Interface} from "./interfaces/AggregatorV3Interface.sol";
import {IB20} from "./interfaces/IB20.sol";
import {HandleLib} from "./libraries/HandleLib.sol";
import {StonkGiftErrors} from "./StonkGiftErrors.sol";

/// @title Escrow holding every StonkGift deposit, pot and payout.
/// @notice Owns the approved-token registry and gift custody. Deposits
///         capture a cost basis from the token's feed; TIME claims pay out
///         against an EIP-712 authorization signed by the trusted signer.
contract StonkGiftEscrow is Ownable2Step, EIP712, StonkGiftErrors {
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

    /// @notice Signed authorization for one TIME claim; the recipient is
    ///         bound inside the digest, so a relayer cannot redirect payout.
    struct ClaimAuth {
        bytes32 giftId;
        bytes32 handleHash;
        address recipient;
        uint256 deadline;
    }

    /// @notice Signed authorization for one MILESTONE claim; the milestone
    ///         hash is bound inside the digest, so a signature attests one
    ///         specific milestone and cannot be replayed against another.
    struct MilestoneClaimAuth {
        bytes32 giftId;
        bytes32 handleHash;
        address recipient;
        bytes32 milestoneHash;
        uint256 deadline;
    }

    /// @notice EIP-712 typehash for `ClaimAuth`.
    bytes32 public constant CLAIM_TYPEHASH =
        keccak256("ClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,uint256 deadline)");

    /// @notice EIP-712 typehash for `MilestoneClaimAuth`.
    bytes32 public constant MILESTONE_CLAIM_TYPEHASH = keccak256(
        "MilestoneClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,bytes32 milestoneHash,uint256 deadline)"
    );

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

    /// @notice When true, `depositGift` rejects new deposits; claims and
    ///         refunds stay open so pausing never traps funds.
    bool public depositsPaused;

    /// @notice Soulbound receipt contract, set at runtime so deployments
    ///         and tests can wire their own NFT instance.
    /// @dev ponytail: payouts still emit a placeholder token id; the mint
    ///      call lands with the shared-pot payout work that needs it.
    address public nft;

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

    event GiftClaimed(bytes32 indexed giftId, address indexed recipient, uint256 nftTokenId);
    event GiftRefunded(bytes32 indexed giftId, address indexed sender);

    constructor() Ownable(msg.sender) EIP712("okkots StonkGift", "1") {}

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
        if (depositsPaused) revert DepositsPaused();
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

    /// @notice Blocks new deposits. Claims and refunds stay open. Owner only.
    function pause() external onlyOwner {
        depositsPaused = true;
    }

    /// @notice Reopens deposits after `pause`. Owner only.
    function unpause() external onlyOwner {
        depositsPaused = false;
    }

    /// @notice Sets the soulbound receipt contract payouts mint from.
    ///         Owner only.
    /// @param nft_ StonkGiftNFT address; its immutable minter must be this
    ///        escrow or the first mint reverts.
    function setNft(address nft_) external onlyOwner {
        nft = nft_;
    }

    /// @notice Replaces the price feed backing an approved token. Owner only.
    /// @dev Rejects unapproved tokens so a registry entry can never point at
    ///      a feed no deposit can reach.
    /// @param token Approved B20 token whose feed changes.
    /// @param feed New Chainlink-style aggregator for `token`.
    function setFeed(address token, address feed) external onlyOwner {
        if (!_approvedTokens[token].enabled) revert TokenNotApproved();
        _approvedTokens[token].feed = feed;
    }

    /// @notice EIP-712 domain separator for this chain and contract.
    /// @return Domain separator the trusted signer hashes claims under.
    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice EIP-712 digest of `auth`, exposed so the trusted signer and
    ///         the tests produce the exact bytes `claimGift` recovers from.
    /// @param auth Claim authorization to hash.
    /// @return Typed-data digest of `auth`.
    function hashClaimAuth(ClaimAuth calldata auth) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(CLAIM_TYPEHASH, auth.giftId, auth.handleHash, auth.recipient, auth.deadline))
        );
    }

    /// @notice EIP-712 digest of `auth`, exposed so the trusted signer and
    ///         the tests produce the exact bytes `claimMilestoneGift` recovers
    ///         from.
    /// @param auth Milestone claim authorization to hash.
    /// @return Typed-data digest of `auth`.
    function hashMilestoneClaimAuth(MilestoneClaimAuth calldata auth) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    MILESTONE_CLAIM_TYPEHASH,
                    auth.giftId,
                    auth.handleHash,
                    auth.recipient,
                    auth.milestoneHash,
                    auth.deadline
                )
            )
        );
    }

    /// @notice Pays a PENDING TIME gift to the recipient bound in `auth`'s
    ///         signature. Anyone may submit — relayer, paymaster, recipient.
    /// @dev Checks run in plan order: status, deadline, claim window,
    ///      handle binding, signature recovery, then the token's transfer
    ///      policy gate — all before funds move.
    /// @param auth Authorization signed by the trusted signer.
    /// @param signature EIP-712 signature over `hashClaimAuth(auth)`.
    function claimGift(ClaimAuth calldata auth, bytes calldata signature) external {
        Gift storage gift = _gifts[auth.giftId];
        if (gift.status != GiftStatus.PENDING) revert GiftNotPending();
        if (block.timestamp > auth.deadline) revert Expired();
        if (block.timestamp >= gift.expiryTimestamp) revert Expired();
        if (gift.unlockType != UnlockType.TIME || block.timestamp < gift.unlockTimestamp) revert TooEarly();
        if (auth.handleHash != gift.handleHash) revert InvalidSignature();

        if (ECDSA.recover(hashClaimAuth(auth), signature) != trustedSigner) revert InvalidSignature();

        _payout(auth.giftId, gift, auth.recipient);
    }

    /// @notice Pays a PENDING MILESTONE gift to the recipient bound in `auth`'s
    ///         signature, once the trusted signer attests the gift's milestone.
    /// @dev Same order as `claimGift`: status, deadline, claim window,
    ///      binding and signature, then the shared payout. There is no unlock
    ///      timestamp — the signed milestone hash is the only unlock.
    /// @param auth Authorization whose `milestoneHash` must match the gift.
    /// @param signature EIP-712 signature over `hashMilestoneClaimAuth(auth)`.
    function claimMilestoneGift(MilestoneClaimAuth calldata auth, bytes calldata signature) external {
        Gift storage gift = _gifts[auth.giftId];
        if (gift.status != GiftStatus.PENDING) revert GiftNotPending();
        if (block.timestamp > auth.deadline) revert Expired();
        if (block.timestamp >= gift.expiryTimestamp) revert Expired();
        if (gift.unlockType != UnlockType.MILESTONE) revert TooEarly();
        if (auth.handleHash != gift.handleHash || auth.milestoneHash != gift.milestoneHash) {
            revert InvalidSignature();
        }

        if (ECDSA.recover(hashMilestoneClaimAuth(auth), signature) != trustedSigner) revert InvalidSignature();

        _payout(auth.giftId, gift, auth.recipient);
    }

    /// @notice Returns a PENDING gift's raw units to its sender once the
    ///         claim window has closed at `expiryTimestamp`.
    /// @dev The window opens exactly where claims close — claim requires
    ///      `now < expiry`, refund requires `now >= expiry` — so the two can
    ///      never race for one gift. Deliberately ignores `depositsPaused`:
    ///      pausing deposits must never trap funds.
    /// @param giftId Id of the gift to refund.
    function refundExpiredGift(bytes32 giftId) external {
        Gift storage gift = _gifts[giftId];
        if (gift.status != GiftStatus.PENDING) revert GiftNotPending();
        if (gift.sender != msg.sender) revert NotSender();
        if (block.timestamp < gift.expiryTimestamp) revert NotYetExpired();

        gift.status = GiftStatus.REFUNDED;
        SafeERC20.safeTransfer(IERC20(gift.token), gift.sender, gift.amount);
        emit GiftRefunded(giftId, gift.sender);
    }

    /// @dev Settles a fully authorized claim: policy gate, status flip,
    ///      transfer and receipt event. Shared by both claim paths so payout
    ///      rules cannot drift between them.
    /// @param giftId Id of the PENDING gift being settled.
    /// @param gift Storage pointer into `_gifts`.
    /// @param recipient Payout address bound in the signed authorization.
    function _payout(bytes32 giftId, Gift storage gift, address recipient) private {
        IB20 b20 = IB20(gift.token);
        bytes32 policyId = _approvedTokens[gift.token].policyId;
        if (b20.policyExists(policyId) && !b20.isAuthorized(policyId, recipient)) {
            revert RecipientNotAuthorized(recipient);
        }

        gift.status = GiftStatus.CLAIMED;
        SafeERC20.safeTransfer(IERC20(gift.token), recipient, gift.amount);
        // ponytail: nftTokenId is a placeholder until the soulbound receipt
        // (StonkGiftNFT) and its minter wiring land; they replace this emit.
        emit GiftClaimed(giftId, recipient, 0);
    }

    /// @dev Owner failures revert with the system's own selector instead of
    ///      OpenZeppelin's `OwnableUnauthorizedAccount`.
    function _checkOwner() internal view override {
        if (owner() != msg.sender) revert NotOwner();
    }
}
