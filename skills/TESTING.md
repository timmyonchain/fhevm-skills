---
name: fhevm-testing
description: >
  Comprehensive testing guide for FHEVM confidential smart contracts.
  Covers all three runtime modes (Hardhat mock, Hardhat Node, Sepolia),
  the full Hardhat plugin API, advanced test patterns, HCU budgeting,
  Foundry limitations, CI setup, and test organisation. Read alongside
  SKILL.md and ANTI-PATTERNS.md.
version: "1.0.0"
fhevm-version: "v0.9–v0.11 (latest)"
---

# FHEVM Testing Guide

> Testing FHEVM contracts is fundamentally different from testing standard
> Solidity. The encrypted state means you cannot inspect values directly —
> every assertion requires decryption. Every input requires encryption.
> This file is the complete reference for doing both correctly.

---

## 0. The Three Runtime Modes — Choose the Right One

The FHEVM Hardhat Plugin provides three distinct execution environments.
Understanding when to use each is critical.

| Mode | Encryption | Speed | Persistent | Use When |
|---|---|---|---|---|
| **Hardhat (in-memory)** | 🧪 Mock (plaintext stub) | ⚡⚡ Very fast | ❌ No | Unit tests, CI, fast iteration |
| **Hardhat Node (local server)** | 🧪 Mock (plaintext stub) | ⚡ Fast | ✅ Yes | Frontend integration, user flow testing |
| **Sepolia Testnet** | 🔐 Real FHE encryption | 🐢 Slow | ✅ Yes | Final validation, production readiness |

> **Key insight:** Mock mode runs FHE operations as plaintext stubs —
> computations are correct but NOT actually encrypted. Use it for logic
> testing. Only Sepolia uses real cryptography. A test passing in mock mode
> does not guarantee it works on Sepolia — always do a final Sepolia run
> before production.

---

## 1. Project Setup

### 1.1 Installation

```bash
npm install --save-dev hardhat @fhevm/hardhat-plugin
npm install @fhevm/solidity
npm install --save-dev @nomicfoundation/hardhat-ethers ethers chai
npm install --save-dev typescript ts-node @types/node @types/chai @types/mocha
```

### 1.2 `hardhat.config.ts` — Full Configuration

```typescript
import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-ethers";
import { HardhatUserConfig } from "hardhat/config";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    hardhat: {
      // default — mock FHE, in-memory, fastest
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      // mock FHE, persistent local node
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
      // real FHE encryption — requires Sepolia ETH
    },
  },
};

export default config;
```

### 1.3 `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "esModuleInterop": true,
    "strict": true,
    "outDir": "dist"
  },
  "include": ["hardhat.config.ts", "test/**/*.ts", "scripts/**/*.ts"]
}
```

### 1.4 `.env` file (never commit this)

```bash
SEPOLIA_RPC_URL=https://sepolia.infura.io/v3/YOUR_KEY
PRIVATE_KEY=0xYOUR_PRIVATE_KEY
```

---

## 2. The Essential Imports — Every Test File

```typescript
// ✅ CORRECT — these imports are required in every FHEVM test file
import { ethers, fhevm }  from "hardhat";
import { FhevmType }      from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect }         from "chai";
```

```typescript
// ❌ WRONG — fhevm not imported, all encryption/decryption calls will throw
import { ethers } from "hardhat";
// fhevm.createEncryptedInput → ReferenceError
```

---

## 3. Encrypting Inputs — Full API Reference

### 3.1 `fhevm.createEncryptedInput(contractAddr, signerAddr)`

Creates a new input bundle bound to a specific contract and signer.
The ZK proof is tied to this exact `(contract, signer)` pair — you cannot
reuse a proof across different contracts or different signers.

```typescript
const input = fhevm.createEncryptedInput(
    contractAddress,       // address of the receiving contract
    signers.alice.address  // address of the signer submitting the tx
);
```

### 3.2 Adding values to an input bundle

Each `.addXX()` call adds a value at the next index in the bundle.
The handle at `handles[N]` corresponds to the Nth `.addXX()` call.

```typescript
input.addBool(true);       // handles[0] → externalEbool
input.add8(255);           // handles[1] → externalEuint8
input.add16(1000);         // handles[2] → externalEuint16
input.add32(100000);       // handles[3] → externalEuint32
input.add64(500000000n);   // handles[4] → externalEuint64    (bigint recommended)
input.add128(9999999n);    // handles[5] → externalEuint128
input.add256(12345678n);   // handles[6] → externalEuint256
input.addAddress("0x...");  // handles[7] → externalEaddress
```

> **Important:** Use `bigint` (`n` suffix) for `add64` and above to avoid
> JavaScript integer precision loss. `add32` and below can use regular `number`.

### 3.3 Encrypting and extracting handles

```typescript
const encryptedInput = await input.encrypt();

