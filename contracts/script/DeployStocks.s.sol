// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {StonkGiftEscrow} from "../src/StonkGiftEscrow.sol";
import {MockAggregator} from "../src/mocks/MockAggregator.sol";
import {MockB20} from "../src/mocks/MockB20.sol";
import {MockPricedSwapRouter} from "../src/mocks/MockPricedSwapRouter.sol";

/// @title Adds twelve mock tokenized stocks and a priced router to Base Sepolia.
/// @notice Deploys a `MockB20` and an 8-decimal `MockAggregator` per stock,
///         approves each on the live escrow, deploys `MockPricedSwapRouter`,
///         registers all thirteen feeds (the existing AAPLt included), funds
///         the router with every stock, points the escrow at it as router
///         and quoter, and re-prices AAPLt. The sheet is rewritten with every
///         existing key preserved plus `stocks`, `swapRouter` and `quoter`.
///         Refuses to run again once the sheet has `stocks` unless
///         `FORCE_STOCKS=true`, and writes the sheet only on a real
///         broadcast. Must be run by the escrow owner. Pinned to chain id 84532.
contract DeployStocks is Script {
    /// @notice Base Sepolia; the only chain this script may run on.
    uint256 private constant BASE_SEPOLIA_CHAIN_ID = 84532;

    /// @notice Whole tokens of each stock minted to the router's inventory.
    uint256 private constant ROUTER_STOCK = 1_000_000;

    /// @notice New AAPLt feed answer, 8 decimals ($231.36).
    int256 private constant AAPL_PRICE = 231.36e8;

    string private constant AAPL_NAME = unicode"Apple · Test";

    struct Spec {
        string symbol;
        string name;
        int256 price;
    }

    /// @dev Output of one stock's deployment, in sheet order.
    struct Listed {
        string symbol;
        string name;
        address token;
        address feed;
    }

    function _specs() private pure returns (Spec[12] memory s) {
        s[0] = Spec("NVDAt", "Mock NVIDIA", 144.28e8);
        s[1] = Spec("MSFTt", "Mock Microsoft", 428.90e8);
        s[2] = Spec("GOOGLt", "Mock Alphabet", 179.45e8);
        s[3] = Spec("METAt", "Mock Meta", 592.10e8);
        s[4] = Spec("NFLXt", "Mock Netflix", 884.75e8);
        s[5] = Spec("COINt", "Mock Coinbase", 298.40e8);
        s[6] = Spec("PYPLt", "Mock PayPal", 86.12e8);
        s[7] = Spec("SPOTt", "Mock Spotify", 467.30e8);
        s[8] = Spec("SHOPt", "Mock Shopify", 109.85e8);
        s[9] = Spec("ABNBt", "Mock Airbnb", 138.60e8);
        s[10] = Spec("ADBEt", "Mock Adobe", 512.04e8);
        s[11] = Spec("CRMt", "Mock Salesforce", 334.90e8);
    }

    /// @notice Deploys, wires and records the stocks.
    /// @dev Requires `DEPLOYER_PK`; `DEPLOYMENT_FILE` (default
    ///      `base-sepolia.json`) names a sheet under `<projectRoot>/../deployments`.
    function run() external {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "Base Sepolia (84532) only");

        uint256 deployerKey = vm.envUint("DEPLOYER_PK");
        string memory file = vm.envOr("DEPLOYMENT_FILE", string("base-sepolia.json"));
        string memory path = string.concat(vm.projectRoot(), "/../deployments/", file);
        string memory existing = vm.readFile(path);

        require(
            !vm.keyExistsJson(existing, ".stocks") || vm.envOr("FORCE_STOCKS", false), "stocks already deployed"
        );

        StonkGiftEscrow escrow = StonkGiftEscrow(vm.parseJsonAddress(existing, ".escrow"));
        Spec[12] memory specs = _specs();
        Listed[] memory listed = new Listed[](13);
        listed[0] = Listed("AAPLt", AAPL_NAME, vm.parseJsonAddress(existing, ".stock"), vm.parseJsonAddress(existing, ".feed"));

        vm.startBroadcast(deployerKey);
        MockPricedSwapRouter router = new MockPricedSwapRouter();
        MockAggregator(listed[0].feed).setAnswer(AAPL_PRICE);
        for (uint256 i = 0; i < specs.length; i++) {
            MockB20 token = new MockB20(specs[i].name, specs[i].symbol, 18);
            MockAggregator feed = new MockAggregator(specs[i].price, 8);
            escrow.setApprovedToken(address(token), true, address(feed), bytes32(0));
            listed[i + 1] = Listed(specs[i].symbol, specs[i].name, address(token), address(feed));
        }
        for (uint256 i = 0; i < listed.length; i++) {
            router.setFeed(listed[i].token, listed[i].feed);
            MockB20(listed[i].token).mint(address(router), ROUTER_STOCK * 10 ** MockB20(listed[i].token).decimals());
        }
        escrow.setSwapRouter(address(router), address(router));
        vm.stopBroadcast();

        string memory obj = "deployment";
        // serializeJson replaces the object wholesale, so seed it with the array first
        vm.serializeJson(obj, string.concat('{"stocks":', _stocksJson(listed), "}"));
        vm.serializeAddress(obj, "deployer", vm.parseJsonAddress(existing, ".deployer"));
        vm.serializeAddress(obj, "stock", listed[0].token);
        vm.serializeAddress(obj, "feed", listed[0].feed);
        vm.serializeAddress(obj, "usdc", vm.parseJsonAddress(existing, ".usdc"));
        vm.serializeAddress(obj, "swapRouter", address(router));
        vm.serializeAddress(obj, "quoter", address(router));
        vm.serializeAddress(obj, "escrow", address(escrow));
        vm.serializeAddress(obj, "nft", vm.parseJsonAddress(existing, ".nft"));
        vm.serializeAddress(obj, "trustedSigner", vm.parseJsonAddress(existing, ".trustedSigner"));
        if (vm.keyExistsJson(existing, ".names")) {
            vm.serializeAddress(obj, "names", vm.parseJsonAddress(existing, ".names"));
        }
        if (vm.keyExistsJson(existing, ".namesStartBlock")) {
            vm.serializeUint(obj, "namesStartBlock", vm.parseJsonUint(existing, ".namesStartBlock"));
        }
        vm.serializeUint(obj, "startBlock", vm.parseJsonUint(existing, ".startBlock"));
        string memory json = vm.serializeUint(obj, "chainId", vm.parseJsonUint(existing, ".chainId"));
        // only a real broadcast records addresses; a dry run or simulation must leave the sheet alone
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) {
            vm.writeJson(json, path);
        }
    }

    function _stocksJson(Listed[] memory listed) private returns (string memory out) {
        out = "[";
        for (uint256 i = 0; i < listed.length; i++) {
            string memory key = string.concat("stock", vm.toString(i));
            vm.serializeString(key, "symbol", listed[i].symbol);
            vm.serializeString(key, "name", listed[i].name);
            vm.serializeAddress(key, "address", listed[i].token);
            string memory item = vm.serializeAddress(key, "feed", listed[i].feed);
            out = string.concat(out, i == 0 ? "" : ",", item);
        }
        out = string.concat(out, "]");
    }
}
