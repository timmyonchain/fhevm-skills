---
name: fhevm
description: >
  Write, test, and deploy confidential smart contracts using Zama's FHEVM
  (Fully Homomorphic Encryption Virtual Machine). Use this skill whenever the
  user mentions FHEVM, FHE smart contracts, confidential ERC20, encrypted
  Solidity, Zama Protocol, euint, ebool, eaddress, FHE.allow, or any task
  involving on-chain encrypted computation. Covers the full development
  workflow: encrypted types, FHE operations, access control, input proofs,
  decryption patterns, frontend integration, testing, and anti-patterns.
version: "1.0.0"
fhevm-version: "v0.9–v0.11 (latest)"
license: BSD-3-Clause-Clear
---

# FHEVM Skill — AI Agent Guide for Confidential Smart Contracts

> **Read this entire file before writing a single line of FHEVM code.**
> FHEVM has fundamental differences from standard Solidity that will cause
> silent bugs or non-compiling code if ignored. Every section here exists
> because a naive AI gets it wrong.

---

## 0. Mental Model — What FHEVM Actually Is

FHEVM lets Solidity contracts operate on **encrypted data without ever
decrypting it**. The EVM never sees plaintext. Encrypted values are stored
as 32-byte handles (`bytes32`) that reference ciphertexts held by an
off-chain coprocessor. Operations like `FHE.add(a, b)` instruct the
coprocessor to compute on ciphertexts and return a new handle.

**Core consequences the agent must internalise:**

| Standard Solidity | FHEVM Reality |
|---|---|
| `uint32 x = a + b;` | `euint32 x = FHE.add(a, b);` |
| `if (x > 10) { ... }` | **Illegal.** Use `FHE.select()` |
| `return decryptedValue;` | **Impossible on-chain.** Decryption is async and off-chain |
| Variables hold values | Variables hold **handles** (ciphertext references) |
| Anyone can read state | Only ACL-permitted addresses can decrypt |

---

## 1. Project Setup

### 1.1 Installation

```bash
npm install --save-dev hardhat @fhevm/hardhat-plugin
npm install @fhevm/solidity
```

### 1.2 hardhat.config.ts

```typescript
import "@fhevm/hardhat-plugin";
import { HardhatUserConfig } from "hardhat/config";

const config: HardhatUserConfig = {
  solidity: "0.8.24",
  networks: {
    hardhat: {
      // local mock mode — fast, no real FHE
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
  },
};

export default config;
```

### 1.3 Required imports in every FHEVM contract

```solidity
// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

// ✅ CORRECT imports (v0.9+)
import { FHE, euint8, euint16, euint32, euint64, euint128, euint256,
         ebool, eaddress,
         externalEuint8, externalEuint16, externalEuint32, externalEuint64,
         externalEuint128, externalEuint256,
         externalEbool, externalEaddress } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
```

**❌ NEVER use these — they are wrong:**
```solidity
import { TFHE } from "fhevm/lib/TFHE.sol";          // old library name
import { TFHE } from "@zama-ai/fhevm/lib/TFHE.sol"; // wrong package + old name
import { FHE } from "fhevm/lib/FHE.sol";             // wrong package path
```

---

## 2. Contract Configuration — Mandatory Boilerplate

**Every FHEVM contract MUST inherit `ZamaEthereumConfig`.** This wires the
contract to the coprocessor, KMS verifier, and ACL automatically.

```solidity
// ✅ CORRECT — minimum viable FHEVM contract
contract MyContract is ZamaEthereumConfig {
    euint64 private _secretValue;

    constructor() {
        // ZamaEthereumConfig constructor handles all FHE setup
    }
}
```

```solidity
// ❌ WRONG — will fail to interact with any encrypted values
contract MyContract {
    euint64 private _secretValue;
    // Missing: ZamaEthereumConfig
}
```

### Checking initialisation

```solidity
// Always check before using a stored encrypted value
require(FHE.isInitialized(_secretValue), "Value not yet set");
```

---

## 3. Encrypted Types

### 3.1 Type Reference

| Encrypted Type | Plaintext Equivalent | Bit Width |
|---|---|---|
| `ebool` | `bool` | 1 |
| `euint8` | `uint8` | 8 |
| `euint16` | `uint16` | 16 |
| `euint32` | `uint32` | 32 |
| `euint64` | `uint64` | 64 |
| `euint128` | `uint128` | 128 |
| `euint256` | `uint256` | 256 |
| `eaddress` | `address` | 160 |

**Input variants** (used only as function parameters for user-supplied data):

