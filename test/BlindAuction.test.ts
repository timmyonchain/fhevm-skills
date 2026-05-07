import { ethers, fhevm }        from "hardhat";
import { HardhatEthersSigner }  from "@nomicfoundation/hardhat-ethers/signers";
import { expect }               from "chai";
import "@nomicfoundation/hardhat-chai-matchers";
import { encryptUint64 } from "./helpers";

type Signers = {
  deployer: HardhatEthersSigner;
  alice:    HardhatEthersSigner;
  bob:      HardhatEthersSigner;
  carol:    HardhatEthersSigner;
};

const ONE_HOUR = 3600;

async function deployFixture(duration = ONE_HOUR) {
  const factory  = await ethers.getContractFactory("BlindAuction");
  const contract = await factory.deploy(duration);
  await contract.waitForDeployment();
  const contractAddr = await contract.getAddress();
  return { contract, contractAddr };
}

describe("BlindAuction", function () {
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
    it("sets owner and end time correctly", async function () {
      expect(await contract.owner()).to.equal(signers.deployer.address);
      expect(await contract.ended()).to.equal(false);
      expect(await contract.winnerRevealed()).to.equal(false);
    });
    it("has non-zero time remaining initially", async function () {
      expect(await contract.timeRemaining()).to.be.gt(0n);
    });
  });

  describe("bid", function () {
    it("accepts a first encrypted bid", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 100n);
      await expect(contract.connect(signers.alice).bid(handle, proof))
        .to.emit(contract, "BidPlaced").withArgs(signers.alice.address);
      expect(await contract.getEncryptedWinner()).to.not.equal(ethers.ZeroHash);
    });
    it("rolling max: encrypted winner handle updates after multiple bids", async function () {
      for (const [signer, amount] of [[signers.alice, 300n],[signers.bob, 500n],[signers.carol, 200n]] as any[]) {
        const { handle, proof } = await encryptUint64(contractAddr, signer, amount);
        await contract.connect(signer).bid(handle, proof);
      }
      expect(await contract.getEncryptedWinner()).to.not.equal(ethers.ZeroHash);
      expect(await contract.getEncryptedHighestBid()).to.not.equal(ethers.ZeroHash);
    });
    it("rejects bids after auction ends", async function () {
      await ethers.provider.send("evm_increaseTime", [ONE_HOUR + 1]);
      await ethers.provider.send("evm_mine", []);
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 100n);
      await expect(contract.connect(signers.alice).bid(handle, proof))
        .to.be.revertedWith("Auction has ended");
    });
  });

  describe("endAuction", function () {
    it("only owner can end auction", async function () {
      await ethers.provider.send("evm_increaseTime", [ONE_HOUR + 1]);
      await ethers.provider.send("evm_mine", []);
      await expect(contract.connect(signers.alice).endAuction()).to.be.revertedWith("Not owner");
    });
    it("cannot end before time", async function () {
      await expect(contract.connect(signers.deployer).endAuction()).to.be.revertedWith("Auction still running");
    });
    it("emits AuctionEnded event", async function () {
      await ethers.provider.send("evm_increaseTime", [ONE_HOUR + 1]);
      await ethers.provider.send("evm_mine", []);
      await expect(contract.endAuction()).to.emit(contract, "AuctionEnded");
    });
  });

  describe("requestWinnerReveal", function () {
    it("emits WinnerRevealRequested after auction ends", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 100n);
      await contract.connect(signers.alice).bid(handle, proof);
      await ethers.provider.send("evm_increaseTime", [ONE_HOUR + 1]);
      await ethers.provider.send("evm_mine", []);
      await contract.endAuction();
      await expect(contract.requestWinnerReveal()).to.emit(contract, "WinnerRevealRequested");
    });
    it("fails if no bids were placed", async function () {
      await ethers.provider.send("evm_increaseTime", [ONE_HOUR + 1]);
      await ethers.provider.send("evm_mine", []);
      await contract.endAuction();
      await expect(contract.requestWinnerReveal()).to.be.revertedWith("No bids placed");
    });
  });

  describe("privacy guarantees", function () {
    it("highest bid is encrypted and unreadable directly", async function () {
      const { handle, proof } = await encryptUint64(contractAddr, signers.alice, 500n);
      await contract.connect(signers.alice).bid(handle, proof);
      const encBid = await contract.getEncryptedHighestBid();
      expect(encBid).to.not.equal(ethers.ZeroHash);
      expect(BigInt(encBid)).to.not.equal(500n);
    });
  });
});
