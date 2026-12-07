// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";

import {MockUSD} from "../src/MockUSD.sol";
import {PayLink} from "../src/PayLink.sol";

contract DeployPayLink is Script {
    uint256 public constant INITIAL_SUPPLY = 1_000_000 * 10 ** 6;

    function run() external returns (MockUSD token, PayLink payLink) {
        uint256 deployerPrivateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");

        vm.startBroadcast(deployerPrivateKey);

        // 1. Deploy the ERC-20 payment token.
        token = new MockUSD(INITIAL_SUPPLY);

        // 2. Configure PayLink with the deployed token address.
        payLink = new PayLink(address(token));

        vm.stopBroadcast();

        console2.log("MockUSD deployed at:", address(token));
        console2.log("PayLink deployed at:", address(payLink));
        console2.log("Deployer:", vm.addr(deployerPrivateKey));
        console2.log("Initial token supply:", INITIAL_SUPPLY);
    }
}