| Input Type | Use Case |
|---|---|
| `externalEuint8` … `externalEuint256` | Encrypted integer from user |
| `externalEbool` | Encrypted boolean from user |
| `externalEaddress` | Encrypted address from user |

### 3.2 Casting

```solidity
// Plaintext → encrypted
euint32 encVal   = FHE.asEuint32(42);          // constant to encrypted
ebool   encFlag  = FHE.asEbool(true);
eaddress encAddr = FHE.asEaddress(msg.sender);

// Between encrypted types
euint64 big   = FHE.asEuint64(someEuint32);   // upcast (safe)
euint32 small = FHE.asEuint32(someEuint64);   // downcast (truncates — use carefully)
ebool   flag  = FHE.asEbool(someEuint8);      // non-zero → true

// Get the raw handle for off-chain use
bytes32 handle = FHE.toBytes32(someEuint64);
```

---

## 4. Encrypted Inputs — The Input Proof Pattern

**This is the most commonly wrong section.** Any function that accepts
user-supplied encrypted data MUST follow this exact pattern.

### 4.1 The Pattern

```solidity
// ✅ CORRECT — every encrypted input function looks like this
function deposit(
    externalEuint64 encryptedAmount,   // handle (index into proof bundle)
    bytes calldata   inputProof        // ZK proof validating all inputs
) external {
    // FHE.fromExternal validates the ZK proof AND converts to internal type
    euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

    // Now use `amount` normally
    _balances[msg.sender] = FHE.add(_balances[msg.sender], amount);

    // MANDATORY: grant ACL permissions after every mutation
    FHE.allowThis(_balances[msg.sender]);
    FHE.allow(_balances[msg.sender], msg.sender);
}
```

```solidity
// ❌ WRONG — multiple errors
function deposit(bytes calldata encryptedAmount) external {
    euint64 amount = FHE.asEuint64(encryptedAmount); // asEuint64 doesn't take bytes
    // Missing: inputProof parameter
    // Missing: externalEuint64 type
    // Missing: ACL grants
}
```

### 4.2 Multiple inputs in one call

```solidity
function exampleMultiInput(
    externalEuint64  encAmount,
    externalEbool    encFlag,
    externalEaddress encRecipient,
    bytes calldata   inputProof   // ONE proof covers ALL inputs
) external {
    euint64  amount    = FHE.fromExternal(encAmount,    inputProof);
    ebool    flag      = FHE.fromExternal(encFlag,      inputProof);
    eaddress recipient = FHE.fromExternal(encRecipient, inputProof);
    // ...
}
```

### 4.3 Client-side encryption (TypeScript / Hardhat)

```typescript
import { fhevm } from "hardhat";

// Create an input bundle bound to contract + user address
const input = fhevm.createEncryptedInput(
    contractAddress,   // contract that will receive it
    signers.alice.address  // user submitting the tx
);

// Add values in any order — no required sequence
input.addBool(true);       // becomes externalEbool at handles[0]
input.add64(500n);         // becomes externalEuint64 at handles[1]
input.add32(100);          // becomes externalEuint32 at handles[2]

const encryptedInput = await input.encrypt();

// Submit transaction
await contract.connect(signers.alice).myFunction(
    encryptedInput.handles[0],   // externalEbool
    encryptedInput.handles[1],   // externalEuint64
    encryptedInput.handles[2],   // externalEuint32
    encryptedInput.inputProof    // ZK proof bundle
);
```

---

## 5. FHE Operations

### 5.1 Arithmetic

```solidity
euint64 sum  = FHE.add(a, b);       // a + b
euint64 diff = FHE.sub(a, b);       // a - b (wraps on underflow — see §11)
euint64 prod = FHE.mul(a, b);       // a * b
euint64 neg  = FHE.neg(a);          // -a (two's complement)
euint64 mn   = FHE.min(a, b);       // min(a, b)
euint64 mx   = FHE.max(a, b);       // max(a, b)

// Division and remainder — ONLY plaintext divisors supported
euint64 quot = FHE.div(a, 10);      // a / 10  (plaintext divisor only)
euint64 rem  = FHE.rem(a, 10);      // a % 10  (plaintext divisor only)

// ❌ WRONG — encrypted divisors not supported
euint64 bad  = FHE.div(a, b);       // b is euint64 — will not compile
```

### 5.2 Comparison — returns `ebool`, never `bool`

```solidity
ebool eq  = FHE.eq(a, b);    // a == b
ebool ne  = FHE.ne(a, b);    // a != b
ebool lt  = FHE.lt(a, b);    // a <  b
ebool le  = FHE.le(a, b);    // a <= b
ebool gt  = FHE.gt(a, b);    // a >  b
ebool ge  = FHE.ge(a, b);    // a >= b
```