// Access individual handles by index (same order as addXX calls)
const boolHandle    = encryptedInput.handles[0]; // externalEbool
const uint8Handle   = encryptedInput.handles[1]; // externalEuint8
const uint64Handle  = encryptedInput.handles[4]; // externalEuint64

// The proof covers all handles in this bundle
const proof = encryptedInput.inputProof;
```

### 3.4 Submitting the transaction

```typescript
// Match handle indices to the Solidity function parameter order
const tx = await contract.connect(signers.alice).transfer(
    signers.bob.address,   // plaintext param
    uint64Handle,          // externalEuint64 — handles[N]
    proof                  // bytes — same proof for all handles in bundle
);
await tx.wait();
```

### 3.5 Reusable encrypt helper (recommended pattern)

```typescript
// Put this in a test/helpers.ts file and import across all test files
import { fhevm } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

export async function encryptUint64(
    contractAddr: string,
    signer: HardhatEthersSigner,
    value: bigint
): Promise<{ handle: string; proof: string }> {
    const enc = await fhevm
        .createEncryptedInput(contractAddr, signer.address)
        .add64(value)
        .encrypt();
    return { handle: enc.handles[0], proof: enc.inputProof };
}

export async function encryptUint32(
    contractAddr: string,
    signer: HardhatEthersSigner,
    value: number
): Promise<{ handle: string; proof: string }> {
    const enc = await fhevm
        .createEncryptedInput(contractAddr, signer.address)
        .add32(value)
        .encrypt();
    return { handle: enc.handles[0], proof: enc.inputProof };
}

export async function encryptBool(
    contractAddr: string,
    signer: HardhatEthersSigner,
    value: boolean
): Promise<{ handle: string; proof: string }> {
    const enc = await fhevm
        .createEncryptedInput(contractAddr, signer.address)
        .addBool(value)
        .encrypt();
    return { handle: enc.handles[0], proof: enc.inputProof };
}
```

---

## 4. Decrypting Values in Tests — Full API Reference

### 4.1 Decrypt by type

```typescript
// euint8, euint16, euint32, euint64, euint128, euint256
const clearUint = await fhevm.userDecryptEuint(
    FhevmType.euint64,   // must match the Solidity type exactly
    encryptedHandle,     // bytes32 handle returned by the contract view
    contractAddress,     // address of the contract holding the ciphertext
    signer               // HardhatEthersSigner with ACL access to this handle
);
// Returns: bigint

// ebool
const clearBool = await fhevm.userDecryptEbool(
    encryptedHandle,
    contractAddress,
    signer
);
// Returns: boolean

// eaddress
const clearAddr = await fhevm.userDecryptEaddress(
    encryptedHandle,
    contractAddress,
    signer
);
// Returns: string (checksummed address)
```

### 4.2 `FhevmType` enum — full list

```typescript
import { FhevmType } from "@fhevm/hardhat-plugin";

FhevmType.ebool     // use with userDecryptEbool
FhevmType.euint8
FhevmType.euint16
FhevmType.euint32
FhevmType.euint64
FhevmType.euint128
FhevmType.euint256
// eaddress uses userDecryptEaddress — no FhevmType needed
```

### 4.3 Decryption requires ACL access

The `signer` passed to `userDecryptEuint` must have been granted ACL access
to the handle by the contract (via `FHE.allow(handle, signer.address)`).
If access was not granted, the call will fail with an ACL error.

```typescript
// ❌ FAILS — alice was never granted access to bob's balance
const enc = await contract.balanceOf(bob.address);
const val = await fhevm.userDecryptEuint(FhevmType.euint64, enc, addr, alice);

