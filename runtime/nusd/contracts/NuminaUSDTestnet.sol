// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.37;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Pausable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface INuminaRobinhoodTestnetVault {
    function IS_TESTNET() external view returns (bool);
    function REQUIRED_CHAIN_ID() external view returns (uint256);
    function token() external view returns (IERC20);
    function recipient() external view returns (address);
    function releases(bytes32 operationId) external view
        returns (bytes32 sourceTxHash, uint256 tokenAmount, bool completed);
}

/// TESTNET ONLY. tNUSD rehearsal token on Robinhood Chain testnet
/// (chain 46630), reserve-capped against the Mock USDC balance held
/// by the deployed NuminaRobinhoodTestnetVault. Mock USDC has no
/// value and is not Circle USDC; this token is not NUSD, carries no
/// reserve or redemption claim, and must never be sold or promoted.
/// Production NUSD remains a separate Base mainnet decision after
/// audit, reserve evidence, counsel, and Samuel signed approval.
///
/// Mint invariant, checked on-chain at every mint:
///   totalSupply + outstandingRedemptions + amount
///     <= reserveToken.balanceOf(vault)
/// Outstanding redemption claims count against the cap, so reserves
/// owed to a redeemer can never be re-minted against. If the vault
/// balance falls, minting stops until supply plus outstanding claims
/// is below reserves again.
///
/// Redemption: the holder burns tNUSD, recording a 1:1 claim. This
/// contract never holds or moves reserves. Payout goes through the
/// vault's existing idempotent release path, which pays the vault's
/// immutable recipient, so burn is refused unless the holder is that
/// recipient; no one can burn expecting a payout to someone else.
/// A redemption is marked paid only against a completed vault
/// release record of exactly the burned amount, verified on-chain,
/// and one vault release can settle only one redemption.
contract NuminaUSDTestnet is ERC20, ERC20Pausable, AccessControlDefaultAdminRules, ReentrancyGuard {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant REDEEMER_ROLE = keccak256("REDEEMER_ROLE");
    bool public constant IS_TESTNET = true;
    string public constant PROFILE = "robinhood-chain-testnet";
    uint256 public constant REQUIRED_CHAIN_ID = 46630;

    INuminaRobinhoodTestnetVault public immutable vault;
    IERC20 public immutable reserveToken;

    /// @notice Burned tNUSD whose Mock USDC payout is not yet verified.
    uint256 public outstandingRedemptions;

    struct Mint {
        address recipient;
        uint256 amount;
        bool completed;
    }
    mapping(bytes32 operationId => Mint) public mints;

    struct Redemption {
        address holder;
        uint256 amount;
        bytes32 vaultOperationId;
        bool burned;
        bool paid;
    }
    mapping(bytes32 redemptionId => Redemption) public redemptions;
    mapping(bytes32 vaultOperationId => bool) public vaultOperationSettled;

    error InvalidConfiguration();
    error InvalidOperation();
    error OperationMutation();
    error ReserveCapExceeded(uint256 requested, uint256 mintable);
    error RedemptionRecipientMismatch(address holder, address vaultRecipient);
    error RedemptionNotBurned(bytes32 redemptionId);
    error VaultReleaseNotCompleted(bytes32 vaultOperationId);
    error VaultReleaseAmountMismatch(uint256 released, uint256 burned);
    error VaultOperationAlreadySettled(bytes32 vaultOperationId);

    event Minted(bytes32 indexed operationId, address indexed recipient, uint256 amount);
    event RedemptionBurned(bytes32 indexed redemptionId, address indexed holder, uint256 amount);
    event RedemptionPaid(bytes32 indexed redemptionId, bytes32 indexed vaultOperationId, uint256 amount);

    constructor(address admin, address minter, address pauser, address redeemer,
        address vault_, address reserveToken_, uint48 adminDelaySeconds)
        ERC20("Numina USD Testnet", "tNUSD")
        AccessControlDefaultAdminRules(adminDelaySeconds, admin) {
        if (block.chainid != REQUIRED_CHAIN_ID ||
            admin == address(0) || minter == address(0) || pauser == address(0) ||
            redeemer == address(0) || vault_ == address(0) || reserveToken_ == address(0) ||
            vault_.code.length == 0 || reserveToken_.code.length == 0 ||
            IERC20Metadata(reserveToken_).decimals() != 6) {
            revert InvalidConfiguration();
        }
        INuminaRobinhoodTestnetVault candidate = INuminaRobinhoodTestnetVault(vault_);
        if (!candidate.IS_TESTNET() || candidate.REQUIRED_CHAIN_ID() != REQUIRED_CHAIN_ID ||
            address(candidate.token()) != reserveToken_ || candidate.recipient() == address(0)) {
            revert InvalidConfiguration();
        }
        vault = candidate;
        reserveToken = IERC20(reserveToken_);
        _grantRole(MINTER_ROLE, minter);
        _grantRole(PAUSER_ROLE, pauser);
        _grantRole(REDEEMER_ROLE, redeemer);
        _pause();
    }

    /// @notice 6 decimals, matching Mock USDC 1:1 in base units.
    function decimals() public pure override returns (uint8) { return 6; }

    /// @notice Mock USDC currently held by the vault, read on-chain.
    function reserveBalance() public view returns (uint256) {
        return reserveToken.balanceOf(address(vault));
    }

    /// @notice Additional tNUSD that could be minted right now.
    function mintable() public view returns (uint256) {
        uint256 reserve = reserveBalance();
        uint256 committed = totalSupply() + outstandingRedemptions;
        return reserve > committed ? reserve - committed : 0;
    }

    /// @notice Idempotent reserve-capped mint. Repeating a completed
    /// operation with identical terms moves nothing; changing the
    /// recipient or amount under the same operation id reverts.
    function mint(bytes32 operationId, address recipient, uint256 amount)
        external onlyRole(MINTER_ROLE) whenNotPaused nonReentrant returns (Mint memory) {
        if (operationId == bytes32(0) || recipient == address(0) || amount == 0) {
            revert InvalidOperation();
        }
        Mint storage previous = mints[operationId];
        if (previous.completed) {
            if (previous.recipient != recipient || previous.amount != amount) {
                revert OperationMutation();
            }
            return previous;
        }
        uint256 available = mintable();
        if (amount > available) revert ReserveCapExceeded(amount, available);
        previous.recipient = recipient;
        previous.amount = amount;
        previous.completed = true;
        _mint(recipient, amount);
        emit Minted(operationId, recipient, amount);
        return previous;
    }

    /// @notice Burn tNUSD 1:1 into a recorded redemption claim.
    /// Idempotent per redemption id; the payout itself is the vault
    /// release to the vault recipient, so only that recipient may
    /// burn for redemption. Refused while paused.
    function burnForRedemption(bytes32 redemptionId, uint256 amount)
        external whenNotPaused nonReentrant returns (Redemption memory) {
        if (redemptionId == bytes32(0) || amount == 0) revert InvalidOperation();
        Redemption storage redemption = redemptions[redemptionId];
        if (redemption.burned) {
            if (redemption.holder != msg.sender || redemption.amount != amount) {
                revert OperationMutation();
            }
            return redemption;
        }
        address vaultRecipient = vault.recipient();
        if (msg.sender != vaultRecipient) {
            revert RedemptionRecipientMismatch(msg.sender, vaultRecipient);
        }
        redemption.holder = msg.sender;
        redemption.amount = amount;
        redemption.burned = true;
        outstandingRedemptions += amount;
        _burn(msg.sender, amount);
        emit RedemptionBurned(redemptionId, msg.sender, amount);
        return redemption;
    }

    /// @notice Mark a redemption paid only against a completed vault
    /// release of exactly the burned amount, verified on-chain.
    /// Allowed while paused: recording a settled payout is accounting
    /// truth, not token movement. Idempotent per redemption id.
    function markRedemptionPaid(bytes32 redemptionId, bytes32 vaultOperationId)
        external onlyRole(REDEEMER_ROLE) nonReentrant returns (Redemption memory) {
        if (redemptionId == bytes32(0) || vaultOperationId == bytes32(0)) {
            revert InvalidOperation();
        }
        Redemption storage redemption = redemptions[redemptionId];
        if (!redemption.burned) revert RedemptionNotBurned(redemptionId);
        if (redemption.paid) {
            if (redemption.vaultOperationId != vaultOperationId) revert OperationMutation();
            return redemption;
        }
        if (vaultOperationSettled[vaultOperationId]) {
            revert VaultOperationAlreadySettled(vaultOperationId);
        }
        (, uint256 released, bool completed) = vault.releases(vaultOperationId);
        if (!completed) revert VaultReleaseNotCompleted(vaultOperationId);
        if (released != redemption.amount) {
            revert VaultReleaseAmountMismatch(released, redemption.amount);
        }
        redemption.vaultOperationId = vaultOperationId;
        redemption.paid = true;
        vaultOperationSettled[vaultOperationId] = true;
        outstandingRedemptions -= redemption.amount;
        emit RedemptionPaid(redemptionId, vaultOperationId, redemption.amount);
        return redemption;
    }

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }

    function _update(address from, address to, uint256 value)
        internal override(ERC20, ERC20Pausable) {
        super._update(from, to, value);
    }
}
