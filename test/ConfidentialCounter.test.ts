import { ethers, fhevm }        from "hardhat";
import { FhevmType }            from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner }  from "@nomicfoundation/hardhat-ethers/signers";
import { expect }               from "chai";
import { encryptUint32, decryptUint32 } from "./helpers";

// ── Types ─────────────────────────────────────────────────────────────────
type Signers = {
  deployer: HardhatEthersSigner;
  alice:    HardhatEthersSigner;
  bob:      HardhatEthersSigner;
};

// ── Fixture ───────────────────────────────────────────────────────────────
async function deployFixture() {
  const factory  = await ethers.getContractFactory("ConfidentialCounter");
  const contract = await factory.deploy();
  await contract.waitForDeployment();
  const contractAddr = await contract.getAddress();
  return { contract, contractAddr };
}

// ── Tests ─────────────────────────────────────────────────────────────────
describe("ConfidentialCounter", function () {
  let signers:      Signers;
  let contract:     any;
  let contractAddr: string;

  before(async function () {
    const all = await ethers.getSigners();
    signers   = { deployer: all[0], alice: all[1], bob: all[2] };
  });

  beforeEach(async function () {
    ({ contract, contractAddr } = await deployFixture());
  });

  // ── Initialisation ────────────────────────────────────────────────────
  it("returns ZeroHash for uninitialised count", async function () {
    const handle = await contract.getCount();
    expect(handle).to.equal(ethers.ZeroHash);
  });

  // ── Increment ─────────────────────────────────────────────────────────
  it("increments by encrypted value", async function () {
    const { handle, proof } = await encryptUint32(contractAddr, signers.alice, 5);
    await contract.connect(signers.alice).increment(handle, proof);

    const encCount  = await contract.getCount();
    const clearCount = await decryptUint32(encCount, contractAddr, signers.alice);
    expect(clearCount).to.equal(5n);
  });

  it("accumulates multiple increments", async function () {
    for (const val of [3, 7, 10]) {
      const { handle, proof } = await encryptUint32(contractAddr, signers.alice, val);
      await contract.connect(signers.alice).increment(handle, proof);
    }
    const enc   = await contract.getCount();
    const clear = await decryptUint32(enc, contractAddr, signers.alice);
    expect(clear).to.equal(20n);
  });

  it("handle is non-zero after first increment", async function () {
    const { handle, proof } = await encryptUint32(contractAddr, signers.alice, 1);
    await contract.connect(signers.alice).increment(handle, proof);
    const encCount = await contract.getCount();
    expect(encCount).to.not.equal(ethers.ZeroHash);
  });

  // ── Decrement ─────────────────────────────────────────────────────────
  it("decrements correctly after increment", async function () {
    // Increment to 10
    const inc = await encryptUint32(contractAddr, signers.alice, 10);
    await contract.connect(signers.alice).increment(inc.handle, inc.proof);

    // Decrement by 3
    const dec = await encryptUint32(contractAddr, signers.alice, 3);
    await contract.connect(signers.alice).decrement(dec.handle, dec.proof);

    const enc   = await contract.getCount();
    const clear = await decryptUint32(enc, contractAddr, signers.alice);
    expect(clear).to.equal(7n);
  });

  it("reverts decrement on uninitialised counter", async function () {
    const { handle, proof } = await encryptUint32(contractAddr, signers.alice, 1);
    await expect(
      contract.connect(signers.alice).decrement(handle, proof)
    ).to.be.revertedWith("Counter: not yet initialised");
  });

  // ── ACL ───────────────────────────────────────────────────────────────
  it("bob cannot decrypt alice's count", async function () {
    const { handle, proof } = await encryptUint32(contractAddr, signers.alice, 42);
    await contract.connect(signers.alice).increment(handle, proof);

    const encCount = await contract.getCount();
    // Bob has no ACL access — decryption should be rejected
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint32, encCount, contractAddr, signers.bob)
    ).to.be.rejected;
  });

  // ── Events ────────────────────────────────────────────────────────────
  it("emits Incremented event", async function () {
    const { handle, proof } = await encryptUint32(contractAddr, signers.alice, 1);
    await expect(contract.connect(signers.alice).increment(handle, proof))
      .to.emit(contract, "Incremented")
      .withArgs(signers.alice.address);
  });
});
