// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";

import {MockUSD} from "../src/MockUSD.sol";

contract DeployMockUSD is Script {
    uint256 public constant INITIAL_SUPPLY = 1_000_000 * 10 ** 6;

    function run() external returns (MockUSD token) {
        uint256 deployerPrivateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");

        vm.startBroadcast(deployerPrivateKey);

        token = new MockUSD(INITIAL_SUPPLY);

        vm.stopBroadcast();

        console2.log("MockUSD deployed at:", address(token));
        console2.log("Initial supply:", INITIAL_SUPPLY);
        console2.log("Deployer:", vm.addr(deployerPrivateKey));
    }
}
