/**
 * ZK Credit Proof Test
 * Tests the zero-knowledge credit proof generation and verification
 */

import { CreditProofGenerator } from "../src/zk/CreditProof";

async function main() {
  console.log("[ZK] Initializing proof generator...");
  
  const zk = new CreditProofGenerator();
  
  // Test with a good credit score (750)
  const creditScore = 750;
  const threshold = 600;
  
  console.log(`[ZK] Generating proof for score ${creditScore} >= threshold ${threshold}...`);
  
  try {
    const proof = await zk.generateProof(creditScore, threshold);
    
    console.log("[ZK] Proof generated successfully!");
    console.log("[ZK] Proof valid:", proof.isValid);
    console.log("[ZK] Public signals:", proof.publicSignals);
    
    if (proof.isValid) {
      console.log("\n[ZK] ✓ Score hidden. Threshold check revealed: PASS");
    } else {
      console.log("\n[ZK] ✗ Proof verification failed");
    }
  } catch (error: any) {
    console.error("[ZK] Error generating proof:", error.message);
    process.exit(1);
  }
}

main().catch(console.error);
