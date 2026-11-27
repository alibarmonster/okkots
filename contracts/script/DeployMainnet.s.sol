// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";
import {BaseMainnet} from "../src/libraries/BaseMainnet.sol";

/// @title Base mainnet deployment wiring live AAPLc, Chainlink feed, USDC and Uniswap v3.
/// @notice Pinned to chain id 8453 so a testnet or local RPC can never broadcast
///         production addresses into the wrong network. Writes `deployments/base-mainnet.json`.
contract DeployMainnet is Script {
    function run() external {
        require(block.chainid == BaseMainnet.CHAIN_ID, "Base mainnet (8453) only");

        uint256 deployerKey = vm.envUint("DEPLOYER_PK");
        address signer = vm.addr(vm.envUint("SIGNER_PK"));
        address deployer = vm.addr(deployerKey);
        bytes32 policyId = vm.envOr("B20_AAPLC_POLICY_ID", bytes32(0));

        vm.startBroadcast(deployerKey);
        StonkGiftEscrow escrow = new StonkGiftEscrow();
        StonkGiftNFT nft = new StonkGiftNFT(address(escrow));

        escrow.setNft(address(nft));
        escrow.setApprovedToken(BaseMainnet.AAPLC, true, BaseMainnet.AAPLC_USD_FEED, policyId);
        escrow.setPayToken(BaseMainnet.USDC, true);
        escrow.setSwapRouter(BaseMainnet.SWAP_ROUTER_02, BaseMainnet.QUOTER_V2);
        escrow.setTrustedSigner(signer);
        vm.stopBroadcast();

        string memory dir = string.concat(vm.projectRoot(), "/../deployments");
        vm.createDir(dir, true);
        string memory obj = "deployment";
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "stock", BaseMainnet.AAPLC);
        vm.serializeAddress(obj, "feed", BaseMainnet.AAPLC_USD_FEED);
        vm.serializeAddress(obj, "usdc", BaseMainnet.USDC);
        vm.serializeAddress(obj, "swapRouter", BaseMainnet.SWAP_ROUTER_02);
        vm.serializeAddress(obj, "quoter", BaseMainnet.QUOTER_V2);
        vm.serializeAddress(obj, "escrow", address(escrow));
        vm.serializeAddress(obj, "nft", address(nft));
        vm.serializeAddress(obj, "trustedSigner", signer);
        vm.serializeBytes32(obj, "policyId", policyId);
        vm.serializeUint(obj, "startBlock", block.number);
        string memory json = vm.serializeUint(obj, "chainId", block.chainid);
        vm.writeJson(json, string.concat(dir, "/base-mainnet.json"));
    }
}
