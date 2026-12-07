// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";

import {PayLink} from "../src/PayLink.sol";

contract DeployPayLink is Script {
    function run() external returns (PayLink payLink) {
        uint256 deployerPrivateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address tokenAddress = vm.envAddress("TOKEN_ADDRESS");

        require(tokenAddress != address(0), "Invalid token address");

        vm.startBroadcast(deployerPrivateKey);

        payLink = new PayLink(tokenAddress);

        vm.stopBroadcast();

        console2.log("Payment token:", tokenAddress);
        console2.log("PayLink deployed at:", address(payLink));
        console2.log("Deployer:", vm.addr(deployerPrivateKey));
    }
}
