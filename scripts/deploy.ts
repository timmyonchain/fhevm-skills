import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("\nDeploying FHEVM contracts with:", deployer.address);
  console.log("Network:", (await ethers.provider.getNetwork()).name);
  console.log("─".repeat(50));

  // ── ConfidentialCounter ─────────────────────────────────────────────
  console.log("\n[1/3] Deploying ConfidentialCounter...");
  const CounterFactory = await ethers.getContractFactory("ConfidentialCounter");
  const counter        = await CounterFactory.deploy();
  await counter.waitForDeployment();
  const counterAddr = await counter.getAddress();
  console.log("    ✅ ConfidentialCounter:", counterAddr);

  // ── ConfidentialERC20 ───────────────────────────────────────────────
  console.log("\n[2/3] Deploying ConfidentialERC20...");
  const TokenFactory = await ethers.getContractFactory("ConfidentialERC20");
  const token        = await TokenFactory.deploy("ConfToken", "CTK");
  await token.waitForDeployment();
  const tokenAddr = await token.getAddress();
  console.log("    ✅ ConfidentialERC20:", tokenAddr);

  // ── BlindAuction ────────────────────────────────────────────────────
  console.log("\n[3/3] Deploying BlindAuction (1 hour duration)...");
  const AuctionFactory = await ethers.getContractFactory("BlindAuction");
  const auction        = await AuctionFactory.deploy(3600); // 1 hour
  await auction.waitForDeployment();
  const auctionAddr = await auction.getAddress();
  console.log("    ✅ BlindAuction:", auctionAddr);

  // ── Summary ─────────────────────────────────────────────────────────
  console.log("\n" + "─".repeat(50));
  console.log("Deployment complete!");
  console.log({
    ConfidentialCounter: counterAddr,
    ConfidentialERC20:   tokenAddr,
    BlindAuction:        auctionAddr,
  });
  console.log("─".repeat(50) + "\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
