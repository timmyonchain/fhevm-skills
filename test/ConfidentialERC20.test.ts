import { ethers, fhevm }        from "hardhat";
import { FhevmType }            from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner }  from "@nomicfoundation/hardhat-ethers/signers";
import { expect }               from "chai";
import "@nomicfoundation/hardhat-chai-matchers";
import { encryptUint64, decryptUint64 } from "./helpers";

type Signers = {
  deployer: HardhatEthersSigner;
  alice:    HardhatEthersSigner;
  bob:      HardhatEthersSigner;
  carol:    HardhatEthersSigner;
};

async function getBalance(contract: any, contractAddr: string, user: HardhatEthersSigner): Promise<bigint> {
  const encHandle = await contract.balanceOf(user.address);
  if (encHandle === ethers.ZeroHash) return 0n;
  return decryptUint64(encHandle, contractAddr, user);
}

async function deployFixture() {
  const factory  = await ethers.getContractFactory("ConfidentialERC20");
  const contract = await factory.deploy("ConfToken", "CTK");
  await contract.waitForDeployment();
  const contractAddr = await contract.getAddress();
  return { contract, contractAddr };
}

describe("ConfidentialERC20", function () {
  let signers:      Signers;
  let contract:     any;
  let contractAddr: string;

  before(async function () {
    const all = await ethers.getSigners();
    signers = { deployer: all[0], alice: all[1], bob: all[2], carol: all[3] };
  });

  beforeEach(async function () {
    ({ contract, contractAddr } = await deployFixture());
  });

  describe("deployment", function () {
    it("sets correct name and symbol", async function () {
      expect(await contract.name()).to.equal("ConfToken");
      expect(await contract.symbol()).to.equal("CTK");
      expect(await contract.decimals()).to.equal(18);
    });
    it("starts with zero total supply", async function () {
      expect(await contract.totalSupply()).to.equal(0n);
    });
    it("returns ZeroHash for uninitialised balances", async function () {
      expect(await contract.balanceOf(signers.alice.address)).to.equal(ethers.ZeroHash);
    });
  });

  describe("mint", function () {
    it("mints to a single address", async function () {
      await contract.mint(signers.alice.address, 1000n);
      expect(await getBalance(contract, contractAddr, signers.alice)).to.equal(1000n);
    });
    it("accumulates multiple mints to same address", async function () {
      await contract.mint(signers.alice.address, 600n);
      await contract.mint(signers.alice.address, 400n);
      expect(await getBalance(contract, contractAddr, signers.alice)).to.equal(1000n);
    });
    it("updates total supply", async function () {
      await contract.mint(signers.alice.address, 500n);
      await contract.mint(signers.bob.address, 300n);
      expect(await contract.totalSupply()).to.equal(800n);
    });
    it("reverts when called by non-owner", async function () {
      await expect(
        contract.connect(signers.alice).mint(signers.alice.address, 100n)
      ).to.be.revertedWith("ConfidentialERC20: not owner");
    });
  });

  describe("transfer", function () {
    beforeEach(async function () {
      await contract.mint(signers.alice.address, 1000n);
    });
    it("moves encrypted tokens from sender to recipient", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 300n);
      await contract.connect(signers.alice).transfer(signers.bob.address, handle, proof);
      expect(await getBalance(contract, contractAddr, signers.alice)).to.equal(700n);
      expect(await getBalance(contract, contractAddr, signers.bob)).to.equal(300n);
    });
    it("silent no-op when balance insufficient (FHE.select guard)", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 5000n);
      await expect(
        contract.connect(signers.alice).transfer(signers.bob.address, handle, proof)
      ).to.not.be.reverted;
      expect(await getBalance(contract, contractAddr, signers.alice)).to.equal(1000n);
      expect(await getBalance(contract, contractAddr, signers.bob)).to.equal(0n);
    });
    it("transfers full balance successfully", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 1000n);
      await contract.connect(signers.alice).transfer(signers.bob.address, handle, proof);
      expect(await getBalance(contract, contractAddr, signers.alice)).to.equal(0n);
      expect(await getBalance(contract, contractAddr, signers.bob)).to.equal(1000n);
    });
    it("handles first-time recipient correctly", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 100n);
      await contract.connect(signers.alice).transfer(signers.bob.address, handle, proof);
      expect(await getBalance(contract, contractAddr, signers.bob)).to.equal(100n);
    });
    it("emits Transfer event (without leaking amount)", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 50n);
      await expect(
        contract.connect(signers.alice).transfer(signers.bob.address, handle, proof)
      ).to.emit(contract, "Transfer").withArgs(signers.alice.address, signers.bob.address);
    });
  });

  describe("approve and transferFrom", function () {
    beforeEach(async function () {
      await contract.mint(signers.alice.address, 1000n);
    });
    it("allows spender to use approved allowance", async function () {
      const appEnc = await encryptUint64(contractAddr, signers.alice, 200n);
      await contract.connect(signers.alice).approve(signers.bob.address, appEnc.handle, appEnc.proof);
      const txEnc = await encryptUint64(contractAddr, signers.bob, 150n);
      await contract.connect(signers.bob).transferFrom(signers.alice.address, signers.carol.address, txEnc.handle, txEnc.proof);
      expect(await getBalance(contract, contractAddr, signers.alice)).to.equal(850n);
      expect(await getBalance(contract, contractAddr, signers.carol)).to.equal(150n);
    });
  });

  describe("privacy guarantees", function () {
    it("bob cannot decrypt alice's balance", async function () {
      await contract.mint(signers.alice.address, 999n);
      const encHandle = await contract.balanceOf(signers.alice.address);
      await expect(
        fhevm.userDecryptEuint(FhevmType.euint64, encHandle, contractAddr, signers.bob)
      ).to.be.rejected;
    });
    it("alice can always decrypt her own balance", async function () {
      await contract.mint(signers.alice.address, 777n);
      const encHandle = await contract.balanceOf(signers.alice.address);
      const clear = await fhevm.userDecryptEuint(FhevmType.euint64, encHandle, contractAddr, signers.alice);
      expect(clear).to.equal(777n);
    });
  });
});
