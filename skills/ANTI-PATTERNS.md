---
name: fhevm-anti-patterns
description: >
  Companion to SKILL.md. A comprehensive catalogue of every known FHEVM
  mistake an AI coding agent will produce when writing confidential smart
  contracts without proper guidance. Read this file alongside SKILL.md.
  Each entry includes: the wrong pattern, why it fails, and the exact fix.
version: "1.0.0"
fhevm-version: "v0.9–v0.11 (latest)"
---

# FHEVM Anti-Patterns — Complete Failure Mode Catalogue

> This file exists because AI agents confidently produce all of the wrong
> patterns below. Every entry is a real hallucination, not a theoretical one.
> When writing FHEVM code, treat every section here as a checklist to run
> before considering any function complete.

---

## How to Use This File

Before finalising any FHEVM code, scan for these categories:

1. **Import & config errors** — AP-01 to AP-04
2. **Input handling errors** — AP-05 to AP-08
3. **ACL errors** — AP-09 to AP-13
4. **Branching errors** — AP-14 to AP-16
5. **Decryption errors** — AP-17 to AP-21
6. **Arithmetic errors** — AP-22 to AP-25
7. **Testing errors** — AP-26 to AP-29
8. **Architecture errors** — AP-30 to AP-33

---

## Category 1 — Import & Configuration Errors

### AP-01 · Wrong library name (`TFHE` instead of `FHE`)

**Severity: CRITICAL — breaks compilation**

The library was renamed from `TFHE` to `FHE` in FHEVM v0.7. Any code using
`TFHE` will fail to compile with the current package.

```solidity
// ❌ WRONG — old library name, does not exist in v0.7+
import { TFHE } from "fhevm/lib/TFHE.sol";
TFHE.add(a, b);
TFHE.asEuint32(x);
TFHE.decrypt(val); // also wrong for a different reason

// ✅ CORRECT
import { FHE } from "@fhevm/solidity/lib/FHE.sol";
FHE.add(a, b);
FHE.asEuint32(x);
```

**Root cause:** AI training data contains pre-v0.7 code examples where the
library was called `TFHE`. The rename happened in July 2025 (v0.7 release).

---

### AP-02 · Wrong package name in import path

**Severity: CRITICAL — breaks compilation**

```solidity
// ❌ ALL of these are wrong package paths
import { FHE } from "fhevm/lib/FHE.sol";             // old package name
import { FHE } from "@zama-ai/fhevm/lib/FHE.sol";    // wrong org scope
import { TFHE } from "@zama-ai/fhevm/lib/TFHE.sol";  // wrong name + scope
import { FHE } from "fhevm-solidity/lib/FHE.sol";    // invented package

// ✅ CORRECT — exact package names as published on npm
import { FHE, euint64, ebool, eaddress,
         externalEuint64, externalEbool,
         externalEaddress } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
```

---

### AP-03 · Missing `ZamaEthereumConfig` inheritance

**Severity: CRITICAL — contract is inoperable**

Without `ZamaEthereumConfig`, the contract is not wired to the coprocessor,
KMS verifier, or ACL. All encrypted operations will fail at runtime.

```solidity
// ❌ WRONG — missing config inheritance
contract ConfidentialToken {
    mapping(address => euint64) private _balances;
    // This contract cannot do anything with FHE — not connected to coprocessor
}

// ✅ CORRECT
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract ConfidentialToken is ZamaEthereumConfig {
    mapping(address => euint64) private _balances;
    // Now connected to coprocessor, KMS, and ACL
}
```

---

### AP-04 · Using deprecated `SepoliaConfig` (removed in v0.9)

**Severity: HIGH — breaks v0.9+ deployments**

`SepoliaConfig` was removed in FHEVM v0.9 and replaced by the unified
`ZamaEthereumConfig` which auto-detects the chain via `block.chainid`.

```solidity
// ❌ WRONG — SepoliaConfig no longer exists
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
contract MyContract is SepoliaConfig { ... }

// ✅ CORRECT
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
contract MyContract is ZamaEthereumConfig { ... }
```

---

## Category 2 — Input Handling Errors

### AP-05 · Missing `externalEuintXX` type — using raw `bytes` instead

