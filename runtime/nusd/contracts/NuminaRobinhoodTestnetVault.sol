// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.37;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// TESTNET ONLY. Releases pre-funded test tokens on Robinhood Chain
/// testnet (chain 46630) after an authorized Numina lock attestation.
/// Test assets have no value; this contract must never hold real funds
/// and is not a reserve, redemption, or mainnet deployment. The
/// production profile stays the separate NuminaBaseUSDCVault pinned to
/// Base mainnet chain 8453; testnet rehearsal here, Base for mainnet.
/// There is no Circle-issued USDC on Robinhood Chain, so no test
/// token is hardcoded as canonical: the token is an immutable
/// constructor parameter chosen by Samuel at deployment, required to
/// have code and exactly 6 decimals. The recipient is likewise an
/// immutable constructor parameter; no payment provider is hardcoded.
/// This vault never mints tokens.
contract NuminaRobinhoodTestnetVault is AccessControlDefaultAdminRules, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant RELEASER_ROLE = keccak256("RELEASER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bool public constant IS_TESTNET = true;
    string public constant PROFILE = "robinhood-chain-testnet";
    uint256 public constant REQUIRED_CHAIN_ID = 46630;
    IERC20 public immutable token;
    address public immutable recipient;

    struct Release {
        bytes32 sourceTxHash;
        uint256 tokenAmount;
        bool completed;
    }
    mapping(bytes32 operationId => Release) public releases;

    error InvalidConfiguration();
    error InvalidOperation();
    error OperationMutation();
    error InsufficientLiquidity();
    error InexactTransfer();

    event Released(bytes32 indexed operationId, bytes32 indexed sourceTxHash,
        address indexed recipient, uint256 tokenAmount);
    constructor(address admin, address releaser, address pauser, address recipient_,
        address token_, uint48 adminDelaySeconds)
        AccessControlDefaultAdminRules(adminDelaySeconds, admin) {
        if (block.chainid != REQUIRED_CHAIN_ID || token_ == address(0) ||
            token_.code.length == 0 || IERC20Metadata(token_).decimals() != 6 ||
            admin == address(0) || releaser == address(0) || pauser == address(0) ||
            recipient_ == address(0)) {
            revert InvalidConfiguration();
        }
        token = IERC20(token_);
        recipient = recipient_;
        _grantRole(RELEASER_ROLE, releaser);
        _grantRole(PAUSER_ROLE, pauser);
        _pause();
    }

    function release(bytes32 operationId, bytes32 sourceTxHash, uint256 tokenAmount)
        external onlyRole(RELEASER_ROLE) whenNotPaused nonReentrant returns (Release memory) {
        if (operationId == bytes32(0) || sourceTxHash == bytes32(0) || tokenAmount == 0) {
            revert InvalidOperation();
        }
        Release storage previous = releases[operationId];
        if (previous.completed) {
            if (previous.sourceTxHash != sourceTxHash || previous.tokenAmount != tokenAmount) {
                revert OperationMutation();
            }
            return previous;
        }
        if (token.balanceOf(address(this)) < tokenAmount) revert InsufficientLiquidity();

        uint256 beforeBalance = token.balanceOf(recipient);
        previous.sourceTxHash = sourceTxHash;
        previous.tokenAmount = tokenAmount;
        previous.completed = true;
        token.safeTransfer(recipient, tokenAmount);
        uint256 afterBalance = token.balanceOf(recipient);
        if (afterBalance < beforeBalance || afterBalance - beforeBalance != tokenAmount) {
            revert InexactTransfer();
        }
        emit Released(operationId, sourceTxHash, recipient, tokenAmount);
        return previous;
    }

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }
}
