// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {AggregatorV3Interface} from "./interfaces/AggregatorV3Interface.sol";
import {IB20} from "./interfaces/IB20.sol";
import {ISwapRouter} from "./interfaces/ISwapRouter.sol";
import {HandleLib} from "./libraries/HandleLib.sol";
import {StonkGiftErrors} from "./StonkGiftErrors.sol";
import {StonkGiftNFT} from "./StonkGiftNFT.sol";

/// @title Escrow holding every StonkGift deposit, pot and payout.
/// @notice Owns the approved-token registry and gift custody. Deposits
///         capture a cost basis from the token's feed; TIME claims pay out
///         against an EIP-712 authorization signed by the trusted signer.
///         Gifts may also be paid in an enabled payment token (USDC):
///         `createGiftWithSwap` routes it through the Uniswap v3 router
///         into stock, and the cost basis becomes what the sender spent.
///         Only nonrebasing, no-outgoing-fee tokens are supported:
///         `setApprovedToken` is the guard that decides which tokens enter
///         the registry, and every payout verifies its exact balance delta,
///         so a token that skims reverts instead of settling short.
contract StonkGiftEscrow is Ownable2Step, EIP712, StonkGiftErrors, ReentrancyGuard {
    /// @notice Feed and policy configuration for one B20 token, plus the
    ///         token's own `decimals` and the feed's answer decimals that the
    ///         receipt rendering and registry readers need.
    struct ApprovedToken {
        bool enabled;
        uint64 feedDecimals;
        address feed;
        bytes32 policyId;
        uint8 decimals;
    }

    /// @notice Payment-token entry: the enable flag plus the token's own
    ///         decimals, kept so a swap gift can normalize what the sender
    ///         spent into the 8-decimal USD cost basis without a live
    ///         call. Payment tokens are never gifteable as stock:
    ///         enabling either direction reverts `TokenRoleConflict`.
    struct PayToken {
        bool enabled;
        uint8 decimals;
    }

    /// @notice Everything the swap leg of `createGiftWithSwap` needs.
    /// @param tokenIn Enabled payment token pulled from the sender.
    /// @param amountIn Raw payment units to pull and swap.
    /// @param minStockOut Stock floor the swap must deliver; zero reverts.
    /// @param fee Uniswap v3 pool fee tier for `tokenIn` → stock.
    /// @param deadline Latest acceptable swap time, as `block.timestamp <= deadline`.
    struct SwapParams {
        address tokenIn;
        uint256 amountIn;
        uint256 minStockOut;
        uint24 fee;
        uint256 deadline;
    }

    /// @notice How a gift unlocks: a timestamp or a signed-off milestone.
    enum UnlockType {
        TIME,
        MILESTONE
    }

    /// @notice Lifecycle of a pot; leaves PENDING exactly once, at claim.
    enum PotStatus {
        PENDING,
        CLAIMED
    }

    /// @notice Lifecycle of a gift; leaves PENDING at most once.
    enum GiftStatus {
        PENDING,
        CLAIMED,
        REFUNDED
    }

    /// @notice One deposited gift, in raw token units. The capped display
    ///         strings ride along because the receipt NFT renders them at
    ///         claim time.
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
        string platform;
        string handle;
        string cardTheme;
        string message;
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

    /// @notice Signed authorization for one handle's stock wishlist. Handles
    ///         have no on-chain owner, so the trusted signer vouches that the
    ///         handle's owner chose `token`.
    struct WishlistAuth {
        bytes32 handleHash;
        address token;
        uint256 deadline;
    }

    /// @notice Signed gifter intent for the gasless USDC route. The relayer
    ///         submits the transaction, so without this binding it could
    ///         silently change who the gift is for, when it unlocks or what
    ///         the card says while paying from the donor's permit. Every
    ///         donor-chosen field sits inside the digest; execution details
    ///         (pool fee tier, swap deadline) stay the relayer's.
    struct SwapGiftAuth {
        address donor;
        address stockToken;
        address payToken;
        uint256 payAmount;
        uint256 minStockOut;
        bytes32 handleHash;
        string platform;
        string handle;
        string cardTheme;
        string message;
        uint64 unlockTimestamp;
        uint64 expiryTimestamp;
        UnlockType unlockType;
        bytes32 milestoneHash;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice EIP-712 typehash for `ClaimAuth`.
    bytes32 public constant CLAIM_TYPEHASH =
        keccak256("ClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,uint256 deadline)");

    /// @notice EIP-712 typehash for `MilestoneClaimAuth`.
    bytes32 public constant MILESTONE_CLAIM_TYPEHASH = keccak256(
        "MilestoneClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,bytes32 milestoneHash,uint256 deadline)"
    );

    /// @notice EIP-712 typehash for `WishlistAuth`.
    bytes32 public constant WISHLIST_TYPEHASH =
        keccak256("WishlistAuth(bytes32 handleHash,address token,uint256 deadline)");

    /// @notice EIP-712 typehash for `SwapGiftAuth`. Strings hash per the
    ///         EIP-712 struct rules, so every donor-chosen field binds.
    bytes32 public constant SWAP_GIFT_TYPEHASH = keccak256(
        "SwapGiftAuth(address donor,address stockToken,address payToken,uint256 payAmount,uint256 minStockOut,bytes32 handleHash,string platform,string handle,string cardTheme,string message,uint64 unlockTimestamp,uint64 expiryTimestamp,uint8 unlockType,bytes32 milestoneHash,uint256 nonce,uint256 deadline)"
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

    /// @notice One contributor's live stake in a pot, in raw token units.
    ///         `amount` drops to zero the moment the stake is refunded, so
    ///         the record itself is the replay guard. `costBasisUSD` is the
    ///         amount-weighted average across that contributor's repeat
    ///         contributions, not the latest feed answer.
    struct Contribution {
        address sender;
        uint256 amount;
        uint256 costBasisUSD;
        uint64 priceUpdatedAt;
        bool refunded;
    }

    /// @notice A shared pot paying one handle against one signed milestone.
    ///         Carries the capped platform and handle strings and the
    ///         bounded contributor list so the claim receipt can render
    ///         them without a second lookup.
    struct Pot {
        address token;
        bytes32 handleHash;
        bytes32 milestoneHash;
        uint64 expiry;
        PotStatus status;
        uint256 total;
        string platform;
        string handle;
        address[] contributors;
    }

    /// @notice Optimistic lifecycle of a pot's milestone. NONE until someone
    ///         proposes; PROPOSED during the challenge window; DISPUTED once
    ///         a contributor escalates (only a signer voucher or a signer
    ///         rejection moves it from there); RESOLVED after an undisputed
    ///         window, which unlocks `claimResolvedPot`; REJECTED after the
    ///         signer rules the milestone false, which leaves the pot to
    ///         per-contributor refunds.
    enum MilestoneStage {
        NONE,
        PROPOSED,
        DISPUTED,
        RESOLVED,
        REJECTED
    }

    /// @notice Optimistic resolution state for one pot. `recipient` is fixed
    ///         at proposal time because the unsigned claim path has no
    ///         voucher to bind it to. `bond` is the dispute stake in the
    ///         pot's own token: folded into the payout when the signer
    ///         upholds the milestone, refunded to `disputer` on rejection.
    struct PotMilestone {
        MilestoneStage stage;
        address proposer;
        address recipient;
        address disputer;
        uint64 proposedAt;
        uint256 bond;
        string proofURI;
    }

    /// @notice Signed signer ruling that a pot's milestone is false;
    ///         rejects the proposal and refunds the disputer's bond. A
    ///         dedicated typehash keeps it from replaying as a claim.
    struct PotRejectionAuth {
        bytes32 potId;
        bytes32 milestoneHash;
        uint256 deadline;
    }

    /// @notice EIP-712 typehash for `PotRejectionAuth`.
    bytes32 public constant POT_REJECTION_TYPEHASH =
        keccak256("PotRejectionAuth(bytes32 potId,bytes32 milestoneHash,uint256 deadline)");

    uint256 internal constant MAX_MESSAGE_LENGTH = 280;
    uint256 internal constant MAX_PLATFORM_LENGTH = 16;
    uint256 internal constant MAX_THEME_LENGTH = 32;
    uint256 internal constant MIN_CLAIM_WINDOW = 24 hours;
    uint256 internal constant MAX_POT_CONTRIBUTORS = 8;

    /// @notice Dispute stake as a fraction of the pot total: 1%. Proportional
    ///         by design, so a dust contribution can never buy a cheap grief
    ///         on a large pot, and a small pot never prices out a whistleblower.
    uint256 internal constant DISPUTE_BOND_BPS = 100;

    /// @notice Tag mixing pot ids apart from gift ids, which hash the same
    ///         field types otherwise.
    bytes32 private constant POT_ID_TAG = keccak256("StonkGiftPot");

    /// @notice Address whose EIP-712 signatures authorize claims.
    address public trustedSigner;

    /// @notice Signer queued by `setTrustedSigner`, applied only after
    ///         `SIGNER_CHANGE_DELAY`. Zero while nothing is queued.
    address public pendingSigner;

    /// @notice Earliest timestamp `applyTrustedSigner` accepts the queue.
    uint64 public signerChangeAt;

    /// @notice Delay a signer rotation must sit queued before it applies,
    ///         so a compromised owner key cannot silently reroute payouts:
    ///         the queue is public for a full day first. The bootstrap set
    ///         (no signer configured yet) applies immediately.
    uint256 public constant SIGNER_CHANGE_DELAY = 1 days;

    /// @notice When true, `depositGift` rejects new deposits; claims and
    ///         refunds stay open so pausing never traps funds.
    bool public depositsPaused;

    /// @notice Stock a streamer asked for, by handle hash. Advisory only:
    ///         gifters may still send any approved token. Zero when unset.
    mapping(bytes32 handleHash => address token) private _wishlists;

    /// @notice Maximum age of a feed answer the escrow accepts as a cost
    ///         basis; older rounds revert as stale. Owner-set via
    ///         `setMaxPriceAge`.
    uint256 public maxPriceAge = 24 hours;

    /// @notice Soulbound receipt contract, set at runtime so deployments
    ///         and tests can wire their own NFT instance. Claims mint one
    ///         receipt per gift or pot; unset means payouts skip minting.
    address public nft;

    /// @notice Window a proposed pot milestone stays open for contributor
    ///         disputes before it can finalize. Stream-paced: 30 minutes.
    uint64 public challengeWindow = 30 minutes;

    /// @notice Uniswap v3 router `createGiftWithSwap` trades through;
    ///         zero until `setSwapRouter` configures it.
    address public swapRouter;

    /// @notice Quoter address for the frontend's pre-swap quotes. The
    ///         escrow never calls it, but a swap gift requires it to be
    ///         configured alongside the router.
    address public swapQuoter;

    mapping(address => ApprovedToken) private _approvedTokens;
    mapping(address => PayToken) public payTokens;
    mapping(bytes32 => Gift) private _gifts;
    mapping(address => uint256) public depositNonce;

    mapping(bytes32 => Pot) private _pots;
    mapping(bytes32 => mapping(address => Contribution)) private _contributions;
    mapping(address => uint256) public potNonce;
    mapping(bytes32 => PotMilestone) private _potMilestones;

    event ApprovedTokenSet(address indexed token, bool enabled, address feed, bytes32 policyId, uint8 decimals);
    event TrustedSignerChanged(address indexed signer);
    event TrustedSignerQueued(address indexed signer, uint64 effectiveAt);
    event StockWishlisted(bytes32 indexed handleHash, address indexed token);

    event SwapRouterSet(address indexed router, address indexed quoter);
    event PayTokenSet(address indexed token, bool enabled);

    /// @notice Pay token and amount the sender spent when the gift was
    ///         paid through the swap router; the zero address and a zero
    ///         amount mark a stock-paid gift, so the receipt and the
    ///         indexer can tell the two routes apart.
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
        string message,
        address payToken,
        uint256 payAmount
    );

    event GiftClaimed(bytes32 indexed giftId, address indexed recipient, uint256 nftTokenId);
    event GiftRefunded(bytes32 indexed giftId, address indexed sender);

    event PotCreated(
        bytes32 indexed potId,
        address indexed token,
        bytes32 indexed handleHash,
        bytes32 milestoneHash,
        uint64 expiry,
        uint256 costBasisUSD
    );
    event PotContributed(
        bytes32 indexed potId,
        address indexed sender,
        uint256 amount,
        uint256 costBasisUSD,
        uint64 priceUpdatedAt,
        uint256 newTotal
    );
    event PotClaimed(bytes32 indexed potId, address indexed recipient, uint256 nftTokenId, uint256 total);
    event PotContributionRefunded(bytes32 indexed potId, address indexed contributor, uint256 amount);

    event PotMilestoneProposed(
        bytes32 indexed potId, address indexed proposer, address recipient, string proofURI, uint64 challengeDeadline
    );
    event PotMilestoneDisputed(bytes32 indexed potId, address indexed disputer, uint256 bond);
    event PotMilestoneResolved(bytes32 indexed potId);
    event PotMilestoneRejected(bytes32 indexed potId, address indexed disputer, uint256 bond);
    event PotDisputeBondReclaimed(bytes32 indexed potId, address indexed disputer, uint256 bond);
    event ChallengeWindowSet(uint64 window);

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
    /// @dev Accepts tokens reporting 1..18 decimals and stores them, so the
    ///      receipt's share snapshot can rescale `toUIAmount` output to the
    ///      18-decimal card format at mint; zero or above 18 reverts
    ///      `TokenDecimalsUnsupported`. The feed's own decimals are recorded
    ///      for registry readers that never call the feed. A nonzero
    ///      `policyId` must already be configured on the token, so a typo'd id
    ///      fails here instead of silently disabling the payout policy gate.
    ///      Enabling a token that already pays swap gifts reverts
    ///      `TokenRoleConflict`: a pay token is never gifteable as stock.
    /// @param token B20 token address.
    /// @param enabled Whether deposits of `token` are accepted.
    /// @param feed Chainlink-style aggregator for `token`.
    /// @param policyId Transfer policy id; zero means unrestricted.
    function setApprovedToken(address token, bool enabled, address feed, bytes32 policyId) external onlyOwner {
        uint8 tokenDecimals = IB20(token).decimals();
        if (tokenDecimals == 0 || tokenDecimals > 18) revert TokenDecimalsUnsupported(tokenDecimals);
        if (enabled && payTokens[token].enabled) revert TokenRoleConflict(token);
        if (policyId != bytes32(0) && !IB20(token).policyExists(policyId)) revert PolicyMissing(policyId);
        uint8 feedDecimals = AggregatorV3Interface(feed).decimals();
        _approvedTokens[token] = ApprovedToken({
            enabled: enabled, feedDecimals: feedDecimals, feed: feed, policyId: policyId, decimals: tokenDecimals
        });
        emit ApprovedTokenSet(token, enabled, feed, policyId, tokenDecimals);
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

        bytes32 handleHash = _validateGiftShape(p);

        (uint256 costBasisUSD, uint64 priceUpdatedAt) = _currentCostBasis(p.token);
        // zero means the sender skips the slippage guard
        if (p.maxCostBasisUSD != 0 && costBasisUSD > p.maxCostBasisUSD) revert PriceMoved();

        _pullExact(p.token, p.amount);

        giftId = _newGiftId();
        _storeGift(giftId, msg.sender, p, handleHash, p.amount, costBasisUSD, priceUpdatedAt);
        _recordGift(giftId, p, address(0), 0);
    }

    /// @notice Pulls `s.amountIn` of an enabled payment token (USDC), swaps it
    ///         for the gift's stock through the Uniswap v3 router, and deposits
    ///         the received stock as one gift.
    /// @dev Refunds always return **stock**, never the payment token: once
    ///      swapped, the sender's exposure is the stock, and
    ///      `refundExpiredGift` pays `gift.token` exactly as for a stock-paid
    ///      gift. `p.amount` and `p.maxCostBasisUSD` are ignored on this
    ///      route: the gift amount is the stock the swap delivered, measured
    ///      by balance delta so a fee-on-transfer stock still settles, and
    ///      the cost basis is what the sender actually paid — `amountIn`
    ///      rescaled from the pay token's decimals to the 8-decimal USD
    ///      basis — never the feed answer. `priceUpdatedAt` is the swap time.
    /// @param p Gift parameters, as `depositGift` takes them.
    /// @param s Swap leg; `tokenIn` must be an enabled pay token.
    /// @return giftId Unique per (chain, contract, sender, nonce).
    function createGiftWithSwap(DepositParams calldata p, SwapParams calldata s)
        external
        nonReentrant
        returns (bytes32 giftId)
    {
        bytes32 handleHash = _validateSwapGift(p, s);
        SafeERC20.safeTransferFrom(IERC20(s.tokenIn), msg.sender, address(this), s.amountIn);
        return _settleSwapGift(p, s, msg.sender, handleHash);
    }

    /// @notice Gasless USDC gift: the donor signs once, a relayer submits,
    ///         and the escrow pulls the USDC via EIP-2612 `permit`, swaps it
    ///         to stock and records the gift — all atomic in this one call,
    ///         so the relayer never touches funds. The gift's sender is the
    ///         donor (refundable by them), and the gift id keys off the
    ///         donor's deposit nonce. The donor's EIP-712 signature binds
    ///         every field they chose — handle, schedule, card, amounts —
    ///         so a hostile relayer cannot redirect the gift while paying
    ///         from the donor's permit; replay dies on the donor's nonce.
    /// @dev Mirrors `createGiftWithSwap` guard-for-guard, which stays
    ///      available unchanged as the self-serve route.
    /// @param p Gift parameters, as `createGiftWithSwap` takes them.
    /// @param s Swap leg; `tokenIn` must be an enabled pay token.
    /// @param donor Address whose permit and gift signature authorize the
    ///        payment; becomes the gift's sender.
    /// @param giftDeadline Latest acceptable time for the donor's voucher.
    /// @param permitDeadline Deadline inside the EIP-2612 permit.
    /// @param permitSig 65-byte EIP-2612 signature over the permit.
    /// @param giftSig 65-byte EIP-712 signature over `hashSwapGiftAuth`.
    /// @return giftId Unique per (chain, contract, donor, nonce).
    function createGiftWithSwapPermit(
        DepositParams calldata p,
        SwapParams calldata s,
        address donor,
        uint256 giftDeadline,
        uint256 permitDeadline,
        bytes calldata permitSig,
        bytes calldata giftSig
    ) external nonReentrant returns (bytes32 giftId) {
        bytes32 handleHash = _validateSwapGift(p, s);
        if (block.timestamp > giftDeadline) revert Expired();
        if (donor == address(0)) revert InvalidSignature();

        _verifySwapGiftAuth(p, s, donor, handleHash, giftDeadline, giftSig);
        _applyPermitAndPull(s.tokenIn, donor, s.amountIn, permitDeadline, permitSig);
        return _settleSwapGift(p, s, donor, handleHash);
    }

    /// @dev Shared guard checks for both swap-paid gift routes.
    function _validateSwapGift(DepositParams calldata p, SwapParams calldata s)
        private
        view
        returns (bytes32 handleHash)
    {
        if (depositsPaused) revert DepositsPaused();
        if (!_approvedTokens[p.token].enabled) revert TokenNotApproved();
        if (s.tokenIn == p.token) revert SameTokenSwap();
        if (!payTokens[s.tokenIn].enabled) revert PayTokenNotEnabled(s.tokenIn);
        if (swapRouter == address(0) || swapQuoter == address(0)) revert SwapRouterNotSet();
        if (s.amountIn == 0) revert AmountZero();
        if (s.minStockOut == 0) revert MinStockOutZero();
        if (block.timestamp > s.deadline) revert SwapDeadlineExpired();
        return _validateGiftShape(p);
    }

    /// @dev Shared swap execution, cost-basis capture and gift recording for
    ///      both swap-paid routes.
    function _settleSwapGift(
        DepositParams calldata p,
        SwapParams calldata s,
        address sender,
        bytes32 handleHash
    ) private returns (bytes32 giftId) {
        uint256 received = _executeSwapToStock(p.token, s);

        // cost basis: the sender's real spend, at the 8-dec USD scale
        uint8 payDecimals = payTokens[s.tokenIn].decimals;
        uint256 costBasisUSD = s.amountIn * 10 ** (8 - payDecimals);
        // casting to 'uint64' is safe because block timestamps fit in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 priceUpdatedAt = uint64(block.timestamp);

        giftId = _newGiftIdFor(sender);
        _storeGift(giftId, sender, p, handleHash, received, costBasisUSD, priceUpdatedAt);
        _recordGift(giftId, p, s.tokenIn, s.amountIn);
    }

    /// @dev Rebuilds and verifies the donor's EIP-712 `SwapGiftAuth` voucher
    ///      against `depositNonce[donor]` so a relayer cannot tamper with
    ///      any donor-chosen field or replay an expired/used voucher.
    function _verifySwapGiftAuth(
        DepositParams calldata p,
        SwapParams calldata s,
        address donor,
        bytes32 handleHash,
        uint256 giftDeadline,
        bytes calldata giftSig
    ) private view {
        SwapGiftAuth memory auth = SwapGiftAuth({
            donor: donor,
            stockToken: p.token,
            payToken: s.tokenIn,
            payAmount: s.amountIn,
            minStockOut: s.minStockOut,
            handleHash: handleHash,
            platform: p.platform,
            handle: p.handle,
            cardTheme: p.cardTheme,
            message: p.message,
            unlockTimestamp: p.unlockTimestamp,
            expiryTimestamp: p.expiryTimestamp,
            unlockType: p.unlockType,
            milestoneHash: p.milestoneHash,
            nonce: depositNonce[donor],
            deadline: giftDeadline
        });
        if (ECDSA.recover(hashSwapGiftAuth(auth), giftSig) != donor) revert InvalidSignature();
    }

    /// @dev Applies the donor's EIP-2612 permit (tolerating mempool permit
    ///      front-running if allowance already covers `amount`) and pulls `amount`.
    function _applyPermitAndPull(
        address payToken,
        address donor,
        uint256 amount,
        uint256 permitDeadline,
        bytes calldata permitSig
    ) private {
        if (permitSig.length != 65) revert InvalidSignature();
        bytes32 r = bytes32(permitSig[:32]);
        bytes32 sigS = bytes32(permitSig[32:64]);
        uint8 v = uint8(permitSig[64]);
        try IERC20Permit(payToken).permit(donor, address(this), amount, permitDeadline, v, r, sigS) {}
        catch {
            if (IERC20(payToken).allowance(donor, address(this)) < amount) {
                revert InvalidSignature();
            }
        }
        SafeERC20.safeTransferFrom(IERC20(payToken), donor, address(this), amount);
    }

    /// @dev Approves `swapRouter` for `s.amountIn` and swaps to `stockToken`,
    ///      sizing the output by balance delta so a lying router cannot under-deliver.
    function _executeSwapToStock(address stockToken, SwapParams calldata s) private returns (uint256 received) {
        SafeERC20.forceApprove(IERC20(s.tokenIn), swapRouter, s.amountIn);
        uint256 stockBefore = IB20(stockToken).balanceOf(address(this));
        // the router's return value is unused on purpose: the gift is sized
        // by the escrow's own balance delta so a lying router settles honestly
        // forge-lint: disable-next-line(unused-return)
        ISwapRouter(swapRouter).exactInputSingle(
            ISwapRouter.ExactInputSingleParams({
                tokenIn: s.tokenIn,
                tokenOut: stockToken,
                fee: s.fee,
                recipient: address(this),
                deadline: s.deadline,
                amountIn: s.amountIn,
                amountOutMinimum: s.minStockOut,
                sqrtPriceLimitX96: 0
            })
        );
        received = IB20(stockToken).balanceOf(address(this)) - stockBefore;
        if (received < s.minStockOut) revert SwapOutputTooLow(received, s.minStockOut);
    }

    /// @dev Cap and window checks shared by both gift routes: message,
    ///      handle, platform, theme, then unlock/expiry. Runs before any
    ///      funds move, so a reverted call moves nothing.
    function _validateGiftShape(DepositParams calldata p) private view returns (bytes32 handleHash) {
        if (bytes(p.message).length > MAX_MESSAGE_LENGTH) revert MessageTooLong();
        handleHash = HandleLib.hash(p.platform, p.handle);
        if (bytes(p.platform).length > MAX_PLATFORM_LENGTH) revert PlatformTooLong();
        if (bytes(p.cardTheme).length > MAX_THEME_LENGTH) revert ThemeTooLong();

        if (p.expiryTimestamp <= p.unlockTimestamp) revert UnlockAfterExpiry();
        if (p.expiryTimestamp < block.timestamp + MIN_CLAIM_WINDOW) revert ExpiryTooSoon();
    }

    /// @dev Fresh gift id from the sender's deposit nonce, and the nonce
    ///      bump that keeps two identical gifts in one block distinct.
    function _newGiftId() private returns (bytes32 giftId) {
        giftId = _newGiftIdFor(msg.sender);
    }

    /// @dev Fresh gift id for a named sender: the self-serve routes pass
    ///      `msg.sender`, the gasless route passes the donor, so refunds
    ///      land on the donor and never on the relayer.
    /// @param sender Address whose deposit nonce keys the id.
    function _newGiftIdFor(address sender) private returns (bytes32 giftId) {
        giftId = keccak256(abi.encode(address(this), block.chainid, sender, depositNonce[sender]));
        ++depositNonce[sender];
    }

    /// @dev Writes one gift record under a fresh id, shared by every gift
    ///      route so the stored fields cannot drift between them.
    /// @param giftId Fresh id from `_newGiftIdFor`.
    /// @param sender Gift owner: `msg.sender` on the self-serve routes, the
    ///        donor on the gasless permit route, so refunds always find
    ///        the person who paid.
    /// @param p Caller's deposit; display strings and schedule copied verbatim.
    /// @param handleHash Hashed platform/handle identity.
    /// @param amount Stock units the gift holds: pulled units on the stock
    ///        route, measured swap output on the pay-token route.
    /// @param costBasisUSD 8-dec USD basis captured for this gift.
    /// @param priceUpdatedAt Timestamp the basis was captured at.
    function _storeGift(
        bytes32 giftId,
        address sender,
        DepositParams calldata p,
        bytes32 handleHash,
        uint256 amount,
        uint256 costBasisUSD,
        uint64 priceUpdatedAt
    ) private {
        Gift storage gift = _gifts[giftId];
        gift.sender = sender;
        gift.token = p.token;
        gift.amount = amount;
        gift.costBasisUSD = costBasisUSD;
        gift.priceUpdatedAt = priceUpdatedAt;
        gift.unlockTimestamp = p.unlockTimestamp;
        gift.expiryTimestamp = p.expiryTimestamp;
        gift.unlockType = p.unlockType;
        gift.status = GiftStatus.PENDING;
        gift.milestoneHash = p.milestoneHash;
        gift.handleHash = handleHash;
        gift.platform = p.platform;
        gift.handle = p.handle;
        gift.cardTheme = p.cardTheme;
        gift.message = p.message;
    }

    /// @dev Announces a fully stored gift. Isolated because the event's
    ///      16 arguments (four of them strings) fill a whole stack frame.
    /// @param giftId Id of the gift already written to `_gifts`.
    /// @param p Original deposit; only the display strings are read here.
    /// @param payToken Payment token spent on the swap route, else zero.
    /// @param payAmount Raw payment units spent, else zero.
    function _recordGift(bytes32 giftId, DepositParams calldata p, address payToken, uint256 payAmount) private {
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
            p.message,
            payToken,
            payAmount
        );
    }

    /// @notice Queues a rotation of the address whose signatures authorize
    ///         claims. Owner only. The queued signer becomes active only
    ///         through `applyTrustedSigner` after `SIGNER_CHANGE_DELAY`, so
    ///         every payout keeps honouring the current signer during the
    ///         public delay. Bootstrapping the first signer applies
    ///         immediately, and a fresh queue overwrites a pending one.
    /// @param signer New trusted claim signer; zero reverts.
    function setTrustedSigner(address signer) external onlyOwner {
        if (signer == address(0)) revert SignerZero();
        if (trustedSigner == address(0)) {
            // bootstrap: nothing is signed yet, so there is nothing to protect
            trustedSigner = signer;
            emit TrustedSignerChanged(signer);
            return;
        }
        pendingSigner = signer;
        // casting to 'uint64' is safe because block timestamps fit in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        signerChangeAt = uint64(block.timestamp) + uint64(SIGNER_CHANGE_DELAY);
        emit TrustedSignerQueued(signer, signerChangeAt);
    }

    /// @notice Applies the queued signer once its delay has elapsed.
    ///         Permissionless: the queue itself is the authorization.
    function applyTrustedSigner() external {
        if (pendingSigner == address(0)) revert NoPendingSignerChange();
        if (block.timestamp < signerChangeAt) revert SignerChangeTooEarly();
        trustedSigner = pendingSigner;
        pendingSigner = address(0);
        signerChangeAt = 0;
        emit TrustedSignerChanged(trustedSigner);
    }

    /// @notice Sets the Uniswap v3 router and quoter the swap route trades
    ///         through. Owner only.
    /// @dev Both must be nonzero: the swap path reverts `SwapRouterNotSet`
    ///      until they are configured. The escrow only ever calls the
    ///      router; the quoter serves the frontend's pre-swap quotes.
    /// @param router Router executing `exactInputSingle`.
    /// @param quoter Quoter for pre-swap quotes.
    function setSwapRouter(address router, address quoter) external onlyOwner {
        if (router == address(0) || quoter == address(0)) revert SwapRouterNotSet();
        swapRouter = router;
        swapQuoter = quoter;
        emit SwapRouterSet(router, quoter);
    }

    /// @notice Registers a payment token for `createGiftWithSwap`, or
    ///         disables one. Owner only.
    /// @dev A payment token is never gifteable as stock: enabling one that
    ///      is already an approved stock token reverts `TokenRoleConflict`,
    ///      and `setApprovedToken` refuses the reverse direction. Decimals
    ///      are captured here and must be 1..8, so the swap cost basis
    ///      normalizes into the 8-dec USD basis by multiplication alone.
    ///      Enabling also requires a working EIP-2612 `permit`: the gasless
    ///      route pulls funds through it, and a token without it could
    ///      never serve that route — better to fail at registration.
    /// @param token Payment token (USDC).
    /// @param enabled Whether swap gifts may pay in `token`.
    function setPayToken(address token, bool enabled) external onlyOwner {
        if (enabled) {
            if (_approvedTokens[token].enabled) revert TokenRoleConflict(token);
            uint8 payDecimals = IERC20Metadata(token).decimals();
            if (payDecimals == 0 || payDecimals > 8) revert PayTokenDecimalsUnsupported(payDecimals);
            _requirePermitSupport(token);
            payTokens[token] = PayToken({enabled: true, decimals: payDecimals});
        } else {
            payTokens[token].enabled = false;
        }
        emit PayTokenSet(token, enabled);
    }

    /// @dev Rejects pay tokens whose contract exposes no EIP-2612
    ///      `permit`. The probe calls it with an all-zero signature: a
    ///      token that has the function reverts with its own non-empty
    ///      error (bad signer), while a token without it reverts with
    ///      empty return data — the only shape treated as missing. A
    ///      regular `call`, not a static one: OZ's EIP712 caches the
    ///      domain separator in transient storage, and a `tstore` under
    ///      a static call aborts with empty data, which would misread
    ///      every OZ-style permit token as unsupported. The dummy
    ///      signature reverts before any durable state can move, so
    ///      nothing persists either way.
    /// @param token Payment token being enabled.
    function _requirePermitSupport(address token) private {
        (bool ok, bytes memory ret) = token.call(
            abi.encodeWithSelector(
                IERC20Permit.permit.selector,
                address(0), // donor
                address(0), // spender
                0, // value
                type(uint256).max, // deadline in the future by construction
                uint8(0), // v
                bytes32(0), // r
                bytes32(0) // s
            )
        );
        if (!ok && ret.length == 0) revert PayTokenPermitUnsupported(token);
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
    /// @dev Accepts `address(0)` to unwire minting; any other address must
    ///      be a StonkGiftNFT whose immutable minter is this escrow, so a
    ///      misconfigured receipt contract fails here instead of at the
    ///      first claim's mint.
    /// @param nft_ StonkGiftNFT address, or zero to disable receipts.
    function setNft(address nft_) external onlyOwner {
        if (nft_ != address(0) && StonkGiftNFT(nft_).minter() != address(this)) revert NftMinterMismatch();
        nft = nft_;
    }

    /// @notice Replaces the price feed backing an approved token. Owner only.
    /// @dev Rejects unapproved tokens so a registry entry can never point at
    ///      a feed no deposit can reach, and feeds that do not report
    ///      8-decimal answers, because cost bases are stored raw. The new
    ///      feed's decimals are recorded alongside its address.
    /// @param token Approved B20 token whose feed changes.
    /// @param feed New Chainlink-style aggregator for `token`.
    function setFeed(address token, address feed) external onlyOwner {
        if (!_approvedTokens[token].enabled) revert TokenNotApproved();
        uint8 feedDecimals = AggregatorV3Interface(feed).decimals();
        if (feedDecimals != 8) revert FeedDecimalsUnsupported(feedDecimals);
        _approvedTokens[token].feedDecimals = feedDecimals;
        _approvedTokens[token].feed = feed;
    }

    /// @notice Replaces the freshness window feed answers must satisfy.
    ///         Owner only.
    /// @param maxAge_ New maximum answer age, in seconds.
    function setMaxPriceAge(uint256 maxAge_) external onlyOwner {
        maxPriceAge = maxAge_;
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

    /// @notice EIP-712 digest of `auth`, exposed so the trusted signer and
    ///         the tests produce the exact bytes `setStockWishlist` recovers
    ///         from.
    /// @param auth Wishlist authorization to hash.
    /// @return Typed-data digest of `auth`.
    function hashWishlistAuth(WishlistAuth calldata auth) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(WISHLIST_TYPEHASH, auth.handleHash, auth.token, auth.deadline)));
    }

    /// @notice EIP-712 digest of the gasless gift's donor intent, exposed so
    ///         the donor's wallet and the tests produce the exact bytes
    ///         `createGiftWithSwapPermit` recovers from.
    /// @param auth Gift intent signed by the donor.
    /// @return Typed-data digest of `auth`.
    function hashSwapGiftAuth(SwapGiftAuth memory auth) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    SWAP_GIFT_TYPEHASH,
                    auth.donor,
                    auth.stockToken,
                    auth.payToken,
                    auth.payAmount,
                    auth.minStockOut,
                    auth.handleHash,
                    keccak256(bytes(auth.platform)),
                    keccak256(bytes(auth.handle)),
                    keccak256(bytes(auth.cardTheme)),
                    keccak256(bytes(auth.message)),
                    auth.unlockTimestamp,
                    auth.expiryTimestamp,
                    auth.unlockType,
                    auth.milestoneHash,
                    auth.nonce,
                    auth.deadline
                )
            )
        );
    }

    /// @notice Records the stock one handle asked for, or clears it with a
    ///         zero token. Anyone may submit the transaction — relayer,
    ///         backend, the streamer themselves — but only the trusted
    ///         signer's voucher chooses the token, since handles have no
    ///         on-chain owner.
    /// @dev The wishlist is advisory: nothing in the deposit paths reads it,
    ///      so gifters may still send any approved token.
    /// @param auth Authorization signed by the trusted signer.
    /// @param signature EIP-712 signature over `hashWishlistAuth(auth)`.
    function setStockWishlist(WishlistAuth calldata auth, bytes calldata signature) external {
        if (block.timestamp > auth.deadline) revert Expired();
        if (ECDSA.recover(hashWishlistAuth(auth), signature) != trustedSigner) revert InvalidSignature();
        if (auth.token != address(0) && !_approvedTokens[auth.token].enabled) revert TokenNotApproved();

        _wishlists[auth.handleHash] = auth.token;
        emit StockWishlisted(auth.handleHash, auth.token);
    }

    /// @notice Stock recorded for `handleHash`, or zero when the streamer
    ///         has not asked for anything.
    /// @param handleHash HandleLib hash of the streamer's (platform, handle).
    /// @return token Wishlist token; advisory only.
    function wishlistOf(bytes32 handleHash) external view returns (address) {
        return _wishlists[handleHash];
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
        _payExact(gift.token, gift.sender, gift.amount);
        emit GiftRefunded(giftId, gift.sender);
    }

    /// @dev Settles a fully authorized claim: policy gate, status flip,
    ///      transfer and receipt. Shared by both claim paths so payout
    ///      rules cannot drift between them.
    /// @param giftId Id of the PENDING gift being settled.
    /// @param gift Storage pointer into `_gifts`.
    /// @param recipient Payout address bound in the signed authorization.
    function _payout(bytes32 giftId, Gift storage gift, address recipient) private {
        _requireAuthorizedRecipient(gift.token, recipient);

        gift.status = GiftStatus.CLAIMED;
        _payExact(gift.token, recipient, gift.amount);
        uint256 tokenId = _mintReceipt(
            gift.token,
            giftId,
            recipient,
            gift.amount,
            gift.costBasisUSD,
            gift.platform,
            gift.handle,
            gift.cardTheme,
            gift.message
        );
        emit GiftClaimed(giftId, recipient, tokenId);
    }

    /// @notice Opens a shared pot paying one handle against one signed
    ///         milestone. Moves no funds; contributors arrive via `contribute`.
    /// @dev The 24 h minimum window matches `depositGift`, and pot ids hash a
    ///      dedicated tag so they can never collide with gift ids.
    /// @param token Approved B20 token the pot collects.
    /// @param platform Platform of the recipient handle, at most 16 bytes.
    /// @param handle Recipient handle; ASCII, no `@`, at most 32 bytes.
    /// @param milestoneHash Milestone the trusted signer must attest at claim.
    /// @param expiry Claim deadline; per-contributor refunds stay open after.
    /// @return potId Unique per (chain, contract, creator, nonce).
    function createPot(
        address token,
        string calldata platform,
        string calldata handle,
        bytes32 milestoneHash,
        uint64 expiry
    ) external returns (bytes32 potId) {
        if (!_approvedTokens[token].enabled) revert TokenNotApproved();
        if (bytes(platform).length > MAX_PLATFORM_LENGTH) revert PlatformTooLong();
        bytes32 handleHash = HandleLib.hash(platform, handle);
        if (expiry < block.timestamp + MIN_CLAIM_WINDOW) revert ExpiryTooSoon();

        potId = keccak256(abi.encode(POT_ID_TAG, address(this), block.chainid, msg.sender, potNonce[msg.sender]));
        ++potNonce[msg.sender];

        Pot storage pot = _pots[potId];
        pot.token = token;
        pot.handleHash = handleHash;
        pot.milestoneHash = milestoneHash;
        pot.expiry = expiry;
        pot.status = PotStatus.PENDING;
        pot.platform = platform;
        pot.handle = handle;

        // zero basis: a pot holds nothing yet, so its amount-weighted basis
        // starts at zero, exactly what `_weightedCostBasis` reports empty
        emit PotCreated(potId, token, handleHash, milestoneHash, expiry, 0);
    }

    /// @notice Live contribution record for one pot and contributor; all
    ///         fields zero when `contributor` never joined or was refunded.
    /// @param potId Pot to inspect.
    /// @param contributor Address whose stake is read.
    /// @return Contribution record with the raw `amount` still at stake.
    function contributions(bytes32 potId, address contributor) external view returns (Contribution memory) {
        return _contributions[potId][contributor];
    }

    /// @notice Joins a pot with `amount` raw units, capturing the feed
    ///         answer as this contribution's cost basis.
    /// @dev Same pause, approval, slippage and fee-on-transfer guards as
    ///      `depositGift`; the per-contributor record keeps refunds exact.
    ///      A repeat contribution blends the stored basis with the new
    ///      answer into an amount-weighted average, so a later price can
    ///      never erase the price the first stake captured. Full-width
    ///      `Math.mulDiv` keeps the blend panic-free near uint128 stakes.
    /// @param potId Pot to join.
    /// @param amount Raw units to stake.
    /// @param maxCostBasisUSD Feed guard; zero skips the check.
    function contribute(bytes32 potId, uint256 amount, uint256 maxCostBasisUSD) external {
        Pot storage pot = _pots[potId];
        if (depositsPaused) revert DepositsPaused();
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        if (!_approvedTokens[pot.token].enabled) revert TokenNotApproved();
        if (block.timestamp >= pot.expiry) revert Expired();
        if (amount == 0) revert AmountZero();

        address[] storage list = pot.contributors;
        bool listed;
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == msg.sender) {
                listed = true;
                break;
            }
        }
        if (!listed) {
            if (list.length == MAX_POT_CONTRIBUTORS) revert PotFull();
            list.push(msg.sender);
        }

        (uint256 costBasisUSD, uint64 priceUpdatedAt) = _currentCostBasis(pot.token);
        if (maxCostBasisUSD != 0 && costBasisUSD > maxCostBasisUSD) revert PriceMoved();
        _pullExact(pot.token, amount);

        Contribution storage c = _contributions[potId][msg.sender];
        c.sender = msg.sender;
        // blend before `c.amount` grows: the old basis keeps the weight of
        // the old stake, the new answer the weight of the added stake
        uint256 newTotal = c.amount + amount;
        c.costBasisUSD = Math.mulDiv(c.costBasisUSD, c.amount, newTotal) + Math.mulDiv(costBasisUSD, amount, newTotal);
        c.amount = newTotal;
        c.priceUpdatedAt = priceUpdatedAt;
        c.refunded = false;
        pot.total += amount;
        emit PotContributed(potId, msg.sender, amount, costBasisUSD, priceUpdatedAt, pot.total);
    }

    /// @notice Pays a PENDING pot's whole balance to the recipient bound in
    ///         `auth`'s signature, minting one receipt for the pot.
    /// @dev Checks mirror `claimMilestoneGift`: status, deadline, window,
    ///      binding, signature, then the policy gate. The pot id rides in
    ///      the auth's `giftId` field, so a signature is bound to one pot.
    /// @param potId Pot being claimed.
    /// @param auth Authorization signed by the trusted signer.
    /// @param signature EIP-712 signature over `hashMilestoneClaimAuth(auth)`.
    function claimPot(bytes32 potId, MilestoneClaimAuth calldata auth, bytes calldata signature) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        if (block.timestamp > auth.deadline) revert Expired();
        if (block.timestamp >= pot.expiry) revert Expired();
        if (auth.giftId != potId || auth.handleHash != pot.handleHash || auth.milestoneHash != pot.milestoneHash) {
            revert InvalidSignature();
        }
        if (ECDSA.recover(hashMilestoneClaimAuth(auth), signature) != trustedSigner) revert InvalidSignature();

        _requireAuthorizedRecipient(pot.token, auth.recipient);

        // basis over live contributions only, captured before a dispute bond
        // can join the payout, so the bond never dilutes the receipt's basis
        uint256 basis = _weightedCostBasis(potId);
        pot.status = PotStatus.CLAIMED;
        uint256 payout = pot.total;
        PotMilestone storage m = _potMilestones[potId];
        if (m.stage == MilestoneStage.DISPUTED && m.bond != 0) {
            // a signed claim on a disputed pot is the signer upholding the
            // milestone: the bad-faith dispute bond joins the payout
            payout += m.bond;
            pot.total = payout;
            m.bond = 0;
        }
        _payExact(pot.token, auth.recipient, payout);
        uint256 nftTokenId = _mintReceipt(pot.token, potId, auth.recipient, payout, basis, pot.platform, pot.handle, "", "");
        emit PotClaimed(potId, auth.recipient, nftTokenId, payout);
    }

    /// @notice Optimistic resolution state for `potId`; all fields zero when
    ///         nobody proposed a milestone for the pot.
    function potMilestone(bytes32 potId) external view returns (PotMilestone memory) {
        return _potMilestones[potId];
    }

    /// @notice Proposes that a pot's milestone happened, naming the payout
    ///         recipient and a proof link. Permissionless by design: a
    ///         proposal alone moves nothing, and it can only finalize after
    ///         the challenge window, so spam costs the proposer gas and
    ///         nothing else. The recipient is frozen here because the later
    ///         unsigned claim has no voucher to bind it to.
    /// @param potId PENDING pot whose milestone is asserted.
    /// @param recipient Payout address for the unsigned claim path.
    /// @param proofURI Link to the evidence (clip, VOD, screenshot).
    function proposePotMilestone(bytes32 potId, address recipient, string calldata proofURI) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        if (block.timestamp >= pot.expiry) revert Expired();
        if (recipient == address(0)) revert RecipientZero();
        PotMilestone storage m = _potMilestones[potId];
        if (m.stage != MilestoneStage.NONE) revert MilestoneStageInvalid();

        m.stage = MilestoneStage.PROPOSED;
        m.proposer = msg.sender;
        m.recipient = recipient;
        // casting to 'uint64' is safe because block timestamps fit in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        m.proposedAt = uint64(block.timestamp);
        m.proofURI = proofURI;
        emit PotMilestoneProposed(potId, msg.sender, recipient, proofURI, m.proposedAt + challengeWindow);
    }

    /// @notice Escalates a proposed milestone to the signer, staking a bond
    ///         of 1% of the pot total in the pot's own token. Only a live
    ///         contributor may dispute — the participants with money at
    ///         stake are the jury pool — and the bond makes a bad-faith
    ///         dispute self-harming instead of a free permanent grief.
    /// @param potId Pot whose PROPOSED milestone is contested.
    function disputePotMilestone(bytes32 potId) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        PotMilestone storage m = _potMilestones[potId];
        if (m.stage != MilestoneStage.PROPOSED) revert MilestoneStageInvalid();
        if (block.timestamp >= m.proposedAt + challengeWindow) revert ChallengeWindowClosed();
        if (_contributions[potId][msg.sender].amount == 0) revert NotParticipant();

        uint256 bond = (pot.total * DISPUTE_BOND_BPS) / 10_000;
        if (bond == 0) bond = 1;

        m.stage = MilestoneStage.DISPUTED;
        m.disputer = msg.sender;
        m.bond = bond;
        // stage flips before the pull, so even a hostile token cannot
        // re-enter into a second dispute of the same proposal
        _pullExact(pot.token, bond);
        emit PotMilestoneDisputed(potId, msg.sender, bond);
    }

    /// @notice Finalizes an undisputed proposal once its challenge window
    ///         closed. Anyone may call; the wait itself is the guard.
    /// @param potId Pot whose PROPOSED milestone has gone unchallenged.
    function finalizePotMilestone(bytes32 potId) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        PotMilestone storage m = _potMilestones[potId];
        if (m.stage != MilestoneStage.PROPOSED) revert MilestoneStageInvalid();
        if (block.timestamp < m.proposedAt + challengeWindow) revert ChallengeWindowOpen();
        m.stage = MilestoneStage.RESOLVED;
        emit PotMilestoneResolved(potId);
    }

    /// @notice Pays a RESOLVED pot to the recipient frozen at proposal time,
    ///         with no signature at all: the undisputed window is the
    ///         authorization. The voucher path (`claimPot`) stays available
    ///         as the signer's fast path and as the arbiter of disputes.
    /// @param potId Pot whose milestone finalized as RESOLVED.
    function claimResolvedPot(bytes32 potId) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        PotMilestone storage m = _potMilestones[potId];
        if (m.stage != MilestoneStage.RESOLVED) revert MilestoneStageInvalid();
        if (block.timestamp >= pot.expiry) revert Expired();

        _requireAuthorizedRecipient(pot.token, m.recipient);

        pot.status = PotStatus.CLAIMED;
        uint256 payout = pot.total;
        _payExact(pot.token, m.recipient, payout);
        uint256 nftTokenId = _mintReceipt(
            pot.token, potId, m.recipient, payout, _weightedCostBasis(potId), pot.platform, pot.handle, "", ""
        );
        emit PotClaimed(potId, m.recipient, nftTokenId, payout);
    }

    /// @notice Signer ruling that a disputed pot's milestone is false:
    ///         refunds the disputer's bond in full and marks the milestone
    ///         REJECTED, leaving the pot PENDING so contributors refund
    ///         their own stakes. The whistleblower is never punished for a
    ///         correct dispute.
    /// @param potId Pot whose DISPUTED milestone the signer rejects.
    /// @param auth Rejection authorization signed by the trusted signer.
    /// @param signature EIP-712 signature over `hashPotRejectionAuth(auth)`.
    function rejectPotMilestone(bytes32 potId, PotRejectionAuth calldata auth, bytes calldata signature) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        if (block.timestamp > auth.deadline) revert Expired();
        if (auth.potId != potId || auth.milestoneHash != pot.milestoneHash) revert InvalidSignature();
        if (ECDSA.recover(hashPotRejectionAuth(auth), signature) != trustedSigner) revert InvalidSignature();

        PotMilestone storage m = _potMilestones[potId];
        if (m.stage != MilestoneStage.DISPUTED) revert MilestoneStageInvalid();

        uint256 bond = m.bond;
        m.stage = MilestoneStage.REJECTED;
        m.bond = 0;
        if (bond != 0) _payExact(pot.token, m.disputer, bond);
        emit PotMilestoneRejected(potId, m.disputer, bond);
    }

    /// @notice Returns a dispute bond when the pot expired while DISPUTED
    ///         and the signer never ruled. Signer inactivity must not
    ///         confiscate the stake: before expiry the bond moves only
    ///         through an upheld claim or a signed rejection, after expiry
    ///         the disputer reclaims it directly. The stage stays DISPUTED,
    ///         so a later voucher claim simply finds no bond left to fold.
    /// @param potId Expired pot whose DISPUTED milestone bond is reclaimed.
    function reclaimExpiredDisputeBond(bytes32 potId) external {
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        PotMilestone storage m = _potMilestones[potId];
        if (m.stage != MilestoneStage.DISPUTED) revert MilestoneStageInvalid();
        if (block.timestamp < pot.expiry) revert NotYetExpired();

        uint256 bond = m.bond;
        m.bond = 0;
        if (bond != 0) _payExact(pot.token, m.disputer, bond);
        emit PotDisputeBondReclaimed(potId, m.disputer, bond);
    }

    /// @notice EIP-712 digest of `auth`, exposed so the trusted signer and
    ///         the tests produce the exact bytes `rejectPotMilestone`
    ///         recovers from.
    /// @param auth Rejection authorization to hash.
    /// @return Typed-data digest of `auth`.
    function hashPotRejectionAuth(PotRejectionAuth calldata auth) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(POT_REJECTION_TYPEHASH, auth.potId, auth.milestoneHash, auth.deadline)));
    }

    /// @notice Sets the dispute window for pot milestone proposals. Owner only.
    /// @param window New challenge window, in seconds.
    function setChallengeWindow(uint64 window) external onlyOwner {
        challengeWindow = window;
        emit ChallengeWindowSet(window);
    }

    /// @notice Returns the caller's live contribution from a PENDING pot.
    /// @dev The named contributor must be the caller, so nobody can pull
    ///      another supporter's stake out as a grief. Works before or after
    ///      expiry while the pot stays PENDING; the zeroed record blocks a
    ///      second refund. The address also leaves `pot.contributors` by
    ///      swap-and-pop, so a refunded slot is free for a new contributor.
    /// @param potId Pot the caller contributed to.
    /// @param contributor Must equal `msg.sender`.
    function refundContribution(bytes32 potId, address contributor) external {
        if (contributor != msg.sender) revert NotSender();
        Pot storage pot = _pots[potId];
        if (pot.status != PotStatus.PENDING) revert PotNotPending();
        Contribution storage c = _contributions[potId][contributor];
        if (c.amount == 0) revert NotContributor();

        uint256 refundAmount = c.amount;
        c.amount = 0;
        c.refunded = true;
        pot.total -= refundAmount;

        // prune the freed slot; the scan is bounded by MAX_POT_CONTRIBUTORS
        address[] storage list = pot.contributors;
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == contributor) {
                list[i] = list[list.length - 1];
                list.pop();
                break;
            }
        }

        _payExact(pot.token, contributor, refundAmount);
        emit PotContributionRefunded(potId, contributor, refundAmount);
    }

    /// @notice Raw units currently held for `potId`.
    /// @param potId Pot to total.
    /// @return total Sum of the pot's live contributions.
    function potTotal(bytes32 potId) external view returns (uint256) {
        return _pots[potId].total;
    }

    /// @dev Amount-weighted average of the live contributions' captured cost
    ///      bases for the pot receipt. Zero when the pot holds nothing.
    function _weightedCostBasis(bytes32 potId) private view returns (uint256) {
        Pot storage pot = _pots[potId];
        if (pot.total == 0) return 0;
        uint256 weightedSum;
        address[] storage list = pot.contributors;
        for (uint256 i; i < list.length; ++i) {
            Contribution storage c = _contributions[potId][list[i]];
            weightedSum += c.costBasisUSD * c.amount;
        }
        return weightedSum / pot.total;
    }

    /// @dev Current feed answer and round time for `token`'s aggregator,
    ///      rejected before any cast or storage write when the answer is
    ///      not positive, is untimestamped, lies in the future, is older
    ///      than `maxPriceAge`, or comes from an unfinished round.
    function _currentCostBasis(address token) private view returns (uint256 costBasisUSD, uint64 priceUpdatedAt) {
        (uint80 roundId, int256 answer,, uint256 updatedAt, uint80 answeredInRound) =
            AggregatorV3Interface(_approvedTokens[token].feed).latestRoundData();
        if (answer <= 0) revert InvalidPrice();
        if (updatedAt == 0) revert StalePrice(0);
        if (updatedAt > block.timestamp) {
            // payload only: the guard above compared the full uint256 value
            // forge-lint: disable-next-line(unsafe-typecast)
            revert FuturePrice(uint64(updatedAt));
        }
        if (block.timestamp - updatedAt > maxPriceAge) {
            // payload only: the guard above compared the full uint256 value
            // forge-lint: disable-next-line(unsafe-typecast)
            revert StalePrice(uint64(updatedAt));
        }
        if (answeredInRound < roundId) revert IncompleteRound();

        // casting to 'uint256' is safe because `answer` passed the positive check above
        // forge-lint: disable-next-line(unsafe-typecast)
        costBasisUSD = uint256(answer);
        // casting to 'uint64' is safe because feed round timestamps fit in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        priceUpdatedAt = uint64(updatedAt);
    }

    /// @dev Pulls `amount` from the caller, rejecting fee-on-transfer tokens
    ///      by comparing the escrow balance delta.
    function _pullExact(address token, uint256 amount) private {
        IB20 b20 = IB20(token);
        uint256 balanceBefore = b20.balanceOf(address(this));
        SafeERC20.safeTransferFrom(IERC20(token), msg.sender, address(this), amount);
        if (b20.balanceOf(address(this)) - balanceBefore != amount) revert AmountMismatch();
    }

    /// @dev Sends `amount` raw units to `to` and requires the recipient's
    ///      balance to grow by exactly that much, so an outgoing fee or
    ///      rebase can never settle a payout the recipient received short.
    /// @param token B20 token to send.
    /// @param to Payout destination.
    /// @param amount Raw units the recipient must end up richer by.
    function _payExact(address token, address to, uint256 amount) private {
        IB20 b20 = IB20(token);
        uint256 balanceBefore = b20.balanceOf(to);
        SafeERC20.safeTransfer(IERC20(token), to, amount);
        uint256 received = b20.balanceOf(to) - balanceBefore;
        if (received != amount) revert TransferNotExact(received, amount);
    }

    /// @dev Payout gate shared by gift and pot claims: when the token carries
    ///      a policy id, the payout recipient must be authorized under it.
    ///      A token without a policy id is unrestricted.
    function _requireAuthorizedRecipient(address token, address recipient) private view {
        IB20 b20 = IB20(token);
        bytes32 policyId = _approvedTokens[token].policyId;
        if (b20.policyExists(policyId) && !b20.isAuthorized(policyId, recipient)) {
            revert RecipientNotAuthorized(recipient);
        }
    }

    /// @dev Mints the claim receipt when an NFT contract is wired, freezing
    ///      the share display at payout time: the payout amount is converted
    ///      through `IB20.toUIAmount` once, then rescaled from the token's
    ///      own decimals to the 18-decimal `sharesUI` the card renders, so an
    ///      8-decimal token and an 18-decimal one print the same number for
    ///      equal economic value. Returns zero when `nft` is unset so unwired
    ///      deployments keep the placeholder id in `GiftClaimed`.
    /// @param token B20 token the payout moved.
    /// @param id Escrow id (gift or pot) the receipt proves.
    /// @param recipient Receipt owner; the payout address.
    /// @param rawAmount Raw units paid out; converted to shares once here.
    /// @param costBasisUSD 8-decimal cost basis the card renders.
    /// @param platform Platform of the claim identity.
    /// @param handle Handle of the claim identity.
    /// @param cardTheme Card theme; pots pass the empty string.
    /// @param message Gift message; pots pass the empty string.
    function _mintReceipt(
        address token,
        bytes32 id,
        address recipient,
        uint256 rawAmount,
        uint256 costBasisUSD,
        string memory platform,
        string memory handle,
        string memory cardTheme,
        string memory message
    ) private returns (uint256 tokenId) {
        if (nft == address(0)) return 0;
        // registry-checked 1..18, so the rescale exponent cannot underflow
        uint8 tokenDecimals = _approvedTokens[token].decimals;
        tokenId = StonkGiftNFT(nft)
            .mint(
                recipient,
                id,
                StonkGiftNFT.GiftMeta({
                    platform: platform,
                    handle: handle,
                    cardTheme: cardTheme,
                    message: message,
                    sharesUI: IB20(token).toUIAmount(rawAmount) * 10 ** (18 - uint256(tokenDecimals)),
                    costBasisUSD: costBasisUSD,
                    // casting to 'uint64' is safe because block timestamps fit in uint64 until year 2554
                    // forge-lint: disable-next-line(unsafe-typecast)
                    claimedAt: uint64(block.timestamp)
                })
            );
    }

    /// @dev Owner failures revert with the system's own selector instead of
    ///      OpenZeppelin's `OwnableUnauthorizedAccount`.
    function _checkOwner() internal view override {
        if (owner() != msg.sender) revert NotOwner();
    }
}