**❌ You cannot use `ebool` in a Solidity `if` statement.** See §6.

### 5.3 Bitwise

```solidity
euint32 and  = FHE.and(a, b);
euint32 or   = FHE.or(a, b);
euint32 xor  = FHE.xor(a, b);
euint32 not  = FHE.not(a);           // bitwise NOT
euint32 shl  = FHE.shl(a, 3);       // left shift by plaintext amount
euint32 shr  = FHE.shr(a, 3);       // right shift by plaintext amount
euint32 rotl = FHE.rotl(a, 3);      // rotate left
euint32 rotr = FHE.rotr(a, 3);      // rotate right
```

### 5.4 Random number generation

```solidity
euint32 rand32 = FHE.randEuint32();
euint64 rand64 = FHE.randEuint64();
ebool   randB  = FHE.randEbool();
// Available for all sizes: randEuint8 ... randEuint256
```

---

## 6. Conditional Logic — `FHE.select()` Is the ONLY Branching Tool

**This is the most critical rule in FHEVM.**

You cannot use `if`, `else`, `?:`, `require`, or `assert` on encrypted
values. Encrypted comparisons return `ebool`, which is an opaque ciphertext
handle — not a Solidity `bool`.

```solidity
// ❌ ILLEGAL — will not compile
if (encryptedBalance > 100) { ... }
require(encryptedBalance > 0, "empty");
bool b = encryptedFlag;  // ebool is not bool
```

```solidity
// ✅ CORRECT — FHE.select(condition, valueIfTrue, valueIfFalse)
euint64 threshold = FHE.asEuint64(100);
ebool   isAbove   = FHE.gt(encryptedBalance, threshold);

euint64 result = FHE.select(
    isAbove,
    encryptedBalance,              // returned if condition is true
    FHE.asEuint64(0)               // returned if condition is false
);
FHE.allowThis(result);
```

### The Silent Failure Pattern

Because the EVM cannot branch on encrypted conditions, **operations that
would revert in plain Solidity simply compute a no-op result.** For example,
a transfer where `balance < amount` will not revert — it will execute with
the result being zero or an unchanged value. Design your logic accordingly.

```solidity
// Pattern: safe encrypted transfer using FHE.select
function _safeTransfer(address from, address to, euint64 amount) internal {
    ebool  canTransfer = FHE.ge(_balances[from], amount);
    euint64 actualAmt  = FHE.select(canTransfer, amount, FHE.asEuint64(0));

    _balances[from] = FHE.sub(_balances[from], actualAmt);
    _balances[to]   = FHE.add(_balances[to],   actualAmt);

    FHE.allowThis(_balances[from]);
    FHE.allowThis(_balances[to]);
    FHE.allow(_balances[from], from);
    FHE.allow(_balances[to],   to);
}
```

---

## 7. Access Control List (ACL) — Mandatory After Every Mutation

The ACL controls who can decrypt or operate on a ciphertext. **Forgetting
ACL grants is the most silent and dangerous bug in FHEVM** — the contract
compiles and runs but the data becomes permanently inaccessible.

### 7.1 ACL Functions

```solidity
FHE.allowThis(ciphertext);            // contract can access in future txs
FHE.allow(ciphertext, someAddress);   // permanent: any address can decrypt
FHE.allowTransient(ciphertext, addr); // tx-scoped: cheaper gas, temp access
FHE.makePubliclyDecryptable(cipher);  // anyone can decrypt (for reveals)

// Verification
bool ok  = FHE.isAllowed(ciphertext, someAddress);
bool ok2 = FHE.isSenderAllowed(ciphertext);         // checks msg.sender
bool pub = FHE.isPubliclyDecryptable(ciphertext);
```

### 7.2 The Rule: ACL after EVERY ciphertext write

```solidity
// ✅ CORRECT — every state variable write needs ACL grants
_balances[msg.sender] = FHE.sub(_balances[msg.sender], amount);
FHE.allowThis(_balances[msg.sender]);         // so contract can use it next tx
FHE.allow(_balances[msg.sender], msg.sender); // so user can decrypt their balance

_balances[to] = FHE.add(_balances[to], amount);
FHE.allowThis(_balances[to]);
FHE.allow(_balances[to], to);
```

```solidity
// ❌ WRONG — contract loses access to its own state after one transaction
_balances[msg.sender] = FHE.sub(_balances[msg.sender], amount);
// Missing allowThis → next call to use _balances[msg.sender] will fail
```

### 7.3 Transient vs Permanent ACL

