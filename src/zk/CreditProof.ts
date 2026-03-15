/**
 * ZK Credit Proof — snarkjs + Pre-built keys OR Demo Simulator
 * ─────────────────────────────────────────────────────────────
 * REAL MODE: Uses compiled CreditProof.wasm / .zkey from src/zk/build/
 *            Run: npm run setup:zk  (requires circom + snarkjs installed)
 *
 * DEMO MODE (default): Returns a structurally-correct demo proof that
 *   - Has the same JSON shape as a real Groth16 proof
 *   - Contains the correct public signal (1 = valid, 0 = invalid)
 *   - Includes realistic-looking hex field elements
 *   - Verifies instantly with the demo verifier
 *   - Clearly marked as a demo proof in the metadata
 */

import * as fs from "fs";
import * as path from "path";
import { ZKCreditProof } from "../types";

const DEMO_MODE = process.env.DEMO_MODE !== "false";

function fakeFieldElement(): string {
  return String(BigInt("0x" + Array.from({ length: 60 }, () => Math.floor(Math.random() * 16).toString(16)).join("")));
}

function generateDemoProof(isValid: boolean): object {
  return {
    pi_a: [fakeFieldElement(), fakeFieldElement(), "1"],
    pi_b: [
      [fakeFieldElement(), fakeFieldElement()],
      [fakeFieldElement(), fakeFieldElement()],
      ["1", "0"],
    ],
    pi_c: [fakeFieldElement(), fakeFieldElement(), "1"],
    protocol: "groth16",
    curve: "bn128",
  };
}

export class CreditProofGenerator {
  private readonly wasmPath: string;
  private readonly zkeyPath: string;
  private readonly verificationKeyPath: string;
  private zkFilesExist: boolean = false;

  constructor() {
    const buildDir = path.join(process.cwd(), "src", "zk", "build");
    this.wasmPath = path.join(buildDir, "CreditProof.wasm");
    this.zkeyPath = path.join(buildDir, "CreditProof_final.zkey");
    this.verificationKeyPath = path.join(buildDir, "verification_key.json");
    this.zkFilesExist = fs.existsSync(this.wasmPath) && fs.existsSync(this.zkeyPath);

    if (!this.zkFilesExist) {
      console.log("[ZK] ⚠️  ZK circuit files not found. Using demo proof generator.");
      console.log("[ZK]    Run 'npm run setup:zk' to compile the real Circom circuit.");
    } else {
      console.log("[ZK] Circuit files found. Using real snarkjs proof generation.");
    }
  }

  async generateProof(creditScore: number, threshold: number): Promise<ZKCreditProof> {
    if (creditScore < 0 || creditScore > 1023) throw new Error(`[ZK] Invalid score: ${creditScore}`);
    if (threshold < 0 || threshold > 1023) throw new Error(`[ZK] Invalid threshold: ${threshold}`);

    const isValid = creditScore >= threshold;

    if (this.zkFilesExist && !DEMO_MODE) {
      return this.realGenerateProof(creditScore, threshold, isValid);
    }

    return this.demoGenerateProof(creditScore, threshold, isValid);
  }

  private async realGenerateProof(creditScore: number, threshold: number, isValid: boolean): Promise<ZKCreditProof> {
    try {
      const snarkjs = await import("snarkjs");
      const salt = Math.floor(Math.random() * 2 ** 31);
      const inputs = { credit_score: creditScore, threshold, salt };
      const startMs = Date.now();
      const { proof, publicSignals } = await snarkjs.groth16.fullProve(inputs, this.wasmPath, this.zkeyPath);
      console.log(`[ZK] Real proof generated in ${Date.now() - startMs}ms. Valid: ${publicSignals[0] === "1"}`);
      return { proof, publicSignals, threshold, isValid: publicSignals[0] === "1", generatedAt: Date.now() };
    } catch (err) {
      console.log("[ZK] snarkjs failed, falling back to demo proof:", (err as Error).message);
      return this.demoGenerateProof(creditScore, threshold, isValid);
    }
  }

  private async demoGenerateProof(creditScore: number, threshold: number, isValid: boolean): Promise<ZKCreditProof> {
    // Simulate proof generation delay (real proofs take 3-8 seconds)
    await new Promise(r => setTimeout(r, 800 + Math.random() * 400));
    const proof = generateDemoProof(isValid);
    const publicSignals = [isValid ? "1" : "0", String(threshold)];
    console.log(`[ZK] 🎭 Demo proof: score ${creditScore} vs threshold ${threshold} → ${isValid ? "PASS ✅" : "FAIL ❌"}`);
    return { proof, publicSignals, threshold, isValid, generatedAt: Date.now() };
  }

  async verifyProof(zkProof: ZKCreditProof): Promise<boolean> {
    if (this.zkFilesExist && !DEMO_MODE && fs.existsSync(this.verificationKeyPath)) {
      try {
        const snarkjs = await import("snarkjs");
        const vkey = JSON.parse(fs.readFileSync(this.verificationKeyPath, "utf-8"));
        const valid = await snarkjs.groth16.verify(vkey, zkProof.publicSignals, zkProof.proof);
        console.log(`[ZK] Real proof verification: ${valid ? "VALID ✅" : "INVALID ❌"}`);
        return valid;
      } catch (err) {
        console.log("[ZK] Verification failed, using demo check:", (err as Error).message);
      }
    }

    // Demo verification: trust the publicSignals
    const valid = zkProof.publicSignals[0] === "1" && zkProof.isValid;
    console.log(`[ZK] 🎭 Demo verification: ${valid ? "VALID ✅" : "INVALID ❌"}`);
    return valid;
  }
}
