// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";

/// @title On-chain username registry for okkots creators.
/// @notice First come, first served usernames, one per address, permanent.
///         A name doubles as the creator's gift handle: every storage key and
///         event hash is the escrow's `keccak256(abi.encode("okkots", name))`,
///         so an indexer can join names to gifts without any translation.
/// @dev No owner, admin, transfer or rename. Registration and profile edits
///      can be relayed by anyone with an EIP-712 signature from the name's
///      owner; one nonce counter per owner covers both message types.
contract OkkotsNames is EIP712, Nonces {
    /// @notice Platform prefix mixed into every handle hash.
    string public constant PLATFORM = "okkots";
    uint256 public constant MIN_NAME_LENGTH = 3;
    uint256 public constant MAX_NAME_LENGTH = 20;
    /// @notice Cap on `displayName` in bytes.
    uint256 public constant MAX_DISPLAY_NAME_LENGTH = 48;
    /// @notice Cap on `bio` in bytes.
    uint256 public constant MAX_BIO_LENGTH = 160;

    bytes32 public constant REGISTER_TYPEHASH = keccak256(
        "Register(string name,address owner,string displayName,string bio,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant SET_PROFILE_TYPEHASH =
        keccak256("SetProfile(string name,string displayName,string bio,uint256 nonce,uint256 deadline)");

    /// @dev Name is not 3-20 bytes of `[a-z0-9_]`.
    error NameInvalid();
    /// @dev Name collides with an app route or brand word.
    error NameReserved();
    /// @dev Another address already holds the name.
    error NameTaken();
    /// @dev The address already holds a name; one per address.
    error OwnerHasName();
    /// @dev Caller (or the signed owner) does not hold the name.
    error NotNameOwner();
    /// @dev Display name or bio exceeds its byte cap.
    error ProfileTooLong();
    /// @dev `block.timestamp` is past the signed deadline.
    error SignatureExpired();
    /// @dev Signature malformed, wrong signer, wrong nonce or wrong fields.
    error InvalidSignature();

    struct Profile {
        string displayName;
        string bio;
    }

    /// @notice A name was claimed.
    /// @param nameHash `handleHashOf(name)`, the escrow's handle hash.
    event NameRegistered(
        bytes32 indexed nameHash, string name, address indexed owner, string displayName, string bio
    );
    /// @notice The owner replaced their profile text.
    event ProfileUpdated(bytes32 indexed nameHash, string displayName, string bio);

    mapping(bytes32 => address) private _owners;
    mapping(address => string) private _names;
    mapping(bytes32 => Profile) private _profiles;

    constructor() EIP712("OkkotsNames", "1") {}

    /// @notice Claim `name` for the caller.
    function register(string calldata name, string calldata displayName, string calldata bio) external {
        _register(name, msg.sender, displayName, bio);
    }

    /// @notice Claim `name` for `owner` using their signature; anyone may relay.
    /// @dev Signed digest is `hashRegister(name, owner, displayName, bio, nonces(owner), deadline)`.
    function registerFor(
        string calldata name,
        address owner,
        string calldata displayName,
        string calldata bio,
        uint256 deadline,
        bytes calldata signature
    ) external {
        if (block.timestamp > deadline) revert SignatureExpired();
        _checkSignature(owner, hashRegister(name, owner, displayName, bio, nonces(owner), deadline), signature);
        _useNonce(owner);
        _register(name, owner, displayName, bio);
    }

    /// @notice Replace the profile of a name the caller holds.
    function setProfile(string calldata name, string calldata displayName, string calldata bio) external {
        if (msg.sender != ownerOf(name)) revert NotNameOwner();
        _setProfile(name, displayName, bio);
    }

    /// @notice Replace a name's profile using the owner's signature; anyone may relay.
    /// @dev Signed digest is `hashSetProfile(name, displayName, bio, nonces(owner), deadline)`.
    ///      An unregistered name reverts `NotNameOwner` before the signature is read.
    function setProfileFor(
        string calldata name,
        string calldata displayName,
        string calldata bio,
        uint256 deadline,
        bytes calldata signature
    ) external {
        if (block.timestamp > deadline) revert SignatureExpired();
        address owner = ownerOf(name);
        if (owner == address(0)) revert NotNameOwner();
        _checkSignature(owner, hashSetProfile(name, displayName, bio, nonces(owner), deadline), signature);
        _useNonce(owner);
        _setProfile(name, displayName, bio);
    }

    /// @notice Holder of `name`, or the zero address when free.
    function ownerOf(string calldata name) public view returns (address) {
        return _owners[handleHashOf(name)];
    }

    /// @notice Name held by `owner`, or "" when none.
    function nameOf(address owner) external view returns (string memory) {
        return _names[owner];
    }

    /// @notice Profile text of `name`; both empty when unregistered.
    function profileOf(string calldata name) external view returns (string memory displayName, string memory bio) {
        Profile storage profile = _profiles[handleHashOf(name)];
        return (profile.displayName, profile.bio);
    }

    /// @notice The escrow's handle hash for `name`.
    function handleHashOf(string memory name) public pure returns (bytes32) {
        return keccak256(abi.encode(PLATFORM, name));
    }

    /// @notice EIP-712 digest the owner signs for `registerFor`.
    function hashRegister(
        string calldata name,
        address owner,
        string calldata displayName,
        string calldata bio,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    REGISTER_TYPEHASH,
                    keccak256(bytes(name)),
                    owner,
                    keccak256(bytes(displayName)),
                    keccak256(bytes(bio)),
                    nonce,
                    deadline
                )
            )
        );
    }

    /// @notice EIP-712 digest the owner signs for `setProfileFor`.
    function hashSetProfile(
        string calldata name,
        string calldata displayName,
        string calldata bio,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    SET_PROFILE_TYPEHASH,
                    keccak256(bytes(name)),
                    keccak256(bytes(displayName)),
                    keccak256(bytes(bio)),
                    nonce,
                    deadline
                )
            )
        );
    }

    function _register(string calldata name, address owner, string calldata displayName, string calldata bio)
        private
    {
        if (!_validName(bytes(name))) revert NameInvalid();
        if (_reserved(name)) revert NameReserved();
        if (bytes(_names[owner]).length != 0) revert OwnerHasName();
        bytes32 nameHash = handleHashOf(name);
        if (_owners[nameHash] != address(0)) revert NameTaken();
        _checkProfile(displayName, bio);

        _owners[nameHash] = owner;
        _names[owner] = name;
        _profiles[nameHash] = Profile(displayName, bio);
        emit NameRegistered(nameHash, name, owner, displayName, bio);
    }

    function _setProfile(string calldata name, string calldata displayName, string calldata bio) private {
        _checkProfile(displayName, bio);
        bytes32 nameHash = handleHashOf(name);
        _profiles[nameHash] = Profile(displayName, bio);
        emit ProfileUpdated(nameHash, displayName, bio);
    }

    function _checkProfile(string calldata displayName, string calldata bio) private pure {
        if (bytes(displayName).length > MAX_DISPLAY_NAME_LENGTH || bytes(bio).length > MAX_BIO_LENGTH) {
            revert ProfileTooLong();
        }
    }

    function _checkSignature(address signer, bytes32 digest, bytes calldata signature) private pure {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError || recovered != signer) revert InvalidSignature();
    }

    function _validName(bytes calldata b) private pure returns (bool) {
        if (b.length < MIN_NAME_LENGTH || b.length > MAX_NAME_LENGTH) return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bool ok = (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "_";
            if (!ok) return false;
        }
        return true;
    }

    function _reserved(string calldata name) private pure returns (bool) {
        bytes32 h = keccak256(bytes(name));
        return h == keccak256("dashboard") || h == keccak256("claim") || h == keccak256("overlay")
            || h == keccak256("receipt") || h == keccak256("api") || h == keccak256("gift")
            || h == keccak256("admin") || h == keccak256("okkots") || h == keccak256("_next");
    }
}