**Severity: CRITICAL — ZK proof never validated**

AI agents routinely replace the proper external type with raw `bytes`. This
means the ZK proof is never tied to a specific input slot, making the
function insecure and likely to revert or silently accept invalid inputs.

```solidity
// ❌ WRONG — raw bytes, no ZK validation possible
function transfer(address to, bytes calldata encAmount) external {
    euint64 amount = FHE.asEuint64(encAmount); // asEuint64 does not take bytes

// ❌ ALSO WRONG — uint256 is not an encrypted handle
function deposit(uint256 encryptedHandle, bytes calldata proof) external {
    euint64 amount = FHE.fromExternal(encryptedHandle, proof); // type mismatch

// ✅ CORRECT — use the typed external handle
function transfer(
    address         to,
    externalEuint64 encAmount,  // typed handle referencing a slot in the proof
    bytes calldata  inputProof  // ZK proof bundle for all inputs in this call
) external {
    euint64 amount = FHE.fromExternal(encAmount, inputProof);
```

---

### AP-06 · Missing `inputProof` parameter entirely

**Severity: CRITICAL — no ZK validation, replay attacks possible**

```solidity
// ❌ WRONG — no proof parameter means no validation
function bid(externalEuint64 encBid) external {
    euint64 bid = FHE.fromExternal(encBid, ???); // compilation error

// ✅ CORRECT — inputProof is always required alongside any externalEuintXX
function bid(externalEuint64 encBid, bytes calldata inputProof) external {
    euint64 bid = FHE.fromExternal(encBid, inputProof);
```

---

### AP-07 · Using `FHE.asEuintXX` to convert external inputs

**Severity: HIGH — skips ZK proof validation**

`FHE.asEuintXX` is for converting plaintext constants to encrypted types.
It is NOT for validating user-supplied ciphertexts. Using it on external
inputs bypasses the Zero-Knowledge Proof check entirely.

```solidity
// ❌ WRONG — asEuint64 does not validate a ZK proof
function deposit(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount = FHE.asEuint64(encAmt); // wrong function, proof ignored

// ✅ CORRECT — fromExternal validates ZK proof AND converts
function deposit(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount = FHE.fromExternal(encAmt, proof); // validates + converts
```

| Function | Use case |
|---|---|
| `FHE.asEuint64(42)` | Wrap a plaintext literal/constant |
| `FHE.asEuint64(someEuint32)` | Cast between encrypted types |
| `FHE.fromExternal(handle, proof)` | Validate + convert user-supplied input |

---

### AP-08 · Reusing one proof for inputs from different transactions

**Severity: HIGH — proof will be rejected**

Each `inputProof` is cryptographically bound to a specific `(contractAddress,
userAddress)` pair and a specific set of values encrypted together in one
bundle. You cannot mix handles across bundles or reuse proofs.

```typescript
// ❌ WRONG — reusing a proof from a different context
const enc1 = await fhevm.createEncryptedInput(contractA, alice.address)
    .add64(100n).encrypt();

// Trying to use enc1.inputProof for a different contract call — will revert
await contractB.connect(alice).deposit(enc1.handles[0], enc1.inputProof);

// ✅ CORRECT — always create a fresh input bundle for each call
const enc = await fhevm.createEncryptedInput(contractB, alice.address)
    .add64(100n).encrypt();
await contractB.connect(alice).deposit(enc.handles[0], enc.inputProof);
```

---

## Category 3 — ACL (Access Control List) Errors

### AP-09 · Missing `FHE.allowThis` after ciphertext write

**Severity: CRITICAL — contract permanently loses access to its own state**

This is the most common silent bug in FHEVM. After any ciphertext mutation,
the contract must re-grant itself access, or it cannot use that value in any
future transaction.

```solidity
// ❌ WRONG — contract loses access after first transaction
function increment(externalEuint32 encVal, bytes calldata proof) external {
    euint32 val = FHE.fromExternal(encVal, proof);
    _counter = FHE.add(_counter, val);
    // Missing: FHE.allowThis(_counter)
    // Next call to use _counter will silently fail or revert
}

// ✅ CORRECT — always call allowThis after writing to a state ciphertext
function increment(externalEuint32 encVal, bytes calldata proof) external {
    euint32 val = FHE.fromExternal(encVal, proof);
    _counter = FHE.add(_counter, val);
    FHE.allowThis(_counter);       // contract retains access next tx
    FHE.allow(_counter, msg.sender); // caller can decrypt their value
}
```