// ✅ WORKS — only the owner of the handle can decrypt it
const enc = await contract.balanceOf(alice.address);
const val = await fhevm.userDecryptEuint(FhevmType.euint64, enc, addr, alice);
```

---

## 5. Running Tests — All Three Modes

### 5.1 Hardhat in-memory (default — use for all regular development)

```bash
npx hardhat test
# or explicitly:
npx hardhat test --network hardhat
```

### 5.2 Hardhat Node (persistent local server)

```bash
# Terminal 1 — start the node
npx hardhat node

# Terminal 2 — run tests against it
npx hardhat test --network localhost

# Or deploy and interact manually
npx hardhat run scripts/deploy.ts --network localhost
```

### 5.3 Sepolia Testnet (real encryption — final validation only)

```bash
# Recompile specifically for Sepolia before running
npx hardhat clean
npx hardhat compile --network sepolia

# Deploy
npx hardhat run scripts/deploy.ts --network sepolia

# Run tests (slow — each tx is a real blockchain transaction)
npx hardhat test --network sepolia
```

> **Never run Sepolia tests in CI on every commit.** They are slow and cost
> real Sepolia ETH. Run them manually before major releases.

### 5.4 Running specific test files

```bash
npx hardhat test test/ConfidentialERC20.ts
npx hardhat test test/BlindAuction.ts --network localhost
```

### 5.5 Check contract FHEVM compatibility after deploy

```bash
npx hardhat fhevm check-fhevm-compatibility \
    --network sepolia \
    --address 0xYOUR_CONTRACT_ADDRESS
```

---

## 6. Test Structure — Production-Grade Patterns

### 6.1 Full test file scaffold

```typescript
import { ethers, fhevm }     from "hardhat";
import { FhevmType }         from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect }            from "chai";
import type { ConfidentialERC20 } from "../typechain-types";

// ── Types ────────────────────────────────────────────────────────────────
type Signers = {
    deployer: HardhatEthersSigner;
    alice:    HardhatEthersSigner;
    bob:      HardhatEthersSigner;
    carol:    HardhatEthersSigner;
};

// ── Helpers ───────────────────────────────────────────────────────────────
async function encryptAmount(
    contractAddr: string,
    signer: HardhatEthersSigner,
    amount: bigint
) {
    const enc = await fhevm
        .createEncryptedInput(contractAddr, signer.address)
        .add64(amount)
        .encrypt();
    return { handle: enc.handles[0], proof: enc.inputProof };
}

async function getBalance(
    contract: ConfidentialERC20,
    contractAddr: string,
    user: HardhatEthersSigner
): Promise<bigint> {
    const encHandle = await contract.balanceOf(user.address);
    return fhevm.userDecryptEuint(
        FhevmType.euint64,
        encHandle,
        contractAddr,
        user
    );
}

// ── Fixture ───────────────────────────────────────────────────────────────
async function deployFixture() {
    const factory = await ethers.getContractFactory("ConfidentialERC20");
    const contract = await factory.deploy("ConfToken", "CTK") as ConfidentialERC20;
    await contract.waitForDeployment();
    const contractAddr = await contract.getAddress();
    return { contract, contractAddr };
}

