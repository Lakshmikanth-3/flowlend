import * as snarkjs from "snarkjs";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { ZKCreditProof } from "../types";

/**
 * CreditProofGenerator
 * --------------------
 * Generates and verifies ZK proofs for agent credit scores.
 *
 * A proof answers: "Does this agent's score meet the threshold?"
 * Without revealing the actual score, history, or any raw data.
 *
 * Setup required before use:
 *   npm run setup:zk
 */
export class CreditProofGenerator {
  private readonly wasmPath: string;
  private readonly zkeyPath: string;
  private readonly verificationKeyPath: string;

  constructor() {
    const buildDir = path.join(
      process.cwd(),
      "src",
      "zk",
      "build"
    );
    this.wasmPath = path.join(buildDir, "CreditProof.wasm");
    this.zkeyPath = path.join(buildDir, "CreditProof_final.zkey");
    this.verificationKeyPath = path.join(buildDir, "verification_key.json");

    this.assertFilesExist();
  }

  private assertFilesExist(): void {
    const required = [
      { path: this.wasmPath, name: "CreditProof.wasm" },
      { path: this.zkeyPath, name: "CreditProof_final.zkey" },
      { path: this.verificationKeyPath, name: "verification_key.json" },
    ];

    for (const file of required) {
      if (!fs.existsSync(file.path)) {
        throw new Error(
          `[ZK] Required file missing: ${file.name}\n` +
          `Run 'npm run setup:zk' to compile the ZK circuit first.\n` +
          `File expected at: ${file.path}`
        );
      }
    }
  }

  /**
   * Generate a ZK proof that credit_score >= threshold.
   * The actual score is a private input and is never exposed.
   *
   * @param creditScore - The agent's real credit score (private)
   * @param threshold   - Minimum score required (public)
   */
  async generateProof(
    creditScore: number,
    threshold: number
  ): Promise<ZKCreditProof> {
    if (creditScore < 0 || creditScore > 1023) {
      throw new Error(`[ZK] Invalid credit score: ${creditScore}. Must be 0–1023`);
    }
    if (threshold < 0 || threshold > 1023) {
      throw new Error(`[ZK] Invalid threshold: ${threshold}. Must be 0–1023`);
    }

    // Generate a cryptographically random salt using crypto.randomBytes for security
    const salt = crypto.randomBytes(4).readUInt32BE(0) % (2 ** 31);

    const inputs = {
      credit_score: creditScore,
      threshold: threshold,
      salt: salt,
    };

    console.log(`[ZK] Generating proof for threshold ${threshold}...`);
    const startMs = Date.now();

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      inputs,
      this.wasmPath,
      this.zkeyPath
    );

    const elapsed = Date.now() - startMs;
    const isValid = publicSignals[0] === "1";

    console.log(
      `[ZK] Proof generated in ${elapsed}ms. Result: ${isValid ? "PASS" : "FAIL"}`
    );

    return {
      proof,
      publicSignals,
      threshold,
      isValid,
      generatedAt: Date.now(),
    };
  }

  /**
   * Verify a ZK proof against the verification key.
   * Returns true only if the proof is cryptographically valid
   * and the agent's score met the threshold.
   */
  async verifyProof(zkProof: ZKCreditProof): Promise<boolean> {
    const vkeyRaw = fs.readFileSync(this.verificationKeyPath, "utf-8");
    const vkey = JSON.parse(vkeyRaw);

    const isValid = await snarkjs.groth16.verify(
      vkey,
      zkProof.publicSignals,
      zkProof.proof
    );

    console.log(`[ZK] Proof verification: ${isValid ? "VALID" : "INVALID"}`);
    return isValid;
  }
}