---

### AP-10 · Missing `FHE.allow` for the user who needs to decrypt

**Severity: HIGH — user can never read their own data**

Even if `allowThis` is present, users cannot decrypt their own data unless
`FHE.allow(ciphertext, userAddress)` has been called for them.

```solidity
// ❌ WRONG — alice deposited but can never see her balance
function deposit(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount = FHE.fromExternal(encAmt, proof);
    _balances[msg.sender] = FHE.add(_balances[msg.sender], amount);
    FHE.allowThis(_balances[msg.sender]); // contract ok
    // Missing: FHE.allow(_balances[msg.sender], msg.sender)
    // Alice calls balanceOf → gets a handle → tries to decrypt → DENIED

// ✅ CORRECT
    FHE.allowThis(_balances[msg.sender]);
    FHE.allow(_balances[msg.sender], msg.sender); // alice can decrypt
```

---

### AP-11 · Missing ACL grant for the token recipient in transfers

**Severity: HIGH — recipient can never see their received balance**

```solidity
// ❌ WRONG — bob receives tokens but cannot decrypt his new balance
_balances[to] = FHE.add(_balances[to], amount);
FHE.allowThis(_balances[to]);
// Missing: FHE.allow(_balances[to], to)

// ✅ CORRECT
_balances[to] = FHE.add(_balances[to], amount);
FHE.allowThis(_balances[to]);
FHE.allow(_balances[to], to); // recipient can decrypt their balance
```

---

### AP-12 · ACL not updated on the allowance in `transferFrom`

**Severity: HIGH — spender loses ability to make future transfers**

```solidity
// ❌ WRONG — after spending, the spender can't use remaining allowance
_allowances[owner][spender] = FHE.sub(_allowances[owner][spender], amount);
// Missing: FHE.allowThis and FHE.allow grants on the updated allowance

// ✅ CORRECT
_allowances[owner][spender] = FHE.sub(_allowances[owner][spender], amount);
FHE.allowThis(_allowances[owner][spender]);
FHE.allow(_allowances[owner][spender], spender); // spender retains access
FHE.allow(_allowances[owner][spender], owner);   // owner can also check
```

---

### AP-13 · Using `allowTransient` where persistent access is needed

**Severity: MEDIUM — access lost after transaction ends**

`FHE.allowTransient` is gas-efficient but expires when the transaction ends.
Use it only for handles passed to helper contracts within the same tx.

```solidity
// ❌ WRONG — balance stored in state but only transient permission granted
_balances[user] = FHE.add(_balances[user], amount);
FHE.allowTransient(_balances[user], user); // expires! user can't read next tx

// ✅ CORRECT — persistent for state variables
FHE.allowThis(_balances[user]);    // persistent, cross-tx
FHE.allow(_balances[user], user);  // persistent, cross-tx

// ✅ allowTransient is fine for inter-contract calls within same tx
function callHelper(euint64 val, address helper) internal {
    FHE.allowTransient(val, helper); // expires at end of this tx — correct use
    IHelper(helper).process(val);
}
```

---

## Category 4 — Branching Errors

### AP-14 · Using `if` on an encrypted value

**Severity: CRITICAL — will not compile**

`euint`, `ebool`, and `eaddress` types are ciphertext handles. They cannot
be used as conditions in Solidity control flow. The compiler will reject this.

```solidity
// ❌ ALL of these will not compile
if (encryptedBalance > 0) { ... }
if (encryptedFlag) { ... }
require(encryptedBalance > minAmount, "Too low");
assert(encryptedValue != FHE.asEuint64(0));

// ✅ CORRECT — use FHE.select for all branching on encrypted values
ebool  isPositive = FHE.gt(encryptedBalance, FHE.asEuint64(0));
euint64 safeValue = FHE.select(isPositive, encryptedBalance, FHE.asEuint64(0));
```

---

### AP-15 · Trying to use `ebool` as `bool`

**Severity: CRITICAL — type error, will not compile**