// ── Tests ─────────────────────────────────────────────────────────────────
describe("ConfidentialERC20", function () {
    let signers:      Signers;
    let contract:     ConfidentialERC20;
    let contractAddr: string;

    before(async function () {
        const all = await ethers.getSigners();
        signers = {
            deployer: all[0],
            alice:    all[1],
            bob:      all[2],
            carol:    all[3],
        };
    });

    beforeEach(async function () {
        ({ contract, contractAddr } = await deployFixture());
    });

    // ── Mint ──────────────────────────────────────────────────────────────
    describe("mint", function () {
        it("initialises balance after mint", async function () {
            await contract.mint(signers.alice.address, 1000n);
            expect(await getBalance(contract, contractAddr, signers.alice))
                .to.equal(1000n);
        });

        it("accumulates multiple mints", async function () {
            await contract.mint(signers.alice.address, 600n);
            await contract.mint(signers.alice.address, 400n);
            expect(await getBalance(contract, contractAddr, signers.alice))
                .to.equal(1000n);
        });
    });

    // ── Transfer ──────────────────────────────────────────────────────────
    describe("transfer", function () {
        beforeEach(async function () {
            await contract.mint(signers.alice.address, 1000n);
        });

        it("moves tokens from sender to recipient", async function () {
            const { handle, proof } = await encryptAmount(
                contractAddr, signers.alice, 300n
            );
            await contract.connect(signers.alice)
                .transfer(signers.bob.address, handle, proof);

            expect(await getBalance(contract, contractAddr, signers.alice))
                .to.equal(700n);
            expect(await getBalance(contract, contractAddr, signers.bob))
                .to.equal(300n);
        });

        it("silent no-op when balance insufficient", async function () {
            // Transfer MORE than alice has — should be a no-op
            const { handle, proof } = await encryptAmount(
                contractAddr, signers.alice, 5000n
            );
            await contract.connect(signers.alice)
                .transfer(signers.bob.address, handle, proof);

            // Alice's balance unchanged — FHE.select zeroed the amount
            expect(await getBalance(contract, contractAddr, signers.alice))
                .to.equal(1000n);
            // Bob received nothing
            const bobEnc = await contract.balanceOf(signers.bob.address);
            // Bob has no balance yet — handle is zero hash
            expect(bobEnc).to.equal(ethers.ZeroHash);
        });

        it("exact balance transfer leaves sender at zero", async function () {
            const { handle, proof } = await encryptAmount(
                contractAddr, signers.alice, 1000n
            );
            await contract.connect(signers.alice)
                .transfer(signers.bob.address, handle, proof);

            expect(await getBalance(contract, contractAddr, signers.alice))
                .to.equal(0n);
            expect(await getBalance(contract, contractAddr, signers.bob))
                .to.equal(1000n);
        });
    });

    // ── Privacy ───────────────────────────────────────────────────────────
    describe("privacy", function () {
        it("bob cannot decrypt alice's balance", async function () {
            await contract.mint(signers.alice.address, 500n);
            const encHandle = await contract.balanceOf(signers.alice.address);

            // Bob has no ACL access to alice's balance handle
            await expect(
                fhevm.userDecryptEuint(
                    FhevmType.euint64,
                    encHandle,
                    contractAddr,
                    signers.bob   // no ACL permission → should fail
                )
            ).to.be.rejected;
        });
    });
});
```

---

## 7. Advanced Test Patterns

### 7.1 Testing public decryption (3-step async reveal)

```typescript
describe("public decryption flow", function () {
    it("reveals the winner after auction ends", async function () {
        const { contract, contractAddr } = await deployFixture();

        // Step 1: Place a bid
        const { handle, proof } = await encryptAmount(
            contractAddr, signers.alice, 500n
        );
        await contract.connect(signers.alice).bid(handle, proof);

        // Step 2: End the auction (owner only)
        await contract.endAuction();

        // Step 3: Request winner reveal on-chain
        const revealTx = await contract.requestWinnerReveal();
        const receipt  = await revealTx.wait();

        // Parse the emitted handle from the event
        const event = receipt?.logs
            .map(l => contract.interface.parseLog(l))
            .find(e => e?.name === "WinnerRevealRequested");
        const winnerHandle = event?.args.winnerHandle;

        // Step 4: Off-chain decryption via relayer SDK (mocked in tests)
        // In mock mode, fhevm.userDecryptEaddress works for this
        const clearWinner = await fhevm.userDecryptEaddress(
            winnerHandle,
            contractAddr,
            signers.alice  // any permitted signer for public decryption
        );

        expect(clearWinner.toLowerCase())
            .to.equal(signers.alice.address.toLowerCase());
    });
});
```

### 7.2 Testing multi-user scenarios

```typescript
it("handles concurrent bids from multiple users", async function () {
    const users   = [signers.alice, signers.bob, signers.carol];
    const amounts = [300n, 500n, 200n];

    // All users bid in sequence
    for (let i = 0; i < users.length; i++) {
        const { handle, proof } = await encryptAmount(
            contractAddr, users[i], amounts[i]
        );
        await contract.connect(users[i]).bid(handle, proof);
    }

    // After all bids, the rolling max should be bob's 500
    // Verify via requestWinnerReveal → decrypt flow
    await contract.endAuction();
    await contract.requestWinnerReveal();

    const encWinner = await contract.getEncryptedWinner();
    const clearWinner = await fhevm.userDecryptEaddress(
        encWinner, contractAddr, signers.bob
    );
    expect(clearWinner.toLowerCase())
        .to.equal(signers.bob.address.toLowerCase());
});
```

### 7.3 Testing the silence of failed operations

```typescript
it("FHE operations never revert — they silently no-op", async function () {
    await contract.mint(signers.alice.address, 100n);

    // This should NOT throw — FHEVM never reverts on arithmetic failure
    const { handle, proof } = await encryptAmount(
        contractAddr, signers.alice, 99999n
    );
    await expect(
        contract.connect(signers.alice).transfer(
            signers.bob.address, handle, proof
        )
    ).to.not.be.reverted;  // ← key: never expect revert on FHE arithmetic

    // Confirm the state is unchanged
    expect(await getBalance(contract, contractAddr, signers.alice))
        .to.equal(100n);
});
```

### 7.4 Testing encrypted booleans

```typescript
it("encrypted flag toggles correctly", async function () {
    // Start with flag = false
    const encFalse = await fhevm
        .createEncryptedInput(contractAddr, signers.alice.address)
        .addBool(false)
        .encrypt();
    await contract.connect(signers.alice)
        .setFlag(encFalse.handles[0], encFalse.inputProof);

    const encFlag1 = await contract.getFlag(signers.alice.address);
    const clearFlag1 = await fhevm.userDecryptEbool(
        encFlag1, contractAddr, signers.alice
    );
    expect(clearFlag1).to.equal(false);

    // Toggle to true
    const encTrue = await fhevm
        .createEncryptedInput(contractAddr, signers.alice.address)
        .addBool(true)
        .encrypt();
    await contract.connect(signers.alice)
        .setFlag(encTrue.handles[0], encTrue.inputProof);

    const encFlag2 = await contract.getFlag(signers.alice.address);
    const clearFlag2 = await fhevm.userDecryptEbool(
        encFlag2, contractAddr, signers.alice
    );
    expect(clearFlag2).to.equal(true);
});
```

### 7.5 Testing `eaddress` values

```typescript
it("stores and retrieves encrypted address", async function () {
    const targetAddress = signers.carol.address;
    const encAddr = await fhevm
        .createEncryptedInput(contractAddr, signers.alice.address)
        .addAddress(targetAddress)
        .encrypt();

    await contract.connect(signers.alice)
        .setRecipient(encAddr.handles[0], encAddr.inputProof);

    const encStored = await contract.getRecipient(signers.alice.address);
    const clearAddr = await fhevm.userDecryptEaddress(
        encStored, contractAddr, signers.alice
    );
    expect(clearAddr.toLowerCase())
        .to.equal(targetAddress.toLowerCase());
});
```

### 7.6 Testing initialisation state

```typescript
it("returns zero hash for uninitialised encrypted state", async function () {
    // Fresh address with no balance
    const encHandle = await contract.balanceOf(signers.carol.address);
    expect(encHandle).to.equal(ethers.ZeroHash);

    // After mint, handle should be non-zero
    await contract.mint(signers.carol.address, 1n);
    const encAfter = await contract.balanceOf(signers.carol.address);
    expect(encAfter).to.not.equal(ethers.ZeroHash);
});
```

---

## 8. HCU Budget Management

### 8.1 What is HCU?

HCU (Homomorphic Complexity Units) is FHEVM's gas meter for FHE operations.
Each FHE function call consumes HCU in addition to normal EVM gas.

**Current limits per transaction:**
- Global complexity limit: **20,000,000 HCU**
- Sequential depth limit: **5,000,000 HCU**

Exceeding either limit causes the entire transaction to revert.

### 8.2 HCU cost reference (key operations)

| Operation | `euint8` | `euint32` | `euint64` | `euint128` |
|---|---|---|---|---|
| `add` / `sub` (scalar) | 84,000 | 95,000 | 133,000 | 172,000 |
| `add` / `sub` (encrypted) | 88,000 | 125,000 | 162,000 | 259,000 |
| `mul` (scalar) | 122,000 | 265,000 | 365,000 | 696,000 |
| `mul` (encrypted) | 150,000 | 328,000 | 596,000 | 1,686,000 |
| `div` (scalar only) | 210,000 | 438,000 | 715,000 | 1,225,000 |
| `rem` (scalar only) | 440,000 | 792,000 | 1,153,000 | 1,943,000 |
| `eq` / `ne` | 55,000 | 82,000–86,000 | 83,000–120,000 | 117,000–122,000 |
| `lt` / `le` / `gt` / `ge` | 52,000–63,000 | 83,000–118,000 | 116,000–152,000 | 149,000–218,000 |
| `select` | 55,000 | 55,000 | 55,000 | 55,000 |
| `min` / `max` | 84,000–121,000 | 117,000–182,000 | 149,000–219,000 | 180,000–290,000 |
| `and`/`or`/`xor` (bool) | 22,000–25,000 | — | — | — |
| `randEuintX` | 23,000 | 24,000 | 24,000 | — |

### 8.3 Designing within the HCU budget

```solidity
// Example: A transfer function HCU budget calculation (euint64)
function transfer(...) external {
    euint64 amount = FHE.fromExternal(...);          // input validation — ~0 HCU
    ebool canTransfer = FHE.ge(_balances[from], amount); // ge euint64: ~152,000 HCU
    euint64 actual = FHE.select(canTransfer, ...);       // select: 55,000 HCU
    _balances[from] = FHE.sub(_balances[from], actual);  // sub euint64: ~162,000 HCU
    _balances[to]   = FHE.add(_balances[to],   actual);  // add euint64: ~162,000 HCU
    // Total: ~531,000 HCU — well within the 20,000,000 limit
}

