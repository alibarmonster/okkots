// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";

import {OkkotsNames} from "../src/OkkotsNames.sol";
import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {StonkGiftNFT} from "../src/StonkGiftNFT.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {MockSwapRouter} from "../src/mocks/MockSwapRouter.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";

/// @title Base Sepolia deployment of the full mock swap stack.
/// @notice Deploys the stock, feed, USDC, the fixed-rate mock router, the
///         escrow and the receipt NFT, wires every registry the swap
///         route needs, funds the router's stock inventory, and writes
///         every address plus the chain id to
///         `deployments/base-sepolia.json` for the shell scripts.
///         Pinned to chain id 84532 so a mistaken RPC can never land the
///         mock stack on Base mainnet.
contract DeployTestnet is Script {
    /// @notice Base Sepolia; the only chain this script may run on.
    uint256 private constant BASE_SEPOLIA_CHAIN_ID = 84532;

    /// @notice Mock rate: one 18-dec stock unit per dollar, so 1 USDC raw
    ///         unit (the 6-dec cent-slice) buys 1e12 stock raw units.
    uint256 private constant STOCK_PER_PAY = 1e12;

    /// @notice Stock inventory the mock router pays swaps out of.
    uint256 private constant ROUTER_STOCK = 1_000_000e18;

    /// @notice Deploys, wires and records the whole stack.
    /// @dev Requires `DEPLOYER_PK` and `SIGNER_PK` in the environment.
    ///      Neither key signs here: the deployer key funds the broadcast,
    ///      and the signer only contributes its address as
    ///      `trustedSigner`. Re-running deploys a fresh stack and
    ///      overwrites the JSON, so the sheet always matches the chain.
    function run() external {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "Base Sepolia (84532) only");

        uint256 deployerKey = vm.envUint("DEPLOYER_PK");
        address signer = vm.addr(vm.envUint("SIGNER_PK"));
        address deployer = vm.addr(deployerKey);

        vm.startBroadcast(deployerKey);
        MockB20 stock = new MockB20("StonkGift Mock AAPL", "AAPLt", 18);
        MockAggregator feed = new MockAggregator(100e8, 8);
        MockUSDC usdc = new MockUSDC();
        MockSwapRouter router = new MockSwapRouter(STOCK_PER_PAY);
        StonkGiftEscrow escrow = new StonkGiftEscrow();
        StonkGiftNFT nft = new StonkGiftNFT(address(escrow));
        OkkotsNames names = new OkkotsNames();

        escrow.setNft(address(nft));
        escrow.setApprovedToken(address(stock), true, address(feed), bytes32(0));
        escrow.setPayToken(address(usdc), true);
        escrow.setSwapRouter(address(router), address(router));
        escrow.setTrustedSigner(signer);

        // the mock router pays swaps from its own inventory
        stock.mint(address(router), ROUTER_STOCK);
        vm.stopBroadcast();

        string memory dir = string.concat(vm.projectRoot(), "/../deployments");
        vm.createDir(dir, true);
        string memory obj = "deployment";
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "stock", address(stock));
        vm.serializeAddress(obj, "feed", address(feed));
        vm.serializeAddress(obj, "usdc", address(usdc));
        vm.serializeAddress(obj, "swapRouter", address(router));
        vm.serializeAddress(obj, "escrow", address(escrow));
        vm.serializeAddress(obj, "nft", address(nft));
        vm.serializeAddress(obj, "trustedSigner", signer);
        vm.serializeAddress(obj, "names", address(names));
        vm.serializeUint(obj, "namesStartBlock", block.number);
        vm.serializeUint(obj, "startBlock", block.number);
        string memory json = vm.serializeUint(obj, "chainId", block.chainid);
        vm.writeJson(json, string.concat(dir, "/base-sepolia.json"));
    }
}
