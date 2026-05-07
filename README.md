# FHEVM Demo Project

A production-ready demo of confidential smart contracts using [Zama's FHEVM](https://docs.zama.org/protocol).
Built as the companion project to the FHEVM skill files for AI coding agents.

## What's Inside

| File | Description |
|---|---|
| `contracts/ConfidentialCounter.sol` | Simplest FHEVM contract — encrypted counter |
| `contracts/ConfidentialERC20.sol` | Full confidential token with encrypted balances |
| `contracts/BlindAuction.sol` | Sealed-bid auction with async winner reveal |
| `test/ConfidentialCounter.test.ts` | Counter test suite |
| `test/ConfidentialERC20.test.ts` | Token test suite (mint, transfer, approve, privacy) |
| `test/BlindAuction.test.ts` | Auction test suite (rolling max, reveal flow) |
| `test/helpers.ts` | Reusable encrypt/decrypt test utilities |
| `scripts/deploy.ts` | Deploy all three contracts |
| `skills/SKILL.md` | AI agent skill — complete FHEVM reference |
| `skills/ANTI-PATTERNS.md` | 33 FHEVM failure modes with fixes |
| `skills/TESTING.md` | Complete testing guide with HCU budgeting |

## Quick Start

### 1. Install

```bash
npm install --legacy-peer-deps
```

### 2. Run tests (mock mode — fast, no real FHE)

```bash
npm test
```

### 3. Run on local persistent node

```bash
# Terminal 1
npm run node

# Terminal 2
npm run test:local
```

### 4. Deploy to Sepolia (real FHE)

```bash
cp .env.example .env
# Fill in SEPOLIA_RPC_URL and PRIVATE_KEY

npm run deploy:sepolia
```

## Key FHEVM Concepts Demonstrated

### Encrypted Types
```solidity
euint64 private _balance;   // encrypted uint64
ebool   private _flag;      // encrypted boolean
eaddress private _winner;   // encrypted address
```

### Input Proof Pattern (every user input)
```solidity
function deposit(
    externalEuint64 encAmount,  // encrypted handle
    bytes calldata  inputProof  // ZK proof
) external {
    euint64 amount = FHE.fromExternal(encAmount, inputProof);
    // ... use amount
}
```

### ACL — mandatory after every write
```solidity
_balances[user] = FHE.add(_balances[user], amount);
FHE.allowThis(_balances[user]);      // contract retains access
FHE.allow(_balances[user], user);    // user can decrypt
```

### Branching — FHE.select only
```solidity
// ❌ ILLEGAL: if (encryptedValue > 0) { ... }
// ✅ CORRECT:
ebool  condition = FHE.gt(encryptedValue, FHE.asEuint64(0));
euint64 result   = FHE.select(condition, valueIfTrue, valueIfFalse);
```

### Decryption — always async, always off-chain
```solidity
// Step 1: mark as decryptable on-chain
FHE.makePubliclyDecryptable(encryptedResult);

// Step 2: off-chain — client calls relayer SDK
// const result = await instance.publicDecrypt([handle]);

// Step 3: submit proof back on-chain
FHE.checkSignatures(handles, abiEncoded, proof);
```

## Runtime Modes

| Mode | Command | Encryption | Use When |
|---|---|---|---|
| Hardhat (default) | `npm test` | Mock | Unit tests, CI |
| Hardhat Node | `npm run test:local` | Mock | Frontend integration |
| Sepolia | `npm run test:sepolia` | Real FHE | Final validation |

## Skill Files

The `skills/` directory contains three AI agent skill files that teach
AI coding assistants to write correct FHEVM code:

- **SKILL.md** — complete API reference, patterns, and examples
- **ANTI-PATTERNS.md** — 33 documented failure modes with exact fixes
- **TESTING.md** — full testing guide including HCU budget management

Load these into Claude Code, Cursor, or Windsurf before asking the agent
to write any FHEVM contract.

## Resources

- [Zama Protocol Docs](https://docs.zama.org/protocol)
- [FHEVM GitHub](https://github.com/zama-ai/fhevm)
- [Hardhat Plugin](https://www.npmjs.com/package/@fhevm/hardhat-plugin)
- [Relayer SDK](https://www.npmjs.com/package/@zama-fhe/relayer-sdk)
