// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {MockAggregator} from "../../src/mocks/MockAggregator.sol";
import {MockB20} from "../../src/mocks/MockB20.sol";
import {MockFeeOnTransferB20} from "../../src/mocks/MockFeeOnTransferB20.sol";
import {StonkGiftEscrow} from "../../src/StonkGiftEscrow.sol";

/// @title Bounded-actor handler for the adversarial invariant suite.
/// @notice Wraps every escrow money path in a bound-and-continue call so
///         the fuzzer can mix deposits, pots, claims, refunds, fee-token
///         attempts and time warps in one sequence. Records the gift and
///         pot ids the fuzz created plus one settle counter per id, so
///         the invariants assert custody coverage and single settlement
///         from live chain state, never from handler bookkeeping alone.
///         The fee-on-transfer token is wired in but never approved: the
///         fuzz keeps trying to deposit and open pots with it, and the
///         suite fails the moment the registry admits it.
contract EscrowHandler {
    /// @dev Bound cheatcode handle: the handler warps time, pranks gift
    ///      senders and signs claims itself.
    Vm internal constant VM = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

    /// @notice Deposits and contributions are bounded to this many raw units.
    uint256 public constant MAX_AMOUNT = 1000e18;
    /// @notice Warps advance at most this far per call.
    uint256 public constant MAX_WARP = 72 hours;
    /// @notice Claim authorizations live this long from the acting block.
    uint256 public constant CLAIM_TTL = 1 hours;

    // == HandleLib.hash("x", "whale") for the already-lowercase handle
    bytes32 internal constant HANDLE_HASH = keccak256(abi.encode("x", "whale"));
    bytes32 internal constant MILESTONE_HASH = bytes32("milestone");

    uint256 internal constant SIGNER_PK = 0xA11CE;

    /// @notice Payout recipient bound into every claim authorization.
    address internal constant RECIPIENT = address(0xB0B);

    StonkGiftEscrow public immutable escrow;
    MockB20 public immutable cleanToken;
    MockFeeOnTransferB20 public immutable feeToken;
    MockAggregator public immutable feed;
    address public immutable signer;

    /// @dev Fee-token deposit or pot creation the escrow wrongly accepted.
    bool internal _feeGiftAccepted;
    bool internal _feePotAccepted;

    bytes32[] internal _giftIds;
    bytes32[] internal _potIds;
    mapping(bytes32 => address) internal _giftSender;
    /// @dev Successful settlements per gift; two means a double settle.
    mapping(bytes32 => uint256) internal _giftSettles;
    /// @dev Gift status right after its first settlement; zero = never settled.
    mapping(bytes32 => uint8) internal _giftSettleStatus;
    mapping(bytes32 => uint256) internal _potSettles;
    /// @dev True once `claimPot` succeeded, so a pot's frozen total stops
    ///      counting as held.
    mapping(bytes32 => bool) internal _potClaimed;
    /// @dev Dispute bond currently held for a pot: set on a successful
    ///      dispute, cleared when an upheld claim folds it into the payout
    ///      or a rejection refunds it. Part of the custody invariant.
    mapping(bytes32 => uint256) internal _potBonds;

    constructor(StonkGiftEscrow escrow_, MockB20 cleanToken_, MockFeeOnTransferB20 feeToken_, MockAggregator feed_) {
        escrow = escrow_;
        cleanToken = cleanToken_;
        feeToken = feeToken_;
        feed = feed_;
        signer = VM.addr(SIGNER_PK);
    }

    // ------------------------------------------------------------------
    // Fuzz actions; every one bounded, every failure caught not thrown.
    // ------------------------------------------------------------------

    /// @dev Deposits a bounded TIME or MILESTONE gift from the fuzz sender.
    function depositGift(uint256 amountSeed, uint256 typeSeed) external {
        StonkGiftEscrow.DepositParams memory p;
        p.token = address(cleanToken);
        p.amount = 1 + amountSeed % MAX_AMOUNT;
        p.platform = "x";
        p.handle = "whale";
        p.cardTheme = "neon";
        p.message = "gm";
        p.unlockTimestamp = uint64(block.timestamp);
        p.expiryTimestamp = uint64(block.timestamp + 48 hours);
        p.unlockType = typeSeed % 2 == 0 ? StonkGiftEscrow.UnlockType.TIME : StonkGiftEscrow.UnlockType.MILESTONE;
        p.milestoneHash = MILESTONE_HASH;
        p.maxCostBasisUSD = 0;
        try escrow.depositGift(p) returns (bytes32 giftId) {
            _giftIds.push(giftId);
            _giftSender[giftId] = msg.sender;
        } catch {}
    }

    /// @dev Opens a 48 h pot on the clean token from the fuzz sender.
    function createPot() external {
        try escrow.createPot(
            address(cleanToken), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours)
        ) returns (
            bytes32 potId
        ) {
            _potIds.push(potId);
        } catch {}
    }

    /// @dev Joins a tracked pot with a bounded stake.
    function contribute(uint256 potSeed, uint256 amountSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.contribute(potId, 1 + amountSeed % MAX_AMOUNT, 0) {} catch {}
    }

    /// @dev Pulls the fuzz sender's live stake back out of a tracked pot.
    function refundContribution(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.refundContribution(potId, msg.sender) {} catch {}
    }

    /// @dev Attempts a claim on any tracked gift, settled or not, so the
    ///      fuzzer keeps replaying claims against already-settled gifts.
    function claimGift(uint256 giftSeed) external {
        if (_giftIds.length == 0) return;
        bytes32 giftId = _giftIds[giftSeed % _giftIds.length];
        StonkGiftEscrow.Gift memory g = escrow.gifts(giftId);
        if (g.unlockType == StonkGiftEscrow.UnlockType.TIME) {
            StonkGiftEscrow.ClaimAuth memory a = _timeAuth(giftId);
            try escrow.claimGift(a, _sign(escrow.hashClaimAuth(a))) {
                _markGiftSettled(giftId, uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
            } catch {}
        } else {
            StonkGiftEscrow.MilestoneClaimAuth memory a = _milestoneAuth(giftId);
            try escrow.claimMilestoneGift(a, _sign(escrow.hashMilestoneClaimAuth(a))) {
                _markGiftSettled(giftId, uint8(StonkGiftEscrow.GiftStatus.CLAIMED));
            } catch {}
        }
    }

    /// @dev Attempts an expiry refund as the gift's recorded sender.
    function refundExpiredGift(uint256 giftSeed) external {
        if (_giftIds.length == 0) return;
        bytes32 giftId = _giftIds[giftSeed % _giftIds.length];
        VM.startPrank(_giftSender[giftId]);
        try escrow.refundExpiredGift(giftId) {
            _markGiftSettled(giftId, uint8(StonkGiftEscrow.GiftStatus.REFUNDED));
        } catch {}
        VM.stopPrank();
    }

    /// @dev Attempts a milestone claim on any tracked pot, claimed or
    ///      not, so the fuzzer keeps replaying claims against settled pots.
    function claimPot(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        StonkGiftEscrow.MilestoneClaimAuth memory a = _milestoneAuth(potId);
        try escrow.claimPot(potId, a, _sign(escrow.hashMilestoneClaimAuth(a))) {
            _potSettles[potId]++;
            _potClaimed[potId] = true;
            // an upheld claim folds any dispute bond into the payout
            _potBonds[potId] = 0;
        } catch {}
    }

    /// @dev Proposes a tracked pot's milestone with the shared recipient.
    function proposeMilestone(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.proposePotMilestone(potId, RECIPIENT, "fuzz-proof") {} catch {}
    }

    /// @dev Disputes a tracked pot as the fuzz sender; only live
    ///      contributors succeed, and their bond joins the custody sum.
    function disputeMilestone(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.disputePotMilestone(potId) {
            _potBonds[potId] = escrow.potMilestone(potId).bond;
        } catch {}
    }

    /// @dev Finalizes a tracked pot's proposal, disputed or not.
    function finalizeMilestone(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.finalizePotMilestone(potId) {} catch {}
    }

    /// @dev Attempts the unsigned payout on any tracked pot, so the fuzzer
    ///      keeps probing pots whose milestone never resolved.
    function claimResolvedPot(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.claimResolvedPot(potId) {
            _potSettles[potId]++;
            _potClaimed[potId] = true;
        } catch {}
    }

    /// @dev Signer-rejects a tracked pot's disputed milestone; a success
    ///      refunds the bond and leaves the pot to contributor refunds.
    function rejectMilestone(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        StonkGiftEscrow.PotRejectionAuth memory a = StonkGiftEscrow.PotRejectionAuth({
            potId: potId, milestoneHash: MILESTONE_HASH, deadline: block.timestamp + CLAIM_TTL
        });
        try escrow.rejectPotMilestone(potId, a, _sign(escrow.hashPotRejectionAuth(a))) {
            _potBonds[potId] = 0;
        } catch {}
    }

    /// @dev Reclaims a dispute bond after expiry without any signer ruling.
    function reclaimBond(uint256 potSeed) external {
        if (_potIds.length == 0) return;
        bytes32 potId = _potIds[potSeed % _potIds.length];
        try escrow.reclaimExpiredDisputeBond(potId) {
            _potBonds[potId] = 0;
        } catch {}
    }

    /// @dev Warps forward up to `MAX_WARP` and refreshes the mock round so
    ///      deposits stay priceable at the new time.
    function warp(uint256 deltaSeed) external {
        VM.warp(block.timestamp + 1 + deltaSeed % MAX_WARP);
        feed.setUpdatedAt(uint64(block.timestamp));
    }

    /// @dev Keeps trying to deposit the fee token; the registry must keep
    ///      rejecting it, and a success trips the suite immediately.
    function feeDeposit(uint256 amountSeed) external {
        StonkGiftEscrow.DepositParams memory p;
        p.token = address(feeToken);
        p.amount = 1 + amountSeed % MAX_AMOUNT;
        p.platform = "x";
        p.handle = "whale";
        p.cardTheme = "neon";
        p.message = "gm";
        p.unlockTimestamp = uint64(block.timestamp);
        p.expiryTimestamp = uint64(block.timestamp + 48 hours);
        p.unlockType = StonkGiftEscrow.UnlockType.TIME;
        p.milestoneHash = MILESTONE_HASH;
        p.maxCostBasisUSD = 0;
        try escrow.depositGift(p) returns (bytes32 giftId) {
            _feeGiftAccepted = true;
            _giftIds.push(giftId);
            _giftSender[giftId] = msg.sender;
        } catch {}
    }

    /// @dev Keeps trying to open a pot on the fee token; same contract.
    function feeCreatePot() external {
        try escrow.createPot(
            address(feeToken), "x", "whale", MILESTONE_HASH, uint64(block.timestamp + 48 hours)
        ) returns (
            bytes32 potId
        ) {
            _feePotAccepted = true;
            _potIds.push(potId);
        } catch {}
    }

    // ------------------------------------------------------------------
    // State the invariants read.
    // ------------------------------------------------------------------

    function giftCount() external view returns (uint256) {
        return _giftIds.length;
    }

    function giftAt(uint256 i) external view returns (bytes32) {
        return _giftIds[i];
    }

    function giftSettleCount(bytes32 giftId) external view returns (uint256) {
        return _giftSettles[giftId];
    }

    function giftSettleStatus(bytes32 giftId) external view returns (uint8) {
        return _giftSettleStatus[giftId];
    }

    function potCount() external view returns (uint256) {
        return _potIds.length;
    }

    function potAt(uint256 i) external view returns (bytes32) {
        return _potIds[i];
    }

    function potSettleCount(bytes32 potId) external view returns (uint256) {
        return _potSettles[potId];
    }

    function potClaimed(bytes32 potId) external view returns (bool) {
        return _potClaimed[potId];
    }

    function potBond(bytes32 potId) external view returns (uint256) {
        return _potBonds[potId];
    }

    function feeGiftAccepted() external view returns (bool) {
        return _feeGiftAccepted;
    }

    function feePotAccepted() external view returns (bool) {
        return _feePotAccepted;
    }

    // ------------------------------------------------------------------
    // Helpers.
    // ------------------------------------------------------------------

    /// @dev TIME-claim authorization for `giftId`, bound to the recipient
    ///      and live one hour from the acting block.
    function _timeAuth(bytes32 giftId) internal view returns (StonkGiftEscrow.ClaimAuth memory) {
        return StonkGiftEscrow.ClaimAuth({
            giftId: giftId, handleHash: HANDLE_HASH, recipient: RECIPIENT, deadline: block.timestamp + CLAIM_TTL
        });
    }

    /// @dev Milestone authorization; a pot id rides in the `giftId` field.
    function _milestoneAuth(bytes32 id) internal view returns (StonkGiftEscrow.MilestoneClaimAuth memory) {
        return StonkGiftEscrow.MilestoneClaimAuth({
            giftId: id,
            handleHash: HANDLE_HASH,
            recipient: RECIPIENT,
            milestoneHash: MILESTONE_HASH,
            deadline: block.timestamp + CLAIM_TTL
        });
    }

    /// @dev Trusted-signer EIP-712 signature over `digest`.
    function _sign(bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = VM.sign(SIGNER_PK, digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev Records one more successful settlement of `giftId` and the
    ///      status it settled into; a second call means a double settle.
    function _markGiftSettled(bytes32 giftId, uint8 status) private {
        _giftSettles[giftId]++;
        _giftSettleStatus[giftId] = status;
    }
}
