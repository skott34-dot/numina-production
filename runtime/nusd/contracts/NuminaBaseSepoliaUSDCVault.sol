// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.37;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// TESTNET ONLY. Releases pre-funded Circle test USDC on Base Sepolia
/// (chain 84532) after an authorized Numina lock attestation. Test
/// assets have no value; this contract must never hold real funds and
/// is not a reserve, redemption, or mainnet deployment. The mainnet
/// profile is the separate NuminaBaseUSDCVault pinned to chain 8453.
/// This vault never mints USDC. The recipient is an immutable
/// constructor parameter chosen by the owner at deployment; no
/// payment provider is hardcoded (Stripe removed Dec 24, 2026).
contract NuminaBaseSepoliaUSDCVault is AccessControlDefaultAdminRules, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant RELEASER_ROLE = keccak256("RELEASER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bool public constant IS_TESTNET = true;
    string public constant PROFILE = "base-sepolia-testnet";
    uint256 public constant REQUIRED_CHAIN_ID = 84532;
    address public constant TEST_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    IERC20 public immutable usdc;
    address public immutable recipient;

    struct Release {
        bytes32 sourceTxHash;
        uint256 usdcAmount;
        bool completed;
    }
    mapping(bytes32 operationId => Release) public releases;

    error InvalidConfiguration();
    error InvalidOperation();
    error OperationMutation();
    error InsufficientLiquidity();
    error InexactTransfer();

    event Released(bytes32 indexed operationId, bytes32 indexed sourceTxHash,
        address indexed recipient, uint256 usdcAmount);
    constructor(address admin, address releaser, address pauser, address recipient_, uint48 adminDelaySeconds)
        AccessControlDefaultAdminRules(adminDelaySeconds, admin) {
        if (block.chainid != REQUIRED_CHAIN_ID || TEST_USDC.code.length == 0 ||
            IERC20Metadata(TEST_USDC).decimals() != 6 ||
            admin == address(0) || releaser == address(0) || pauser == address(0) ||
            recipient_ == address(0)) {
            revert InvalidConfiguration();
        }
        usdc = IERC20(TEST_USDC);
        recipient = recipient_;
        _grantRole(RELEASER_ROLE, releaser);
        _grantRole(PAUSER_ROLE, pauser);
        _pause();
    }

    function release(bytes32 operationId, bytes32 sourceTxHash, uint256 usdcAmount)
        external onlyRole(RELEASER_ROLE) whenNotPaused nonReentrant returns (Release memory) {
        if (operationId == bytes32(0) || sourceTxHash == bytes32(0) || usdcAmount == 0) {
            revert InvalidOperation();
        }
        Release storage previous = releases[operationId];
        if (previous.completed) {
            if (previous.sourceTxHash != sourceTxHash || previous.usdcAmount != usdcAmount) {
                revert OperationMutation();
            }
            return previous;
        }
        if (usdc.balanceOf(address(this)) < usdcAmount) revert InsufficientLiquidity();

        uint256 beforeBalance = usdc.balanceOf(recipient);
        previous.sourceTxHash = sourceTxHash;
        previous.usdcAmount = usdcAmount;
        previous.completed = true;
        usdc.safeTransfer(recipient, usdcAmount);
        uint256 afterBalance = usdc.balanceOf(recipient);
        if (afterBalance < beforeBalance || afterBalance - beforeBalance != usdcAmount) {
            revert InexactTransfer();
        }
        emit Released(operationId, sourceTxHash, recipient, usdcAmount);
        return previous;
    }

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }
}