// ⚠️ DANGER: A naively written loop that calls FHE ops per iteration
// 40 × (ge + select + add + sub) × euint64 ≈ 40 × 531,000 = 21,240,000 HCU → REVERTS
// Solution: split into multiple transactions or redesign the algorithm
```

### 8.4 HCU optimisation rules

```solidity
// RULE 1: Prefer scalar operands over encrypted constants
euint64 result = FHE.add(x, FHE.asEuint64(42)); // encrypted add: ~162,000 HCU
euint64 result = FHE.add(x, 42);                 // scalar add:   ~133,000 HCU ✅

// RULE 2: Use the smallest type that fits your domain
euint256 percentage = FHE.asEuint256(75); // euint256 ops: very expensive
euint8   percentage = FHE.asEuint8(75);   // euint8 ops: cheapest ✅

// RULE 3: Avoid FHE.div and FHE.rem — they are the most expensive ops
// euint64 rem costs 1,153,000 HCU — use bitwise alternatives where possible
euint64 isEven = FHE.and(value, FHE.asEuint64(1)); // cheaper than FHE.rem(value, 2)

// RULE 4: Hoist repeated constant conversions out of hot paths
// ❌ Inside a loop: FHE.asEuint64(0) called N times
// ✅ Before the loop: euint64 zero = FHE.asEuint64(0); use `zero` inside

