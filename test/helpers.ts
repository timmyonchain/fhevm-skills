import { fhevm }               from "hardhat";
import { FhevmType }           from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

// ── Encryption helpers ────────────────────────────────────────────────────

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

export async function encryptAddress(
  contractAddr: string,
  signer: HardhatEthersSigner,
  value: string
): Promise<{ handle: string; proof: string }> {
  const enc = await fhevm
    .createEncryptedInput(contractAddr, signer.address)
    .addAddress(value)
    .encrypt();
  return { handle: enc.handles[0], proof: enc.inputProof };
}

// ── Decryption helpers ────────────────────────────────────────────────────

export async function decryptUint32(
  handle: string,
  contractAddr: string,
  signer: HardhatEthersSigner
): Promise<bigint> {
  return fhevm.userDecryptEuint(FhevmType.euint32, handle, contractAddr, signer);
}

export async function decryptUint64(
  handle: string,
  contractAddr: string,
  signer: HardhatEthersSigner
): Promise<bigint> {
  return fhevm.userDecryptEuint(FhevmType.euint64, handle, contractAddr, signer);
}

export async function decryptBool(
  handle: string,
  contractAddr: string,
  signer: HardhatEthersSigner
): Promise<boolean> {
  return fhevm.userDecryptEbool(handle, contractAddr, signer);
}

export async function decryptAddress(
  handle: string,
  contractAddr: string,
  signer: HardhatEthersSigner
): Promise<string> {
  return fhevm.userDecryptEaddress(handle, contractAddr, signer);
}