| | Permanent (`allow`) | Transient (`allowTransient`) |
|---|---|---|
| Duration | Cross-transaction | Current transaction only |
| Gas cost | Higher (writes storage) | Lower (EIP-1153 transient) |
| Use case | Stored balances, state | Passing handles to helper contracts |

```solidity
// Use transient for inter-contract calls within same tx
function helperCall(euint64 val, address helper) internal {
    FHE.allowTransient(val, helper);
    IHelper(helper).process(val);
    // allowTransient expires when this transaction ends
}
```

---

## 8. Decryption — Async 3-Step Process

**There is no synchronous on-chain decryption in FHEVM. None.**

Decryption is always asynchronous and always involves off-chain work.
There are two patterns: public decryption and user decryption.

### 8.1 Public Decryption (reveal to everyone)

Use this when a computation result needs to be made public — auction winner,
vote result, game outcome, etc.

**Step 1 — Contract marks value as decryptable:**

```solidity
function requestReveal() external onlyOwner {
    FHE.makePubliclyDecryptable(_encryptedResult);
    emit RevealRequested(_encryptedResult);
}
```

**Step 2 — Off-chain client decrypts via Relayer SDK:**

```typescript
import { createInstance } from "@fhevm/relayer-sdk";

const instance = await createInstance();

// Pass the handle(s) — order matters for the proof
const result = await instance.publicDecrypt([encryptedResultHandle]);

const clearValue     = result.clearValues[encryptedResultHandle]; // bigint | boolean
const abiEncoded     = result.abiEncodedClearValues;              // for checkSignatures
const decryptionProof = result.decryptionProof;                   // KMS signatures
```

**Step 3 — Submit proof back on-chain:**

```solidity
// ⚠️ CRITICAL: handle order in checkSignatures MUST match
//              the order passed to publicDecrypt off-chain
function finalize(
    uint64 clearValue,
    bytes memory decryptionProof
) external {
    require(!_isFinalized, "Already finalized");

    // Build handles array — ORDER IS CRITICAL
    bytes32[] memory handles = new bytes32[](1);
    handles[0] = FHE.toBytes32(_encryptedResult);

    // ABI-encode cleartexts in the SAME order as handles
    bytes memory abiCleartexts = abi.encode(clearValue);

    // Reverts if proof is invalid or order is wrong
    FHE.checkSignatures(handles, abiCleartexts, decryptionProof);

    _isFinalized = true;
    _clearResult = clearValue;
}
```

**Multi-value decryption — ordering is binding:**

```solidity
// If you encrypted [foo, bar] in this order...
bytes32[] memory handles = new bytes32[](2);
handles[0] = FHE.toBytes32(_encryptedFoo);  // MUST be index 0
handles[1] = FHE.toBytes32(_encryptedBar);  // MUST be index 1

// ABI-encode in the SAME order
bytes memory abiClear = abi.encode(clearFoo, clearBar);

FHE.checkSignatures(handles, abiClear, proof);
```

### 8.2 User Decryption (private, user reads their own data)

For private values like individual balances — the user requests their own
data via the Relayer SDK client-side. No on-chain callback needed.

```typescript
// TypeScript — client reads own encrypted balance
const instance = await createInstance();
const balance = await instance.reencrypt(
    encryptedBalanceHandle,
    privateKey,             // user's private key (for re-encryption)
    publicKey,              // user's public key
    signature,              // EIP-712 signature
    contractAddress,
    userAddress
);
console.log("My balance:", balance);
```

### 8.3 What NEVER to write

```solidity
// ❌ ALL of these are hallucinated — they do not exist
uint64 v1 = FHE.decrypt(encBalance);
uint64 v2 = TFHE.decrypt(encBalance);
FHE.requestDecryption(encBalance, this.callback.selector); // deprecated pre-v0.7
uint64 v3 = encBalance.decrypt();
```

---

## 9. Complete Example — ConfidentialERC20

This is the canonical reference contract. Study every line.

