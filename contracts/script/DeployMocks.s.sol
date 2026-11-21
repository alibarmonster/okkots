// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";

/// @title One-shot mock deployment for the recorded Base Sepolia fallback demo.
/// @notice Deploys the whole mock stack (token, feed, escrow, receipt NFT),
///         wires the escrow to them, and records every address in
///         `docs/notes/sepolia-deploy.md`. Pinned to chain id 84532 so a
///         mistaken RPC can never land the demo stack on Base mainnet.
contract DeployMocks is Script {
    /// @notice Base Sepolia; the only chain this script may run on.
    uint256 private constant BASE_SEPOLIA_CHAIN_ID = 84532;

    /// @notice Deploys and wires the mock stack, then writes the address sheet.
    /// @dev Requires `SIGNER_PK` in the environment; the key itself never
    ///      signs here, only its address becomes `trustedSigner`. The chain-id
    ///      guard runs before any read or deployment.
    function run() external {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "Base Sepolia (84532) only");

        address signer = vm.addr(vm.envUint("SIGNER_PK"));

        // Deployer comes from DEPLOYER_PK so a local anvil run and a real broadcast
        // use the same path, with no CLI flags to forget.
        uint256 deployerKey = vm.envUint("DEPLOYER_PK");
        vm.startBroadcast(deployerKey);
        MockB20 token = new MockB20("StonkGift Mock AAPL", "AAPLt", 18);
        MockAggregator feed = new MockAggregator(int256(100e8), 8);
        StonkGiftEscrow escrow = new StonkGiftEscrow();
        StonkGiftNFT nft = new StonkGiftNFT(address(escrow));

        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
        escrow.setTrustedSigner(signer);
        vm.stopBroadcast();

        string memory notesDir = string.concat(vm.projectRoot(), "/../docs/notes");
        vm.createDir(notesDir, true);
        vm.writeFile(
            string.concat(notesDir, "/sepolia-deploy.md"),
            string.concat(
                "# Base Sepolia mock deployment\n\n",
                "Written by `script/DeployMocks.s.sol` on chain 84532. The\n",
                "trusted signer is derived from `SIGNER_PK` and signs claim\n",
                "authorizations off chain; it holds no contract role.\n\n",
                "| Contract | Address |\n| --- | --- |\n",
                "| MockB20 (AAPLt, 18 decimals) | ",
                vm.toString(address(token)),
                " |\n",
                "| MockAggregator ($100.00, 8 decimals) | ",
                vm.toString(address(feed)),
                " |\n",
                "| StonkGiftEscrow | ",
                vm.toString(address(escrow)),
                " |\n",
                "| StonkGiftNFT | ",
                vm.toString(address(nft)),
                " |\n",
                "| trustedSigner | ",
                vm.toString(signer),
                " |\n"
            )
        );
    }
}
