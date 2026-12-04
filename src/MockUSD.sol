// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockUSD
/// @notice Test stablecoin for the PayLink payment protocol.
contract MockUSD is ERC20 {
    constructor(uint256 initialSupply) ERC20("Mock USD", "mUSD") {
        _mint(msg.sender, initialSupply);
    }

    /// @notice Stablecoin-style denomination.
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