```solidity
// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, euint64, externalEuint64, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract ConfidentialERC20 is ZamaEthereumConfig {

    string public  name;
    string public  symbol;
    uint8  public  decimals;
    uint64 private _totalSupply;

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => euint64)) private _allowances;

    event Transfer(address indexed from, address indexed to);
    event Approval(address indexed owner, address indexed spender);

    constructor(string memory _name, string memory _symbol) {
        name     = _name;
        symbol   = _symbol;
        decimals = 18;
    }

    // ── Mint ──────────────────────────────────────────────────────────────
    function mint(address to, uint64 amount) external {
        // Convert plaintext to encrypted
        euint64 encAmount = FHE.asEuint64(amount);

        _balances[to] = FHE.isInitialized(_balances[to])
            ? FHE.add(_balances[to], encAmount)
            : encAmount;

        // ACL: contract + recipient must have access
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to);

        _totalSupply += amount;
    }

    // ── Transfer ──────────────────────────────────────────────────────────
    function transfer(
        address          to,
        externalEuint64  encryptedAmount,
        bytes calldata   inputProof
    ) external returns (bool) {
        // Validate ZK proof and convert to internal type
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

        _transfer(msg.sender, to, amount);
        emit Transfer(msg.sender, to);
        return true;
    }

    function _transfer(address from, address to, euint64 amount) internal {
        require(FHE.isInitialized(_balances[from]), "Sender has no balance");

        // Safe transfer: amount becomes 0 if balance insufficient (silent failure)
        ebool  canTransfer = FHE.ge(_balances[from], amount);
        euint64 actualAmt  = FHE.select(canTransfer, amount, FHE.asEuint64(0));

        _balances[from] = FHE.sub(_balances[from], actualAmt);
        _balances[to]   = FHE.isInitialized(_balances[to])
            ? FHE.add(_balances[to], actualAmt)
            : actualAmt;

        // ACL: EVERY mutated ciphertext needs grants
        FHE.allowThis(_balances[from]);
        FHE.allow(_balances[from], from);
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to);
    }

    // ── Approve ───────────────────────────────────────────────────────────
    function approve(
        address          spender,
        externalEuint64  encryptedAmount,
        bytes calldata   inputProof
    ) external returns (bool) {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

        _allowances[msg.sender][spender] = amount;
        FHE.allowThis(_allowances[msg.sender][spender]);
        FHE.allow(_allowances[msg.sender][spender], spender);
        FHE.allow(_allowances[msg.sender][spender], msg.sender);

        emit Approval(msg.sender, spender);
        return true;
    }

    // ── TransferFrom ───────────────────────────────────────────────────────
    function transferFrom(
        address          from,
        address          to,
        externalEuint64  encryptedAmount,
        bytes calldata   inputProof
    ) external returns (bool) {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);

        require(FHE.isInitialized(_allowances[from][msg.sender]), "No allowance");
        require(FHE.isSenderAllowed(_allowances[from][msg.sender]), "Not permitted");

        // Deduct allowance (silent — won't revert if insufficient)
        ebool   canSpend    = FHE.ge(_allowances[from][msg.sender], amount);
        euint64 actualAmt   = FHE.select(canSpend, amount, FHE.asEuint64(0));

        _allowances[from][msg.sender] = FHE.sub(_allowances[from][msg.sender], actualAmt);
        FHE.allowThis(_allowances[from][msg.sender]);
        FHE.allow(_allowances[from][msg.sender], msg.sender);
        FHE.allow(_allowances[from][msg.sender], from);

        _transfer(from, to, actualAmt);
        emit Transfer(from, to);
        return true;
    }

    // ── View encrypted balance (caller decrypts client-side) ──────────────
    function balanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function totalSupply() external view returns (uint64) {
        return _totalSupply;
    }
}
```

---

## 10. Testing with Hardhat Plugin

### 10.1 Setup

```typescript
// test/ConfidentialERC20.ts
import { fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers } from "hardhat";
```

### 10.2 Encrypting inputs in tests

```typescript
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
```

### 10.3 Decrypting values in tests

```typescript
// Decrypt a euint64 — signer must have ACL access to the handle
const encBalance = await contract.balanceOf(alice.address);
const clearBalance = await fhevm.userDecryptEuint(
    FhevmType.euint64,
    encBalance,
    contractAddress,
    alice            // must be the ACL-permitted signer
);
expect(clearBalance).to.equal(1000n);
```

### 10.4 Full test example

