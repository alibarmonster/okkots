// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {StonkGiftErrors} from "../StonkGiftErrors.sol";

/// @title Platform-scoped handle normalizer.
/// @notice Lowercases an ASCII handle and hashes it together with the
///         platform, so the same display handle on two platforms yields
///         different claim identities and case never separates a gift
///         from its claim signature.
library HandleLib {
    /// @dev Handle contained a byte above 0x7f or an `@`.
    error HandleInvalid();

    uint256 public constant MAX_HANDLE_LENGTH = 32;

    /// @notice Normalized identity of (platform, handle).
    /// @dev Lowercases in place inside the `bytes` copy returned by the
    ///      conversion, then re-encodes the lowered string. Reverts
    ///      `HandleTooLong` past 32 bytes and `HandleInvalid` on non-ASCII
    ///      bytes or an at-sign, since handles are stored without the sigil.
    /// @param platform Verbatim platform name, e.g. "x" or "twitch".
    /// @param handle Display handle; upper-case ASCII is lowered.
    /// @return keccak256(abi.encode(platform, loweredHandle)).
    function hash(string memory platform, string memory handle) internal pure returns (bytes32) {
        bytes memory lowered = bytes(handle);
        if (lowered.length > MAX_HANDLE_LENGTH) revert StonkGiftErrors.HandleTooLong();
        for (uint256 i; i < lowered.length; ++i) {
            uint8 b = uint8(lowered[i]);
            if (b > 0x7f || b == uint8(bytes1("@"))) revert HandleInvalid();
            if (b >= 65 && b <= 90) lowered[i] = bytes1(b + 32);
        }
        return keccak256(abi.encode(platform, string(lowered)));
    }
}