`ebool` is an encrypted boolean handle — it is not a Solidity `bool`. You
cannot assign it to a `bool`, return it as `bool`, or use it in boolean
expressions.

```solidity
// ❌ WRONG
bool isEligible = FHE.gt(userScore, threshold); // ebool ≠ bool, type error
return FHE.eq(a, b) && someOtherBool;           // can't mix ebool and bool

// ✅ CORRECT — keep everything in the encrypted domain
ebool isEligible = FHE.gt(userScore, threshold);
euint64 result   = FHE.select(isEligible, rewardAmount, FHE.asEuint64(0));
FHE.allowThis(result);
```

---

### AP-16 · Forgetting to call `allowThis` after `FHE.select`

**Severity: HIGH — new ciphertext produced by select has no ACL grants**

Every `FHE.select` call produces a **new** ciphertext handle. The old ACL
grants on the input handles do NOT transfer to the output handle.

```solidity
// ❌ WRONG — result has no ACL grants, contract loses access immediately
euint64 highestBid = FHE.select(isHigher, newBid, _highestBid);
// No FHE.allowThis → next transaction cannot read highestBid

// ✅ CORRECT
euint64 highestBid = FHE.select(isHigher, newBid, _highestBid);
FHE.allowThis(highestBid); // new handle needs its own grant
_highestBid = highestBid;
```

---

## Category 5 — Decryption Errors

### AP-17 · Calling non-existent `FHE.decrypt()` / `TFHE.decrypt()`

**Severity: CRITICAL — function does not exist, breaks compilation**

There is no on-chain synchronous decryption in FHEVM. This function does not
exist and never will — it would break the entire FHE security model.

```solidity
// ❌ NONE of these exist — all are hallucinated
uint64 v = FHE.decrypt(encBalance);
uint64 v = TFHE.decrypt(encBalance);
uint64 v = encBalance.decrypt();
uint64 v = FHE.decryptEuint64(encBalance);

// ✅ CORRECT — decryption is always async and off-chain
// See the 3-step pattern in SKILL.md §8
FHE.makePubliclyDecryptable(encBalance);
// → off-chain: instance.publicDecrypt([handle])
// → on-chain:  FHE.checkSignatures(handles, abiEncoded, proof)
```

---

### AP-18 · Using the deprecated Oracle / `requestDecryption` (pre-v0.9)

**Severity: CRITICAL — removed API, breaks compilation in v0.9+**

The Oracle-based decryption model was deprecated in v0.8 and fully removed
in v0.9. Any code using `GatewayCaller`, `requestDecryption`, or
`verifySignatures` via the old pattern must be rewritten.

```solidity
// ❌ REMOVED — will not compile in v0.9+
import { GatewayCaller } from "@fhevm/solidity/gateway/GatewayCaller.sol";

contract MyContract is GatewayCaller {
    function requestReveal() external {
        uint256[] memory cts = new uint256[](1);
        cts[0] = Gateway.toUint256(encryptedValue);
        Gateway.requestDecryption(cts, this.callback.selector, 0, 0, false);
    }
    function callback(uint256 requestId, uint64 clearValue) external {
        // Old callback pattern — fully removed
    }
}

// ✅ CORRECT v0.9+ pattern (see SKILL.md §8 for full detail)
function requestReveal() external {
    FHE.makePubliclyDecryptable(encryptedValue);
    emit RevealRequested(encryptedValue);
}

function confirmReveal(uint64 clearValue, bytes memory proof) external {
    bytes32[] memory handles = new bytes32[](1);
    handles[0] = FHE.toBytes32(encryptedValue);
    FHE.checkSignatures(handles, abi.encode(clearValue), proof);
    _processResult(clearValue);
}
```

---

### AP-19 · Wrong handle order in `FHE.checkSignatures`

**Severity: CRITICAL — transaction reverts with invalid proof**

The decryption proof is cryptographically bound to the **exact order** of
handles passed to `publicDecrypt` off-chain. If `checkSignatures` uses a
different order, proof verification fails and the transaction reverts.