// RULE 5: Use allowTransient for intermediate values in helper calls
// Saves storage gas — ACL permanent writes cost more than transient
```

---

## 9. Foundry — Limitations and How to Use It

> **Official recommendation from Zama:** Use Hardhat for FHEVM development.
> Foundry is NOT fully supported. The mocked library runs FHE ops as
> plaintext stubs — tests may pass locally but fail on a live network.

### 9.1 What Foundry can and cannot do

| Capability | Foundry | Hardhat |
|---|---|---|
| Compile FHEVM contracts | ✅ (with mock import) | ✅ |
| Run unit tests locally | ✅ (plaintext stubs) | ✅ |
| Real ZK proof generation | ❌ | ✅ |
| Real encrypted input bundles | ❌ | ✅ |
| Test against Sepolia | ❌ | ✅ |
| `userDecryptEuint` equivalent | ❌ | ✅ |

### 9.2 Using Foundry with the mock library

If you must use Foundry (e.g., for fuzzing or invariant tests), swap your
import to the mock library. This compiles the contract but uses plaintext
stubs for all FHE operations.

```solidity
// In Solidity source files when compiling for Foundry:
// Change this:
import { FHE } from "@fhevm/solidity/lib/FHE.sol";
// To this:
import { FHE } from "fhevm/mocks/FHE.sol";
```

```toml
# foundry.toml
[profile.default]
src = "contracts"
out = "out"
libs = ["node_modules"]
remappings = [
    "fhevm/=node_modules/fhevm/",
    "@fhevm/solidity/=node_modules/@fhevm/solidity/"
]
```

```solidity
// Foundry test example (mock mode — not real FHE)
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import { FHE } from "fhevm/mocks/FHE.sol"; // mock import
import "../contracts/ConfidentialERC20.sol";

