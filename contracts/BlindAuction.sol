// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, euint64, eaddress, ebool, externalEuint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title BlindAuction
 * @notice A sealed-bid auction where all bids are encrypted. No bidder
 *         can see anyone else's bid — not even validators can read them.
 *         The winner is revealed only after the auction ends via the
 *         3-step async public decryption flow.
 *
 * @dev Key patterns demonstrated:
 *   - Rolling max pattern with FHE.select (no loops over encrypted values)
 *   - eaddress type for encrypted winner tracking
 *   - Async 3-step decryption: makePubliclyDecryptable → publicDecrypt → checkSignatures
 *   - Replay protection in the finalize function
 *   - Time-gated modifiers for auction phases
 */
contract BlindAuction is ZamaEthereumConfig {

    // ── State ─────────────────────────────────────────────────────────────
    address public  owner;
    uint256 public  endTime;
    bool    public  ended;
    bool    public  winnerRevealed;
    address public  winner;          // set after async decryption confirms winner

    // Encrypted rolling maximum — updated on every bid
    euint64  internal _highestBid;
    eaddress internal _highestBidder;

    // ── Events ────────────────────────────────────────────────────────────
    event BidPlaced(address indexed bidder);
    event AuctionEnded();
    event WinnerRevealRequested(eaddress encryptedWinner);
    event WinnerConfirmed(address indexed winner);

    // ── Modifiers ─────────────────────────────────────────────────────────
    modifier onlyOwner()  { require(msg.sender == owner, "Not owner"); _; }
    modifier beforeEnd()  { require(block.timestamp < endTime, "Auction has ended"); _; }
    modifier afterEnd()   { require(block.timestamp >= endTime, "Auction still running"); _; }
    modifier notRevealed(){ require(!winnerRevealed, "Winner already revealed"); _; }

    // ── Constructor ───────────────────────────────────────────────────────
    constructor(uint256 durationSeconds) {
        owner   = msg.sender;
        endTime = block.timestamp + durationSeconds;
    }

    // ── Phase 1: Bidding ──────────────────────────────────────────────────

    /**
     * @notice Place an encrypted bid.
     * @param encryptedBid  Handle referencing the encrypted bid amount
     * @param inputProof    ZK proof validating the encrypted input
     *
     * @dev Uses the rolling max pattern:
     *      - FHE.lt compares new bid to current highest
     *      - FHE.select updates both highest bid AND bidder conditionally
     *      - No loops, no plaintext comparisons — all stays encrypted
     */
    function bid(
        externalEuint64 encryptedBid,
        bytes calldata  inputProof
    ) external beforeEnd {
        euint64 newBid = FHE.fromExternal(encryptedBid, inputProof);

        if (!FHE.isInitialized(_highestBid)) {
            // First bid — set unconditionally
            _highestBid    = newBid;
            _highestBidder = FHE.asEaddress(msg.sender);
        } else {
            // Rolling max: is new bid strictly higher than current highest?
            ebool isHigher = FHE.lt(_highestBid, newBid);

            // Update highest bid (select keeps current if not higher)
            _highestBid = FHE.select(isHigher, newBid, _highestBid);

            // Update highest bidder using eaddress select
            _highestBidder = FHE.select(
                isHigher,
                FHE.asEaddress(msg.sender),
                _highestBidder
            );
        }

        // ACL: contract must retain access to both handles after mutation
        FHE.allowThis(_highestBid);
        FHE.allowThis(_highestBidder);

        emit BidPlaced(msg.sender);
    }

    // ── Phase 2: End Auction ──────────────────────────────────────────────

    /**
     * @notice End the auction. Owner only, callable after endTime.
     */
    function endAuction() external onlyOwner afterEnd {
        require(!ended, "Auction already ended");
        ended = true;
        emit AuctionEnded();
    }

    // ── Phase 3a: Request Winner Reveal (on-chain) ────────────────────────

    /**
     * @notice Step 1 of 3 in the async decryption flow.
     *         Marks the highest bidder's address as publicly decryptable.
     *         After this call, any off-chain client can call
     *         relayer-sdk's publicDecrypt([handle]) to get the cleartext
     *         address and a KMS proof.
     */
    function requestWinnerReveal() external onlyOwner afterEnd notRevealed {
        require(ended, "End auction first");
        require(FHE.isInitialized(_highestBidder), "No bids placed");

        // Permanently mark the winner's address as publicly decryptable
        FHE.makePubliclyDecryptable(_highestBidder);

        emit WinnerRevealRequested(_highestBidder);
    }

    // ── Phase 3b: Confirm Winner (on-chain, after off-chain decryption) ───

    /**
     * @notice Step 3 of 3 in the async decryption flow.
     *         After off-chain publicDecrypt returns a cleartext + proof,
     *         submit both here to verify and record the winner.
     *
     * @param claimedWinner   The plaintext address returned by publicDecrypt
     * @param decryptionProof KMS signatures proving the decryption is authentic
     *
     * @dev ORDERING CONSTRAINT: The handle order in checkSignatures MUST
     *      match the order passed to publicDecrypt off-chain.
     *      REPLAY PROTECTION: _winnerRevealed is set BEFORE any external
     *      interaction (checks-effects-interactions pattern).
     */
    function confirmWinner(
        address      claimedWinner,
        bytes memory decryptionProof
    ) external afterEnd notRevealed {
        require(ended, "Auction not ended");
        require(FHE.isInitialized(_highestBidder), "No bids placed");

        // Build handles array — order is cryptographically binding
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_highestBidder);

        // ABI-encode the cleartext in the same order as handles
        bytes memory abiCleartexts = abi.encode(claimedWinner);

        // Verify KMS proof — reverts if invalid or order mismatch
        FHE.checkSignatures(handles, abiCleartexts, decryptionProof);

        // Replay protection: mark as finalised BEFORE any external call
        winnerRevealed = true;
        winner         = claimedWinner;

        emit WinnerConfirmed(claimedWinner);
    }

    // ── Views ─────────────────────────────────────────────────────────────

    /**
     * @notice Returns the encrypted highest bidder handle.
     *         Only the contract and ACL-permitted addresses can decrypt.
     */
    function getEncryptedWinner() external view returns (eaddress) {
        return _highestBidder;
    }

    /**
     * @notice Returns the encrypted highest bid handle.
     */
    function getEncryptedHighestBid() external view returns (euint64) {
        return _highestBid;
    }

    /**
     * @notice How much time remains in the auction (0 if ended).
     */
    function timeRemaining() external view returns (uint256) {
        if (block.timestamp >= endTime) return 0;
        return endTime - block.timestamp;
    }
}
