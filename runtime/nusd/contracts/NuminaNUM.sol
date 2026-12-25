// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.37;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {ERC20Pausable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";
import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";

/// @title Numina Token (NUM) — utility + honesty-stake contract candidate.
/// @notice NUM pays for Numina verified services (utility) and is bonded by
/// resolvers/issuers/market-creators, slashable on a recorded misbehavior
/// proof hash (honesty-stake). Governance, fee-share, and backing/seigniorage
/// are deliberately NOT in this contract (owner decision, Dec 12, 2026).
/// @dev Build-and-test candidate only: NOT deployed, no chain interaction has
/// occurred, no reserves/redemption/backing/value is claimed or implied.
/// Custom code has not received an independent security audit. A proof hash
/// binds a recorded proof; this contract cannot verify the proof is true.
contract NuminaNUM is ERC20, ERC20Burnable, ERC20Capped, ERC20Pausable, AccessControlDefaultAdminRules {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant SLASHER_ROLE = keccak256("SLASHER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    /// @notice Burned share of every utility fee, in basis points.
    uint256 public immutable feeBurnBps;
    /// @notice Minimum honesty bond, in base units.
    uint256 public immutable minBondUnits;
    /// @notice Seconds a bond stays locked after posting.
    uint256 public immutable unbondingSeconds;

    /// @notice Cumulative units ever issued (minted), cap-bounded.
    uint256 public totalIssued;
    /// @notice Cumulative units burned through utility fees.
    uint256 public totalFeeBurned;
    /// @notice Cumulative units slashed into the slash pool (held by this
    /// contract, not spendable by anyone in v1).
    uint256 public totalSlashed;
    /// @notice Cumulative units currently bonded (remaining across bonds).
    uint256 public totalBonded;

    enum BondRole { Resolver, Issuer, MarketCreator }

    struct Bond {
        address bonder;
        BondRole role;
        uint256 remaining;
        uint256 unlockAt;
    }

    mapping(bytes32 bondId => Bond) public bonds;
    mapping(bytes32 proofHash => bool) public proofUsed;

    error InvalidConfiguration();
    error InvalidAmount();
    error BondTooSmall(uint256 amount, uint256 minimum);
    error BondAlreadyExists(bytes32 bondId);
    error BondNotFound(bytes32 bondId);
    error BondLocked(bytes32 bondId, uint256 unlockAt);
    error BondExhausted(bytes32 bondId, uint256 requested, uint256 remaining);
    error NotBonder(bytes32 bondId);
    error ProofAlreadyUsed(bytes32 proofHash);
    error UnsupportedRole(bytes32 role);
    error PrivilegedRoleConflict(address account);

    event Issued(address indexed recipient, uint256 amount);
    event UtilityPaid(
        address indexed payer,
        address indexed provider,
        bytes32 indexed serviceRef,
        uint256 amount,
        uint256 burned,
        uint256 providerAmount
    );
    event BondPosted(bytes32 indexed bondId, address indexed bonder, BondRole role, uint256 amount, uint256 unlockAt);
    event BondReleased(bytes32 indexed bondId, address indexed bonder, uint256 amount, uint256 remaining);
    event BondSlashed(bytes32 indexed bondId, address indexed bonder, uint256 amount, bytes32 proofHash, uint256 remaining);

    constructor(
        uint256 supplyCapBaseUnits,
        uint256 feeBurnBps_,
        uint256 minBondUnits_,
        uint256 unbondingSeconds_,
        address admin,
        address issuer,
        address slasher,
        address pauser,
        uint48 adminDelaySeconds
    ) ERC20("Numina", "NUM") ERC20Capped(supplyCapBaseUnits)
      AccessControlDefaultAdminRules(adminDelaySeconds, admin) {
        if (feeBurnBps_ > 10_000 || minBondUnits_ == 0 ||
            admin == address(0) || issuer == address(0) ||
            slasher == address(0) || pauser == address(0)) {
            revert InvalidConfiguration();
        }
        // Privileged roles must be distinct accounts (mirrors NuminaUSD).
        if (issuer == slasher || issuer == pauser || slasher == pauser ||
            admin == issuer || admin == slasher || admin == pauser) {
            revert PrivilegedRoleConflict(admin);
        }
        feeBurnBps = feeBurnBps_;
        minBondUnits = minBondUnits_;
        unbondingSeconds = unbondingSeconds_;
        _grantRole(ISSUER_ROLE, issuer);
        _grantRole(SLASHER_ROLE, slasher);
        _grantRole(PAUSER_ROLE, pauser);
        // Starts paused: no movement until explicitly unpaused.
        _pause();
    }

    /// @notice Amounts use 18 decimal places, matching NUSD.
    /// @dev This denomination does not establish any price or value.
    function decimals() public pure override returns (uint8) { return 18; }

    /// @notice Issue new NUM up to the fixed supply cap. Issuer only.
    function issue(address recipient, uint256 amount) external onlyRole(ISSUER_ROLE) whenNotPaused {
        if (recipient == address(0) || amount == 0) revert InvalidAmount();
        totalIssued += amount;
        _mint(recipient, amount); // ERC20Capped enforces the cap.
        emit Issued(recipient, amount);
    }

    /// @notice Pay for a verified service: feeBurnBps of `amount` is burned,
    /// the remainder goes to `provider`. `serviceRef` binds the payment to
    /// the signed service receipt it pays for (hash only; truth is off-chain).
    function payForService(address provider, bytes32 serviceRef, uint256 amount) external whenNotPaused {
        if (provider == address(0) || provider == msg.sender || amount == 0 || serviceRef == bytes32(0)) {
            revert InvalidAmount();
        }
        uint256 burned = (amount * feeBurnBps) / 10_000;
        uint256 providerAmount = amount - burned;
        if (burned != 0) {
            _burn(msg.sender, burned);
            totalFeeBurned += burned;
        }
        if (providerAmount != 0) _transfer(msg.sender, provider, providerAmount);
        emit UtilityPaid(msg.sender, provider, serviceRef, amount, burned, providerAmount);
    }

    /// @notice Post an honesty bond. Units move into this contract until
    /// released after unlock or slashed. bondId is caller-chosen and unique.
    function postBond(bytes32 bondId, BondRole role, uint256 amount) external whenNotPaused {
        if (bondId == bytes32(0) || amount == 0) revert InvalidAmount();
        if (amount < minBondUnits) revert BondTooSmall(amount, minBondUnits);
        if (bonds[bondId].bonder != address(0)) revert BondAlreadyExists(bondId);
        uint256 unlockAt = block.timestamp + unbondingSeconds;
        bonds[bondId] = Bond({bonder: msg.sender, role: role, remaining: amount, unlockAt: unlockAt});
        totalBonded += amount;
        _transfer(msg.sender, address(this), amount);
        emit BondPosted(bondId, msg.sender, role, amount, unlockAt);
    }

    /// @notice Release bonded units after unlock. Partial release allowed;
    /// releasing more than remains (including a second full release) reverts.
    function releaseBond(bytes32 bondId, uint256 amount) external whenNotPaused {
        Bond storage bond = bonds[bondId];
        if (bond.bonder == address(0)) revert BondNotFound(bondId);
        if (bond.bonder != msg.sender) revert NotBonder(bondId);
        if (amount == 0) revert InvalidAmount();
        if (block.timestamp < bond.unlockAt) revert BondLocked(bondId, bond.unlockAt);
        if (amount > bond.remaining) revert BondExhausted(bondId, amount, bond.remaining);
        bond.remaining -= amount;
        totalBonded -= amount;
        _transfer(address(this), msg.sender, amount);
        emit BondReleased(bondId, msg.sender, amount, bond.remaining);
    }

    /// @notice Slash a bond on a recorded misbehavior proof hash. Slasher
    /// only. One proof hash slashes at most once, ever; a bond can never be
    /// slashed past its remaining amount. Slashed units stay in this
    /// contract's slash pool, not spendable by anyone in v1.
    function slashBond(bytes32 bondId, uint256 amount, bytes32 proofHash)
        external onlyRole(SLASHER_ROLE) whenNotPaused {
        Bond storage bond = bonds[bondId];
        if (bond.bonder == address(0)) revert BondNotFound(bondId);
        if (amount == 0 || proofHash == bytes32(0)) revert InvalidAmount();
        if (proofUsed[proofHash]) revert ProofAlreadyUsed(proofHash);
        if (amount > bond.remaining) revert BondExhausted(bondId, amount, bond.remaining);
        proofUsed[proofHash] = true;
        bond.remaining -= amount;
        totalBonded -= amount;
        totalSlashed += amount;
        emit BondSlashed(bondId, bond.bonder, amount, proofHash, bond.remaining);
    }

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    function unpause() external onlyRole(PAUSER_ROLE) { _unpause(); }

    /// @dev Only the three defined roles may ever be granted.
    function grantRole(bytes32 role, address account) public override {
        if (role != ISSUER_ROLE && role != SLASHER_ROLE && role != PAUSER_ROLE &&
            role != DEFAULT_ADMIN_ROLE) {
            revert UnsupportedRole(role);
        }
        super.grantRole(role, account);
    }

    function _update(address from, address to, uint256 value)
        internal override(ERC20, ERC20Capped, ERC20Pausable) {
        super._update(from, to, value);
    }

    // Conservation invariant (checked in tests):
    //   totalIssued == totalSupply() + totalFeeBurned + (holder burns)
    // and contract balance == totalBonded + totalSlashed, always.
}
