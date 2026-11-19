// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {StonkGiftErrors} from "./StonkGiftErrors.sol";

/// @title Escrow holding every StonkGift deposit, pot and payout.
/// @notice Phase-1 skeleton: the approved-token registry, the trusted
///         claim signer and owner administration. Deposit, claim and
///         refund logic lands on this contract in later tasks.
contract StonkGiftEscrow is Ownable2Step, StonkGiftErrors {
    /// @notice Feed and policy configuration for one B20 token.
    struct ApprovedToken {
        bool enabled;
        address feed;
        bytes32 policyId;
    }

    /// @notice Address whose EIP-712 signatures authorize claims.
    address public trustedSigner;

    mapping(address => ApprovedToken) private _approvedTokens;

    event ApprovedTokenSet(address indexed token, bool enabled, address feed, bytes32 policyId);
    event TrustedSignerChanged(address indexed signer);

    constructor() Ownable(msg.sender) {}

    /// @notice Registry entry for `token`; all fields zero when unregistered.
    function approvedToken(address token) public view returns (ApprovedToken memory) {
        return _approvedTokens[token];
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