```typescript
describe("ConfidentialERC20", function () {
    let contract: ConfidentialERC20;
    let contractAddr: string;
    let alice: HardhatEthersSigner;
    let bob: HardhatEthersSigner;

    beforeEach(async () => {
        [, alice, bob] = await ethers.getSigners();
        const factory = await ethers.getContractFactory("ConfidentialERC20");
        contract = await factory.deploy("ConfToken", "CTK") as ConfidentialERC20;
        contractAddr = await contract.getAddress();

        // Mint plaintext amount to alice (mint uses asEuint internally)
        await contract.mint(alice.address, 1000n);
    });

    it("should have correct balance after mint", async () => {
        const encBal = await contract.balanceOf(alice.address);
        const clearBal = await fhevm.userDecryptEuint(
            FhevmType.euint64, encBal, contractAddr, alice
        );
        expect(clearBal).to.equal(1000n);
    });

    it("should transfer encrypted amount", async () => {
        const { handle, proof } = await encryptAmount(contractAddr, alice, 300n);

        await contract.connect(alice).transfer(bob.address, handle, proof);

        // Check alice's balance decreased
        const encAlice = await contract.balanceOf(alice.address);
        const clearAlice = await fhevm.userDecryptEuint(
            FhevmType.euint64, encAlice, contractAddr, alice
        );
        expect(clearAlice).to.equal(700n);

        // Check bob's balance increased
        const encBob = await contract.balanceOf(bob.address);
        const clearBob = await fhevm.userDecryptEuint(
            FhevmType.euint64, encBob, contractAddr, bob
        );
        expect(clearBob).to.equal(300n);
    });

    it("should silently no-op on insufficient balance", async () => {
        // Try to transfer more than alice has
        const { handle, proof } = await encryptAmount(contractAddr, alice, 9999n);
        await contract.connect(alice).transfer(bob.address, handle, proof);

        // Alice's balance should be unchanged (silent failure pattern)
        const encAlice = await contract.balanceOf(alice.address);
        const clearAlice = await fhevm.userDecryptEuint(
            FhevmType.euint64, encAlice, contractAddr, alice
        );
        expect(clearAlice).to.equal(1000n);
    });
});
```

### 10.5 Available FhevmType values

```typescript
FhevmType.ebool
FhevmType.euint8
FhevmType.euint16
FhevmType.euint32
FhevmType.euint64
FhevmType.euint128
FhevmType.euint256
// Note: eaddress decryption uses userDecryptEaddress, not userDecryptEuint
```

### 10.6 Running tests

```bash
# Local mock (fast, no real FHE, uses simulated coprocessor)
npx hardhat test

# Against Sepolia testnet (real FHE, requires SEPOLIA_RPC_URL + PRIVATE_KEY)
npx hardhat test --network sepolia
```

---

## 11. Frontend Integration (Relayer SDK)

```typescript
import { createInstance, FhevmInstance } from "@fhevm/relayer-sdk";

// Initialise once per session
const instance: FhevmInstance = await createInstance();

// Encrypt data before sending a transaction
const input = instance.createEncryptedInput(contractAddress, userAddress);
input.add64(transferAmount);
const encrypted = await input.encrypt();

// Submit transaction
await contract.transfer(
    recipientAddress,
    encrypted.handles[0],
    encrypted.inputProof
);

// Read and decrypt user's own balance
const encBalanceHandle = await contract.balanceOf(userAddress);
const clearBalance = await instance.reencrypt(
    encBalanceHandle,
    userPrivateKey,
    userPublicKey,
    eip712Signature,
    contractAddress,
    userAddress
);
```

---

## 12. Blind Auction — Advanced Pattern

Demonstrates: rolling max, `eaddress`, async winner reveal.

```solidity
// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, euint64, eaddress, ebool, externalEuint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract BlindAuction is ZamaEthereumConfig {

    address   public  owner;
    uint256   public  endTime;
    bool      public  ended;
    bool      public  winnerRevealed;

    euint64   internal _highestBid;
    eaddress  internal _highestBidder;
    address   public   winner;

    event AuctionEnded();
    event WinnerRevealRequested();

    modifier onlyOwner()      { require(msg.sender == owner, "Not owner"); _; }
    modifier beforeEnd()      { require(block.timestamp < endTime, "Auction ended"); _; }
    modifier afterEnd()       { require(block.timestamp >= endTime, "Auction ongoing"); _; }

    constructor(uint256 durationSeconds) {
        owner   = msg.sender;
        endTime = block.timestamp + durationSeconds;
    }

    function bid(
        externalEuint64 encryptedBid,
        bytes calldata  inputProof
    ) external beforeEnd {
        euint64 newBid = FHE.fromExternal(encryptedBid, inputProof);

        // Rolling max pattern — no loops, no plaintext comparisons
        ebool   isHigher = FHE.isInitialized(_highestBid)
            ? FHE.lt(_highestBid, newBid)
            : FHE.asEbool(true);                    // first bid always wins

        _highestBid     = FHE.select(isHigher, newBid, _highestBid);
        _highestBidder  = FHE.select(
            isHigher,
            FHE.asEaddress(msg.sender),
            _highestBidder
        );

        FHE.allowThis(_highestBid);
        FHE.allowThis(_highestBidder);
    }

    function endAuction() external onlyOwner afterEnd {
        ended = true;
        emit AuctionEnded();
    }

    // Step 1: Mark winner address as publicly decryptable
    function requestWinnerReveal() external onlyOwner afterEnd {
        require(ended, "End auction first");
        FHE.makePubliclyDecryptable(_highestBidder);
        emit WinnerRevealRequested();
    }

    // Step 3: Submit KMS proof on-chain to confirm winner
    function confirmWinner(
        address       claimedWinner,
        bytes memory  decryptionProof
    ) external afterEnd {
        require(!winnerRevealed, "Already revealed");

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_highestBidder);

        FHE.checkSignatures(handles, abi.encode(claimedWinner), decryptionProof);

        winner         = claimedWinner;
        winnerRevealed = true;
    }
}
```