```solidity
// Off-chain, alice calls: instance.publicDecrypt([fooHandle, barHandle])
// The proof is bound to [foo, bar] ORDER

// ❌ WRONG — reversed order causes proof mismatch → revert
bytes32[] memory handles = new bytes32[](2);
handles[0] = FHE.toBytes32(_encryptedBar); // swapped!
handles[1] = FHE.toBytes32(_encryptedFoo); // swapped!
bytes memory abiClear = abi.encode(clearFoo, clearBar); // also wrong order
FHE.checkSignatures(handles, abiClear, proof); // REVERTS

// ✅ CORRECT — order matches what was passed to publicDecrypt off-chain
handles[0] = FHE.toBytes32(_encryptedFoo); // same order as publicDecrypt
handles[1] = FHE.toBytes32(_encryptedBar);
bytes memory abiClear = abi.encode(clearFoo, clearBar); // same order
FHE.checkSignatures(handles, abiClear, proof); // succeeds
```

---

### AP-20 · Missing replay protection in decryption callbacks

**Severity: HIGH — the same proof can be submitted multiple times**

After verifying a decryption proof, the contract must mark it as consumed
before executing external calls or transfers (checks-effects-interactions).

```solidity
// ❌ WRONG — no replay protection, no CEI pattern
function finalize(uint64 clearWinner, bytes memory proof) external {
    bytes32[] memory handles = new bytes32[](1);
    handles[0] = FHE.toBytes32(_encryptedWinner);
    FHE.checkSignatures(handles, abi.encode(clearWinner), proof);
    payable(clearWinner).transfer(prizeAmount); // called before state update
    // _finalized never set — can be called again with same proof!

// ✅ CORRECT — invalidate record BEFORE external interaction
function finalize(uint64 clearWinner, bytes memory proof) external {
    require(!_finalized, "Already finalized");
    bytes32[] memory handles = new bytes32[](1);
    handles[0] = FHE.toBytes32(_encryptedWinner);
    FHE.checkSignatures(handles, abi.encode(clearWinner), proof);
    _finalized = true;                           // state updated first
    payable(clearWinner).transfer(prizeAmount);  // then external call
}
```

---

### AP-21 · Returning plaintext from a view of encrypted state

**Severity: HIGH — impossible cast, corrupt return value**

Encrypted state variables hold 32-byte handles, not the underlying values.
Casting or returning them as `uint` gives a meaningless number.

```solidity
// ❌ WRONG — uint64(euint64) returns the handle interpreted as uint, not the value
function getBalance(address user) external view returns (uint64) {
    return uint64(euint64.unwrap(_balances[user])); // nonsense number

// ✅ CORRECT — return the handle; caller decrypts client-side via SDK
function getBalance(address user) external view returns (euint64) {
    return _balances[user];
}
// Caller then uses: instance.reencrypt(handle, ...) to get their plaintext
```

---

## Category 6 — Arithmetic Errors

### AP-22 · Using an encrypted divisor with `FHE.div` / `FHE.rem`

**Severity: CRITICAL — runtime panic**

Division and remainder only support plaintext (non-encrypted) divisors.
Passing an encrypted value as the divisor causes a runtime panic.

```solidity
// ❌ WRONG — encrypted divisor causes panic
euint64 result = FHE.div(totalFunds, numParticipants); // numParticipants is euint64
euint64 rem    = FHE.rem(value, encryptedModulus);     // panic

// ✅ CORRECT — divisor must be a plaintext value
euint64 result = FHE.div(totalFunds, 10);         // literal plaintext
euint64 rem    = FHE.rem(value, uint64(someVar)); // plaintext uint
```

---

### AP-23 · Assuming `FHE.sub` reverts on underflow

**Severity: HIGH — silent wrap-around corrupts state silently**

FHE arithmetic wraps on overflow/underflow (like `unchecked` Solidity math).
There is no revert. This is by design — revealing an underflow would leak
information about the encrypted operands.

```solidity
// ❌ WRONG — assumes revert on insufficient balance
function withdraw(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount = FHE.fromExternal(encAmt, proof);
    _balances[msg.sender] = FHE.sub(_balances[msg.sender], amount);
    // If amount > balance, result WRAPS to a huge number — no revert!

// ✅ CORRECT — guard with FHE.select to produce a safe no-op
function withdraw(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount    = FHE.fromExternal(encAmt, proof);
    ebool   canWithdraw = FHE.ge(_balances[msg.sender], amount);
    euint64 safeAmount  = FHE.select(canWithdraw, amount, FHE.asEuint64(0));

    _balances[msg.sender] = FHE.sub(_balances[msg.sender], safeAmount);
    FHE.allowThis(_balances[msg.sender]);
    FHE.allow(_balances[msg.sender], msg.sender);
}
```

