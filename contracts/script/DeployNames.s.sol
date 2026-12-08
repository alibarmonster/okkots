// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {OkkotsNames} from "../src/OkkotsNames.sol";

/// @title Adds the OkkotsNames registry to an existing Base Sepolia deployment.
/// @notice Deploys only `OkkotsNames` and rewrites the deployment sheet with
///         every existing key preserved plus `names` and `namesStartBlock`,
///         so the live escrow stack is untouched. Pinned to chain id 84532.
contract DeployNames is Script {
    /// @notice Base Sepolia; the only chain this script may run on.
    uint256 private constant BASE_SEPOLIA_CHAIN_ID = 84532;

    /// @notice Deploys the registry and records it in the sheet.
    /// @dev Requires `DEPLOYER_PK`; `DEPLOYMENT_FILE` (default
    ///      `base-sepolia.json`) names a sheet under `<projectRoot>/../deployments`.
    function run() external {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "Base Sepolia (84532) only");

        uint256 deployerKey = vm.envUint("DEPLOYER_PK");
        string memory file = vm.envOr("DEPLOYMENT_FILE", string("base-sepolia.json"));
        string memory path = string.concat(vm.projectRoot(), "/../deployments/", file);
        string memory existing = vm.readFile(path);

        vm.startBroadcast(deployerKey);
        OkkotsNames names = new OkkotsNames();
        vm.stopBroadcast();

        string memory obj = "deployment";
        vm.serializeAddress(obj, "deployer", vm.parseJsonAddress(existing, ".deployer"));
        vm.serializeAddress(obj, "stock", vm.parseJsonAddress(existing, ".stock"));
        vm.serializeAddress(obj, "feed", vm.parseJsonAddress(existing, ".feed"));
        vm.serializeAddress(obj, "usdc", vm.parseJsonAddress(existing, ".usdc"));
        vm.serializeAddress(obj, "swapRouter", vm.parseJsonAddress(existing, ".swapRouter"));
        vm.serializeAddress(obj, "escrow", vm.parseJsonAddress(existing, ".escrow"));
        vm.serializeAddress(obj, "nft", vm.parseJsonAddress(existing, ".nft"));
        vm.serializeAddress(obj, "trustedSigner", vm.parseJsonAddress(existing, ".trustedSigner"));
        if (vm.keyExistsJson(existing, ".quoter")) {
            vm.serializeAddress(obj, "quoter", vm.parseJsonAddress(existing, ".quoter"));
        }
        vm.serializeUint(obj, "startBlock", vm.parseJsonUint(existing, ".startBlock"));
        vm.serializeUint(obj, "chainId", vm.parseJsonUint(existing, ".chainId"));
        vm.serializeAddress(obj, "names", address(names));
        string memory json = vm.serializeUint(obj, "namesStartBlock", block.number);
        vm.writeJson(json, path);
    }
}
