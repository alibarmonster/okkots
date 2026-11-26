// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Typed errors shared by the StonkGift contracts and their tests.
/// @notice Every revert in the system uses one of these selectors. Declaring
///         them in a single interface keeps the escrow, the NFT, the mocks
///         and the test suite from drifting apart as tasks land.
interface StonkGiftErrors {
    /// @dev Deposit amount was zero.
    error AmountZero();

    /// @dev Expiry earlier than deposit time plus 24 hours.
    error ExpiryTooSoon();

    /// @dev Unlock timestamp not strictly earlier than expiry.
    error UnlockAfterExpiry();

    /// @dev Gift message longer than 280 bytes.
    error MessageTooLong();

    /// @dev Handle longer than 32 bytes.
    error HandleTooLong();

    /// @dev Platform name longer than 16 bytes.
    error PlatformTooLong();

    /// @dev Card theme longer than 32 bytes.
    error ThemeTooLong();

    /// @dev Token missing from the approved registry or disabled.
    error TokenNotApproved();

    /// @dev Gift already claimed or refunded.
    error GiftNotPending();

    /// @dev Caller is not the gift sender.
    error NotSender();

    /// @dev Refund requested before the gift expired.
    error NotYetExpired();

    /// @dev Claim requested before the unlock timestamp.
    error TooEarly();

    /// @dev Claim requested at or after expiry.
    error Expired();

    /// @dev Claim hash does not match the signed authorization.
    error InvalidSignature();

    /// @dev Authorization nonce already consumed.
    error NonceMismatch();

    /// @dev Token policy exists and the claim recipient is not authorized.
    error RecipientNotAuthorized(address account);

    /// @dev Admin function called by a non-owner.
    error NotOwner();

    /// @dev Recovered signer is not the trusted claim signer.
    error NotSigner();

    /// @dev Feed answer at deposit above the sender's `maxCostBasisUSD` guard.
    error PriceMoved();

    /// @dev Feed answer negative or zero; unusable as a cost basis.
    error InvalidPrice();

    /// @dev Feed round untimestamped or older than `maxPriceAge`.
    error StalePrice(uint64 updatedAt);

    /// @dev Feed round timestamped after the current block.
    error FuturePrice(uint64 updatedAt);

    /// @dev Feed round not yet completed (`answeredInRound < roundId`).
    error IncompleteRound();

    /// @dev Feed does not report 8-decimal answers.
    error FeedDecimalsUnsupported(uint8 decimals);

    /// @dev Token reports zero decimals or more than 18; the receipt's
    ///      18-decimal share format needs 1..18.
    error TokenDecimalsUnsupported(uint8 decimals);

    /// @dev Tokens received differ from the requested amount (fee-on-transfer).
    error AmountMismatch();

    /// @dev Payout balance delta differs from the recorded amount
    ///      (outgoing fee or rebasing token).
    error TransferNotExact(uint256 received, uint256 expected);

    /// @dev Deposit attempted while the owner paused deposits.
    error DepositsPaused();

    /// @dev Transfer or burn of a minted receipt; receipts are soulbound.
    error Soulbound();

    /// @dev `mint` called by an address other than the escrow.
    error NotMinter();

    /// @dev Pot already claimed or otherwise not open for the operation.
    error PotNotPending();

    /// @dev Ninth distinct contributor; a pot lists at most eight.
    error PotFull();

    /// @dev Refund requested with no live contribution recorded.
    error NotContributor();

    /// @dev Receipt contract's minter is not this escrow.
    error NftMinterMismatch();

    /// @dev Approved policy id is not configured on the token.
    error PolicyMissing(bytes32 policyId);

    /// @dev Swap attempted, or the router configured, with a zero router
    ///      or quoter address.
    error SwapRouterNotSet();

    /// @dev Swap paid with a token missing from the pay-token set.
    error PayTokenNotEnabled(address token);

    /// @dev Swap requested with the payment token equal to the stock token.
    error SameTokenSwap();

    /// @dev Swap requested with a zero `minStockOut` floor.
    error MinStockOutZero();

    /// @dev Swap deadline already in the past.
    error SwapDeadlineExpired();

    /// @dev Stock received by the swap below the caller's floor.
    error SwapOutputTooLow(uint256 received, uint256 minStockOut);

    /// @dev Token enabled in both the stock allowlist and the pay-token
    ///      set; a pay token is never gifteable as stock.
    error TokenRoleConflict(address token);

    /// @dev Pay token reports zero decimals or more than eight, which the
    ///      8-decimal USD cost-basis normalization cannot express.
    error PayTokenDecimalsUnsupported(uint8 decimals);

    /// @dev Pot milestone operation reached in the wrong stage (propose on
    ///      an already-proposed milestone, finalize on a disputed one,
    ///      unsigned claim before resolution, and so on).
    error MilestoneStageInvalid();

    /// @dev Finalize requested while the challenge window is still open.
    error ChallengeWindowOpen();

    /// @dev Dispute requested after the challenge window closed.
    error ChallengeWindowClosed();

    /// @dev Dispute requested by an address with no live contribution.
    error NotParticipant();

    /// @dev Milestone proposal named the zero address as payout recipient.
    error RecipientZero();

    /// @dev Queued signer rotation applied before its delay elapsed.
    error SignerChangeTooEarly();

    /// @dev Signer rotation applied with nothing queued.
    error NoPendingSignerChange();

    /// @dev Signer rotation queued the zero address.
    error SignerZero();

    /// @dev A pay token was enabled whose contract exposes no EIP-2612
    ///      `permit`, so the gasless gift route could never pull funds
    ///      from it. Detected at registration, not at the first gift.
    error PayTokenPermitUnsupported(address token);
}