---

### AP-24 · Not guarding against overflow in `FHE.add` / `FHE.mul`

**Severity: HIGH — silent overflow corrupts token supplies**

Just as underflow wraps, overflow wraps too. Minting or adding without
overflow protection can silently reduce a total supply to near-zero.

```solidity
// ❌ WRONG — totalSupply can silently overflow to 0
function mint(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount = FHE.fromExternal(encAmt, proof);
    _totalSupply = FHE.add(_totalSupply, amount);  // can wrap to 0

// ✅ CORRECT — detect overflow and no-op if it would occur
function mint(externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount      = FHE.fromExternal(encAmt, proof);
    euint64 newSupply   = FHE.add(_totalSupply, amount);
    ebool   isOverflow  = FHE.lt(newSupply, _totalSupply); // wrap check

    _totalSupply             = FHE.select(isOverflow, _totalSupply, newSupply);
    _balances[msg.sender]    = FHE.select(
        isOverflow,
        _balances[msg.sender],
        FHE.add(_balances[msg.sender], amount)
    );
    FHE.allowThis(_totalSupply);
    FHE.allowThis(_balances[msg.sender]);
    FHE.allow(_balances[msg.sender], msg.sender);
}
```

---

### AP-25 · Using oversized types unnecessarily

**Severity: MEDIUM — wastes gas and HCU**

FHE operations on wider types consume more HCU. Use the smallest type that
fits the domain of the value.

```solidity
// ❌ WRONG — euint256 for a value that will never exceed 255
euint256 userAge        = FHE.asEuint256(25);
euint256 percentage     = FHE.asEuint256(75);
euint128 smallCounter   = FHE.asEuint128(0);

// ✅ CORRECT — right-size your types
euint8  userAge        = FHE.asEuint8(25);   // 0-255 fits euint8
euint8  percentage     = FHE.asEuint8(75);   // 0-100 fits euint8
euint32 smallCounter   = FHE.asEuint32(0);   // typical counter

// Also: prefer scalar operands over encrypted constants for gas savings
euint64 result = FHE.add(x, FHE.asEuint64(42)); // ❌ converts 42 to cipher
euint64 result = FHE.add(x, 42);                 // ✅ scalar — cheaper
```

---

## Category 7 — Testing Errors

### AP-26 · Sending plaintext to an encrypted function in tests

**Severity: HIGH — test sends wrong data type, tx reverts or corrupts**

```typescript
// ❌ WRONG — sending plaintext amount to a function expecting encrypted input
await contract.connect(alice).transfer(bob.address, 100, "0x00");
await contract.connect(alice).deposit(500n);

// ✅ CORRECT — always encrypt before sending
const enc = await fhevm
    .createEncryptedInput(contractAddress, alice.address)
    .add64(100n)
    .encrypt();

await contract.connect(alice).transfer(
    bob.address,
    enc.handles[0],   // externalEuint64 handle
    enc.inputProof    // ZK proof
);
```

---

### AP-27 · Comparing encrypted handles directly in test assertions

**Severity: HIGH — test always passes or always fails for wrong reason**

Encrypted state returns a `bytes32` handle, not the underlying value. Two
different encryptions of the same number produce different handles.

```typescript
// ❌ WRONG — comparing a bytes32 handle to a plain number
const balance = await contract.balanceOf(alice.address);
expect(balance).to.equal(1000n); // balance is bytes32, not 1000n → always fails

// ❌ ALSO WRONG — comparing two handles (different ciphertexts of same value)
const bal1 = await contract.balanceOf(alice.address);
const bal2 = await contract.balanceOf(alice.address);
expect(bal1).to.equal(bal2); // may differ even for same underlying value

// ✅ CORRECT — decrypt first, then compare plaintext
const encBal = await contract.balanceOf(alice.address);
const clearBal = await fhevm.userDecryptEuint(
    FhevmType.euint64,
    encBal,
    contractAddress,
    alice              // must be ACL-permitted for this handle
);
expect(clearBal).to.equal(1000n); // comparing plaintext → correct
```

