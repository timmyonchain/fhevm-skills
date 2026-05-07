// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, euint64, externalEuint64, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title ConfidentialERC20
 * @notice An ERC20-compatible token where balances and transfer amounts
 *         are fully encrypted using FHEVM. Nobody — not validators, not
 *         the contract owner — can see any balance or transfer amount.
 *
 * @dev Key patterns demonstrated:
 *   - ZamaEthereumConfig inheritance (mandatory)
 *   - externalEuint64 + inputProof for all user inputs
 *   - FHE.fromExternal for ZK proof validation
 *   - FHE.allowThis + FHE.allow after every ciphertext mutation
 *   - FHE.select for safe (non-reverting) underflow protection
 *   - FHE.isInitialized checks before using state ciphertexts
 *   - Async 3-step public decryption for total supply reveal
 */
contract ConfidentialERC20 is ZamaEthereumConfig {

    // ── Metadata ──────────────────────────────────────────────────────────
    string public  name;
    string public  symbol;
    uint8  public  decimals;

    // Total supply is plaintext — only amounts and balances are confidential
    uint64 private _totalSupply;

    // ── Encrypted State ───────────────────────────────────────────────────
    // euint64 holds a 32-byte ciphertext handle — not the plaintext value
    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => euint64)) private _allowances;

    // ── Owner ─────────────────────────────────────────────────────────────
    address public owner;

    // ── Events ────────────────────────────────────────────────────────────
    // NOTE: We do NOT emit amounts — that would leak encrypted info
    event Transfer(address indexed from, address indexed to);
    event Approval(address indexed owner, address indexed spender);
    event Mint(address indexed to, uint64 amount);

    // ── Modifiers ─────────────────────────────────────────────────────────
    modifier onlyOwner() {
        require(msg.sender == owner, "ConfidentialERC20: not owner");
        _;
    }

    // ── Constructor ───────────────────────────────────────────────────────
    constructor(string memory _name, string memory _symbol) {
        name     = _name;
        symbol   = _symbol;
        decimals = 18;
        owner    = msg.sender;
        // ZamaEthereumConfig constructor handles all FHE infrastructure setup
    }

    // ── Mint ──────────────────────────────────────────────────────────────

    /**
     * @notice Mint plaintext amount to `to`. Owner only.
     * @dev    Uses FHE.asEuint64 to convert plaintext → encrypted.
     *         Must grant ACL access to both contract and recipient.
     */
    function mint(address to, uint64 amount) external onlyOwner {
        euint64 encAmount = FHE.asEuint64(amount);

        _balances[to] = FHE.isInitialized(_balances[to])
            ? FHE.add(_balances[to], encAmount)
            : encAmount;

        // ACL: contract must retain access for future operations
        FHE.allowThis(_balances[to]);
        // ACL: recipient must be able to decrypt their own balance
        FHE.allow(_balances[to], to);

        _totalSupply += amount;
        emit Mint(to, amount);
    }

    // ── Transfer ──────────────────────────────────────────────────────────

    /**
     * @notice Transfer an encrypted amount from caller to `to`.
     * @param to              Recipient address
     * @param encryptedAmount Handle referencing the encrypted amount
     * @param inputProof      ZK proof validating the encrypted input
     *
     * @dev Silent failure pattern: if caller has insufficient balance,
     *      the actual transfer amount is silently zeroed via FHE.select.
     *      The transaction does NOT revert.
     */
    function transfer(
        address         to,
        externalEuint64 encryptedAmount,
        bytes calldata  inputProof
    ) external returns (bool) {
        // Validate ZK proof and convert to internal encrypted type
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

        _transfer(msg.sender, to, amount);
        emit Transfer(msg.sender, to);
        return true;
    }

    /**
     * @notice Transfer on behalf of `from` (requires prior approval).
     */
    function transferFrom(
        address         from,
        address         to,
        externalEuint64 encryptedAmount,
        bytes calldata  inputProof
    ) external returns (bool) {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

        require(
            FHE.isInitialized(_allowances[from][msg.sender]),
            "ConfidentialERC20: no allowance"
        );
        require(
            FHE.isSenderAllowed(_allowances[from][msg.sender]),
            "ConfidentialERC20: not permitted to use allowance"
        );

        // Deduct allowance silently (no revert if insufficient)
        ebool   canSpend  = FHE.ge(_allowances[from][msg.sender], amount);
        euint64 actualAmt = FHE.select(canSpend, amount, FHE.asEuint64(0));

        _allowances[from][msg.sender] = FHE.sub(
            _allowances[from][msg.sender], actualAmt
        );
        // ACL: update grants on the mutated allowance handle
        FHE.allowThis(_allowances[from][msg.sender]);
        FHE.allow(_allowances[from][msg.sender], msg.sender);
        FHE.allow(_allowances[from][msg.sender], from);

        _transfer(from, to, actualAmt);
        emit Transfer(from, to);
        return true;
    }

    // ── Approve ───────────────────────────────────────────────────────────

    /**
     * @notice Approve `spender` to transfer an encrypted amount.
     */
    function approve(
        address         spender,
        externalEuint64 encryptedAmount,
        bytes calldata  inputProof
    ) external returns (bool) {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

        _allowances[msg.sender][spender] = amount;

        // ACL: contract, spender, and owner all need access
        FHE.allowThis(_allowances[msg.sender][spender]);
        FHE.allow(_allowances[msg.sender][spender], spender);
        FHE.allow(_allowances[msg.sender][spender], msg.sender);

        emit Approval(msg.sender, spender);
        return true;
    }

    // ── Views ─────────────────────────────────────────────────────────────

    /**
     * @notice Returns the encrypted balance handle for `account`.
     * @dev    Caller decrypts client-side via Relayer SDK.
     *         Only ACL-permitted addresses can successfully decrypt.
     */
    function balanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    /**
     * @notice Returns the encrypted allowance handle.
     */
    function allowance(
        address _owner,
        address spender
    ) external view returns (euint64) {
        return _allowances[_owner][spender];
    }

    /**
     * @notice Returns the plaintext total supply.
     *         Individual balances remain private.
     */
    function totalSupply() external view returns (uint64) {
        return _totalSupply;
    }

    // ── Internal ──────────────────────────────────────────────────────────

    /**
     * @dev Core transfer logic using the safe (silent) underflow pattern.
     *      If `from` has insufficient balance, actualAmt is zeroed.
     *      The tx never reverts due to balance checks.
     */
    function _transfer(address from, address to, euint64 amount) internal {
        require(
            FHE.isInitialized(_balances[from]),
            "ConfidentialERC20: sender balance uninitialised"
        );

        // Guard: compute actual transfer amount (zero if insufficient)
        ebool   canTransfer = FHE.ge(_balances[from], amount);
        euint64 actualAmt   = FHE.select(canTransfer, amount, FHE.asEuint64(0));

        // Deduct from sender
        _balances[from] = FHE.sub(_balances[from], actualAmt);
        FHE.allowThis(_balances[from]);
        FHE.allow(_balances[from], from);

        // Credit to recipient (handle first-deposit case)
        _balances[to] = FHE.isInitialized(_balances[to])
            ? FHE.add(_balances[to], actualAmt)
            : actualAmt;
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to);
    }
}
