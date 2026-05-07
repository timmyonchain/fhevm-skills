// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title ConfidentialCounter
 * @notice The simplest possible FHEVM contract — an encrypted counter.
 *         The count value is never visible on-chain.
 *         Demonstrates the minimal correct FHEVM pattern.
 *
 * @dev Ideal starting point for understanding:
 *   - Minimum boilerplate (ZamaEthereumConfig, FHE import)
 *   - externalEuint32 + inputProof pattern
 *   - FHE.fromExternal for input validation
 *   - FHE.allowThis + FHE.allow after every write
 *   - FHE.isInitialized before first use
 */
contract ConfidentialCounter is ZamaEthereumConfig {

    euint32 private _count;

    event Incremented(address indexed by);
    event Decremented(address indexed by);

    // ── Read ──────────────────────────────────────────────────────────────

    /**
     * @notice Returns the encrypted count handle.
     *         Caller decrypts client-side — only ACL-permitted addresses succeed.
     */
    function getCount() external view returns (euint32) {
        return _count;
    }

    // ── Write ─────────────────────────────────────────────────────────────

    /**
     * @notice Increment the counter by an encrypted value.
     * @dev    Handles uninitialised state (first increment) correctly.
     */
    function increment(
        externalEuint32 inputValue,
        bytes calldata  inputProof
    ) external {
        euint32 value = FHE.fromExternal(inputValue, inputProof);

        _count = FHE.isInitialized(_count)
            ? FHE.add(_count, value)
            : value;

        // Contract must retain access across transactions
        FHE.allowThis(_count);
        // Caller can decrypt the current count
        FHE.allow(_count, msg.sender);

        emit Incremented(msg.sender);
    }

    /**
     * @notice Decrement the counter by an encrypted value.
     * @dev    Silent underflow: if value > count, result wraps.
     *         Use FHE.select guard if underflow protection is needed.
     */
    function decrement(
        externalEuint32 inputValue,
        bytes calldata  inputProof
    ) external {
        require(FHE.isInitialized(_count), "Counter: not yet initialised");

        euint32 value = FHE.fromExternal(inputValue, inputProof);

        _count = FHE.sub(_count, value);

        FHE.allowThis(_count);
        FHE.allow(_count, msg.sender);

        emit Decremented(msg.sender);
    }
}