---

### AP-28 · Not importing `fhevm` from `"hardhat"` in tests

**Severity: HIGH — fhevm object undefined, all helper calls fail**

```typescript
// ❌ WRONG — fhevm not imported, all fhevm.* calls throw
import { ethers } from "hardhat";
// fhevm.createEncryptedInput(...) → ReferenceError: fhevm is not defined

// ✅ CORRECT
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
```

---

### AP-29 · Expecting a revert on failed encrypted operations

**Severity: MEDIUM — test logic is wrong, masks silent failures**

Because FHE arithmetic wraps and FHE conditions silently select a no-op
result, most "invalid" encrypted operations do NOT revert. Tests that
`expect(...).to.be.reverted` on these will fail.

```typescript
// ❌ WRONG — encrypted overflow does not revert
const enc = await fhevm
    .createEncryptedInput(contractAddress, alice.address)
    .add64(99999999n) // far exceeds alice's balance of 100
    .encrypt();

await expect(
    contract.connect(alice).transfer(bob.address, enc.handles[0], enc.inputProof)
).to.be.reverted; // WRONG — this does NOT revert

// ✅ CORRECT — test for the silent no-op outcome
await contract.connect(alice).transfer(bob.address, enc.handles[0], enc.inputProof);
const encAliceBal = await contract.balanceOf(alice.address);
const clearAliceBal = await fhevm.userDecryptEuint(
    FhevmType.euint64, encAliceBal, contractAddress, alice
);
expect(clearAliceBal).to.equal(100n); // balance unchanged (silent no-op)
```

---

## Category 8 — Architecture Errors

### AP-30 · Storing `externalEuintXX` as a state variable

**Severity: HIGH — semantic error, stores unvalidated handle**

`externalEuintXX` is a parameter type only — it exists to carry an unvalidated
handle from the user. It must be immediately converted with `FHE.fromExternal`.
Never store it directly.

```solidity
// ❌ WRONG — storing an unvalidated external handle as state
mapping(address => externalEuint64) private _bids; // semantic error

// ✅ CORRECT — validate immediately, store the internal type
mapping(address => euint64) private _bids;

function placeBid(externalEuint64 encBid, bytes calldata proof) external {
    _bids[msg.sender] = FHE.fromExternal(encBid, proof); // validate + convert
    FHE.allowThis(_bids[msg.sender]);
    FHE.allow(_bids[msg.sender], msg.sender);
}
```

---

### AP-31 · Emitting encrypted values in events

**Severity: MEDIUM — handle is public, but provides no useful information**

Emitting a ciphertext handle in an event is not inherently dangerous (the
handle reveals nothing about the value), but is often misleading — listeners
cannot use the emitted handle to read the value without ACL permission.
Never emit values as if they were readable by anyone.

```solidity
// ❌ MISLEADING — implies the value is readable from the event
event Transfer(address indexed from, address indexed to, euint64 amount);
emit Transfer(from, to, _amount); // amount is opaque to event listeners

// ✅ CORRECT — emit only non-sensitive metadata; keep amounts private
event Transfer(address indexed from, address indexed to);
emit Transfer(from, to);
// Users check their own balance by calling balanceOf and decrypting client-side
```

---

### AP-32 · Trying to loop and compare encrypted values

**Severity: HIGH — logical impossibility, cannot find a plaintext max**

A common attempt in auction or game contracts is to loop over participants
and find the highest encrypted value. This is impossible — you cannot branch
on encrypted comparisons inside a loop to extract a winner.