---

## 13. Anti-Patterns Catalogue

Every entry here is a pattern naive AI will produce. Reject all of them.

### ❌ AP-01 — Wrong library name

```solidity
// ❌
import { TFHE } from "fhevm/lib/TFHE.sol";
TFHE.add(a, b);

// ✅
import { FHE } from "@fhevm/solidity/lib/FHE.sol";
FHE.add(a, b);
```

### ❌ AP-02 — Missing `ZamaEthereumConfig`

```solidity
// ❌
contract MyContract { ... }

// ✅
contract MyContract is ZamaEthereumConfig { ... }
```

### ❌ AP-03 — Wrong input type and missing proof

```solidity
// ❌
function deposit(bytes calldata encAmt) external {
    euint64 amt = FHE.asEuint64(encAmt);

// ✅
function deposit(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amt = FHE.fromExternal(encAmt, proof);
```

### ❌ AP-04 — Missing `allowThis` after state write

```solidity
// ❌ — contract locks itself out
_balances[user] = FHE.add(_balances[user], amount);

// ✅
_balances[user] = FHE.add(_balances[user], amount);
FHE.allowThis(_balances[user]);
FHE.allow(_balances[user], user);
```

### ❌ AP-05 — if/else on encrypted value

```solidity
// ❌ — will not compile
if (encBalance > 0) { doSomething(); }

// ✅
ebool positive = FHE.gt(encBalance, FHE.asEuint64(0));
euint64 result = FHE.select(positive, doValue, skipValue);
```

### ❌ AP-06 — Synchronous decrypt (does not exist)

```solidity
// ❌ — these functions do not exist
uint64 v = FHE.decrypt(encBalance);
uint64 v = TFHE.decrypt(encBalance);

// ✅ — use the 3-step async pattern (see §8)
FHE.makePubliclyDecryptable(encBalance);
// ... off-chain: instance.publicDecrypt([handle])
// ... on-chain:  FHE.checkSignatures(handles, clear, proof)
```

### ❌ AP-07 — Wrong order in `checkSignatures`

```solidity
// ❌ — proof is bound to [foo, bar] order — mixing order causes revert
handles[0] = FHE.toBytes32(_encBar);   // wrong order
handles[1] = FHE.toBytes32(_encFoo);
FHE.checkSignatures(handles, abi.encode(clearFoo, clearBar), proof);

// ✅ — order must match what was passed to publicDecrypt off-chain
handles[0] = FHE.toBytes32(_encFoo);
handles[1] = FHE.toBytes32(_encBar);
FHE.checkSignatures(handles, abi.encode(clearFoo, clearBar), proof);
```

### ❌ AP-08 — Encrypted divisor in `FHE.div`

```solidity
// ❌ — encrypted divisor not supported
euint64 result = FHE.div(a, b);  // b is euint64 — compile error

// ✅ — divisor must be a plaintext literal or uint
euint64 result = FHE.div(a, 10);
```

### ❌ AP-09 — Returning `uint` from an encrypted balance

```solidity
// ❌ — can't return or log plaintext from encrypted state
function getBalance() external view returns (uint64) {
    return uint64(_balances[msg.sender]);  // nonsensical cast from handle

// ✅ — return the handle; caller decrypts client-side
function getBalance() external view returns (euint64) {
    return _balances[msg.sender];
}
```

### ❌ AP-10 — Deprecated GatewayCaller / requestDecryption (pre-v0.7)

```solidity
// ❌ — this API was removed in v0.7
import { GatewayCaller } from "@fhevm/solidity/gateway/GatewayCaller.sol";
Gateway.requestDecryption(handles, callback.selector, 0, 0, false);

// ✅ — use FHE.makePubliclyDecryptable + FHE.checkSignatures (see §8)
```

### ❌ AP-11 — Expecting revert on encrypted underflow

```solidity
// ❌ — this test will FAIL because encrypted sub wraps, doesn't revert
await expect(
    contract.connect(alice).transfer(bob.address, handle9999, proof)
).to.be.reverted;

// ✅ — test for the silent failure outcome instead
await contract.connect(alice).transfer(bob.address, handle9999, proof);
const bal = await fhevm.userDecryptEuint(FhevmType.euint64, enc, addr, alice);
expect(bal).to.equal(originalBalance); // unchanged
```