contract ConfidentialERC20Test is Test {
    ConfidentialERC20 token;
    address alice = address(0x1);
    address bob   = address(0x2);

    function setUp() public {
        token = new ConfidentialERC20("Test", "TST");
        token.mint(alice, 1000);
    }

    // NOTE: In mock mode, euint handles are plaintext values
    // This tests contract LOGIC, not real FHE security
    function test_transfer_reducesBalance() public {
        // Mock: encrypted inputs are just plaintext wrapped in the type
        // Full ZK validation only happens on Sepolia via Hardhat
        vm.prank(alice);
        // ... mock-based interaction here
    }
}
```

> **Critical warning:** Foundry mock tests verify contract logic and
> compilation only. They do NOT verify ZK proof validation, ACL enforcement,
> or coprocessor interaction. Always run the Hardhat Sepolia suite before
> any production deployment.

---

## 10. CI/CD Integration

### 10.1 GitHub Actions — recommended workflow

```yaml
# .github/workflows/test.yml
name: FHEVM Tests

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: "npm"

      - name: Install dependencies
        run: npm ci

      - name: Compile contracts
        run: npx hardhat compile

      - name: Run unit tests (mock mode — fast)
        run: npx hardhat test --network hardhat

      - name: Type check
        run: npx tsc --noEmit

  # Sepolia tests — run manually or on release branches only
  # sepolia:
  #   runs-on: ubuntu-latest
  #   if: github.ref == 'refs/heads/main'
  #   environment: sepolia
  #   steps:
  #     ...
  #     - name: Run Sepolia tests
  #       env:
  #         SEPOLIA_RPC_URL: ${{ secrets.SEPOLIA_RPC_URL }}
  #         PRIVATE_KEY: ${{ secrets.PRIVATE_KEY }}
  #       run: npx hardhat test --network sepolia
```

### 10.2 Package.json scripts

```json
{
  "scripts": {
    "compile":        "hardhat compile",
    "test":           "hardhat test",
    "test:local":     "hardhat test --network localhost",
    "test:sepolia":   "hardhat test --network sepolia",
    "test:coverage":  "hardhat coverage",
    "node":           "hardhat node",
    "typecheck":      "tsc --noEmit",
    "clean":          "hardhat clean"
  }
}
```

---

## 11. Test Organisation — Recommended File Structure

```
my-fhevm-project/
├── contracts/
│   ├── ConfidentialERC20.sol
│   ├── BlindAuction.sol
│   └── interfaces/
│       └── IConfidentialERC20.sol
├── test/
│   ├── helpers/
│   │   ├── encrypt.ts        ← reusable encrypt helpers
│   │   ├── decrypt.ts        ← reusable decrypt helpers
│   │   └── fixtures.ts       ← contract deployment fixtures
│   ├── ConfidentialERC20/
│   │   ├── mint.test.ts
│   │   ├── transfer.test.ts
│   │   ├── approve.test.ts
│   │   └── privacy.test.ts
│   └── BlindAuction/
│       ├── bidding.test.ts
│       └── reveal.test.ts
├── scripts/
│   └── deploy.ts
├── hardhat.config.ts
├── tsconfig.json
└── .env
```

---

## 12. Common Test Failures and Fixes

| Symptom | Root cause | Fix |
|---|---|---|
| `fhevm is not defined` | Missing import | `import { fhevm } from "hardhat"` |
| `FhevmType is not defined` | Missing import | `import { FhevmType } from "@fhevm/hardhat-plugin"` |
| `userDecryptEuint` returns wrong value | Wrong `FhevmType` | Match the Solidity type exactly |
| Decryption fails with ACL error | Missing `FHE.allow` in contract | Add `FHE.allow(handle, user)` in the contract |
| `expect(handle).to.equal(1000n)` fails | Comparing handle to number | Decrypt first, then compare |
| Test expects revert, passes instead | FHE arithmetic wraps silently | Remove `to.be.reverted` — test for unchanged state |
| Proof reuse causes revert | Wrong signer / wrong contract | Create fresh `createEncryptedInput` per call |
| Sepolia test passes locally, fails remotely | Using mock, not real FHE | Run `npx hardhat clean && compile --network sepolia` |
| `HCU limit exceeded` revert | Too many FHE ops in one tx | Split across multiple transactions |
| `ZeroHash` returned for balance | ACL not granted or uninitialised | Check `FHE.allow` calls and `FHE.isInitialized` |

---

*Testing guide version 1.0.0 — covers FHEVM v0.9 through v0.11*
*Read alongside SKILL.md and ANTI-PATTERNS.md*