```solidity
// ❌ IMPOSSIBLE — cannot loop to find encrypted maximum
function endAuction() external {
    address winner;
    euint64 highestBid;
    for (uint i = 0; i < bidders.length; i++) {
        if (_bids[bidders[i]] > highestBid) { // illegal: ebool, not bool
            highestBid = _bids[bidders[i]];
            winner = bidders[i]; // can't assign conditionally on ebool
        }
    }
}

// ✅ CORRECT — use rolling max with FHE.select during the bid phase
function bid(externalEuint64 encBid, bytes calldata proof) external {
    euint64  newBid    = FHE.fromExternal(encBid, proof);
    ebool    isHigher  = FHE.lt(_highestBid, newBid);
    _highestBid    = FHE.select(isHigher, newBid, _highestBid);
    _highestBidder = FHE.select(isHigher, FHE.asEaddress(msg.sender), _highestBidder);
    FHE.allowThis(_highestBid);
    FHE.allowThis(_highestBidder);
}
// Reveal winner later via async decryption (see SKILL.md §8 and §12)
```

---

### AP-33 · Not checking `FHE.isInitialized` before using stored ciphertexts

**Severity: MEDIUM — operating on zero-handle causes unexpected behaviour**

A freshly declared `euint64` state variable is initialised to `bytes32(0)` —
an uninitialised handle. Using it in FHE operations produces undefined
results. Always check initialisation before use.

```solidity
// ❌ WRONG — _balance may be uninitialised on first call
function transfer(address to, externalEuint64 encAmt, bytes calldata proof) external {
    euint64 amount = FHE.fromExternal(encAmt, proof);
    _balances[to] = FHE.add(_balances[to], amount); // _balances[to] may be bytes32(0)

// ✅ CORRECT — check initialisation, assign directly on first use
    _balances[to] = FHE.isInitialized(_balances[to])
        ? FHE.add(_balances[to], amount)
        : amount; // first deposit: just assign directly
    FHE.allowThis(_balances[to]);
    FHE.allow(_balances[to], to);
```

---

## Summary — Pre-Submit Checklist

Run this checklist on every FHEVM contract before committing:

**Imports & Config**
- [ ] Library is `FHE` not `TFHE`
- [ ] Import path is `@fhevm/solidity/lib/FHE.sol`
- [ ] Contract inherits `ZamaEthereumConfig`
- [ ] No reference to `SepoliaConfig`, `GatewayCaller`, `requestDecryption`

**Input Handling**
- [ ] Every user-supplied input uses `externalEuintXX` + `bytes calldata inputProof`
- [ ] Every input converted with `FHE.fromExternal(handle, inputProof)`
- [ ] No raw `bytes` or `uint256` used as encrypted inputs
- [ ] No `FHE.asEuintXX` used on user-supplied data

**ACL**
- [ ] Every ciphertext state write followed by `FHE.allowThis`
- [ ] Every user-readable ciphertext has `FHE.allow(cipher, userAddress)`
- [ ] Every `FHE.select` result has its own `FHE.allowThis`
- [ ] Recipients in transfers have `FHE.allow` called for their balance
- [ ] `FHE.allowTransient` used only for intra-transaction helper calls

**Branching**
- [ ] No `if (ebool)` or `if (euint > x)` anywhere
- [ ] No `require` / `assert` on encrypted values
- [ ] All branching uses `FHE.select(ebool, ifTrue, ifFalse)`

**Decryption**
- [ ] No `FHE.decrypt` or `TFHE.decrypt` anywhere
- [ ] Decryption uses `makePubliclyDecryptable` → off-chain → `checkSignatures`
- [ ] Handle order in `checkSignatures` matches `publicDecrypt` call order
- [ ] Replay protection present before any external call in finalize functions

**Arithmetic**
- [ ] `FHE.div` / `FHE.rem` only use plaintext divisors
- [ ] Underflow guarded with `FHE.select` where semantically important
- [ ] Overflow guarded for cumulative values (totalSupply, etc.)
- [ ] Types right-sized to domain (`euint8` for 0–255, etc.)

**Testing**
- [ ] Tests import `fhevm` from `"hardhat"` and `FhevmType` from plugin
- [ ] Inputs encrypted with `fhevm.createEncryptedInput(...).addXX(n).encrypt()`
- [ ] Assertions decrypt with `fhevm.userDecryptEuint(FhevmType.euintXX, ...)`
- [ ] No `expect(handle).to.equal(plainNumber)` comparisons
- [ ] No `expect(...).to.be.reverted` on encrypted arithmetic failures

---

*Anti-patterns version 1.0.0 — covers FHEVM v0.9 through v0.11*
*Companion to SKILL.md — read both files together*