### ❌ AP-12 — Using `FHE.allow` without `allowThis`

```solidity
// ❌ — user can decrypt but contract can't use the value next tx
FHE.allow(_balances[user], user);
// Missing: FHE.allowThis(_balances[user])

// ✅ — always grant both
FHE.allowThis(_balances[user]);
FHE.allow(_balances[user], user);
```

---

## 14. HCU — Homomorphic Computation Units (Gas Estimation)

FHEVM operations consume HCU in addition to EVM gas. HCU costs vary by
operation complexity. Use these relative costs for gas optimisation:

| Operation | Relative HCU Cost |
|---|---|
| `FHE.add`, `FHE.sub` | Low |
| `FHE.mul` | Medium |
| `FHE.eq`, `FHE.lt`, comparison | Medium |
| `FHE.select` | Medium |
| `FHE.div`, `FHE.rem` | High |
| `FHE.randEuintX` | High |
| Wider types (euint256) | Higher than euint32 |

**Optimisation tips:**
- Prefer `euint32` or `euint64` over `euint256` unless you need the range.
- Prefer `allowTransient` over `allow` in helper calls to save storage gas.
- Batch multiple FHE operations into a single transaction where possible.
- Avoid redundant `FHE.asEuintX(constant)` inside loops — hoist to storage.

---

## 15. Deployment Checklist

Before deploying any FHEVM contract:

- [ ] Contract inherits `ZamaEthereumConfig`
- [ ] All encrypted imports from `@fhevm/solidity/lib/FHE.sol`
- [ ] Every function accepting user data uses `externalEuintXX` + `inputProof`
- [ ] Every `FHE.fromExternal()` call present for each external input
- [ ] Every ciphertext state write followed by `FHE.allowThis()`
- [ ] Every ciphertext state write followed by `FHE.allow()` for all consumers
- [ ] No `if (ebool)` anywhere in the contract
- [ ] No `FHE.decrypt()` or `TFHE.decrypt()` anywhere
- [ ] Decryption flows use `makePubliclyDecryptable` + `checkSignatures`
- [ ] `checkSignatures` handle order matches `publicDecrypt` handle order
- [ ] `FHE.isInitialized()` checks before using uninitialised state variables
- [ ] Tests use `fhevm.createEncryptedInput().addXX().encrypt()` pattern
- [ ] Tests use `fhevm.userDecryptEuint()` for assertions, not raw handle comparison

---

## 16. Quick Reference Card

```
IMPORTS
  @fhevm/solidity/lib/FHE.sol          — FHE, euintXX, ebool, eaddress, externalEuintXX
  @fhevm/solidity/config/ZamaConfig.sol — ZamaEthereumConfig

TYPES
  ebool euint8 euint16 euint32 euint64 euint128 euint256 eaddress
  externalEbool externalEuint8..256 externalEaddress  ← input only

OPERATIONS
  add sub mul neg min max           — arithmetic
  div rem                           — plaintext divisor only
  and or xor not shl shr rotl rotr  — bitwise
  eq ne lt le gt ge                 — comparison → ebool
  select(ebool, ifTrue, ifFalse)    — ONLY branching tool
  randEuintX randEbool              — randomness

INPUT
  FHE.fromExternal(externalEuintXX, inputProof) → euintXX

CASTING
  FHE.asEuintX(plaintext or euintY)
  FHE.asEbool(euintX)
  FHE.asEaddress(address)
  FHE.toBytes32(euintX)             — get raw handle

ACL
  FHE.allowThis(c)                  — contract retains access
  FHE.allow(c, addr)                — permanent permission
  FHE.allowTransient(c, addr)       — single-tx permission
  FHE.makePubliclyDecryptable(c)    — anyone can decrypt
  FHE.isSenderAllowed(c)            — check msg.sender
  FHE.isInitialized(c)              — check if set

DECRYPTION (async, off-chain only)
  On-chain:  FHE.makePubliclyDecryptable(handle)
  Off-chain: instance.publicDecrypt([handles]) → {clearValues, abiEncoded, proof}
  On-chain:  FHE.checkSignatures(handles[], abiEncoded, proof)

TESTING
  fhevm.createEncryptedInput(contractAddr, signerAddr).add64(n).encrypt()
  fhevm.userDecryptEuint(FhevmType.euint64, handle, contractAddr, signer)
```

---

*Skill version 1.0.0 — covers FHEVM v0.9 through v0.11*
*Source: https://docs.zama.org/protocol/solidity-guides*
