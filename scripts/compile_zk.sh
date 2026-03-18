#!/bin/bash
# FlowLend ZK Circuit Compilation Script
# Compiles the CreditProof Circom circuit and generates:
#   - CreditProof.wasm  (witness generator)
#   - CreditProof_final.zkey (proving key)
#   - verification_key.json (verifier)
#
# Run once before starting FlowLend:
#   npm run setup:zk
#
# Requirements:
#   npm install -g circom snarkjs
#   Download powers of tau: https://hermez.io/powersoftau.html

set -e

ZK_DIR="src/zk"
BUILD_DIR="$ZK_DIR/build"
CIRCUIT="$ZK_DIR/circuits/CreditProof.circom"
PTAU="$ZK_DIR/powersOfTau28_hez_final_12.ptau"

echo "══════════════════════════════════════"
echo "  FlowLend ZK Circuit Compilation"
echo "══════════════════════════════════════"

mkdir -p "$BUILD_DIR"

# Step 1: Download powers of tau if not present
if [ ! -f "$PTAU" ]; then
  echo "Downloading powers of tau ceremony file..."
  curl -L "https://hermez.io/powersoftau28_hez_final_12.ptau" \
    -o "$PTAU"
  echo "Powers of tau downloaded."
fi

# Step 2: Compile Circom circuit → R1CS + WASM + symbols
echo "Compiling CreditProof.circom..."
"C:/Users/sl/AppData/Roaming/npm/circom.exe" "$CIRCUIT" \
  --r1cs "$BUILD_DIR/CreditProof.r1cs" \
  --wasm "$BUILD_DIR" \
  --sym "$BUILD_DIR/CreditProof.sym" \
  --output "$BUILD_DIR"

echo "Circuit compiled. Constraints:"
snarkjs r1cs info "$BUILD_DIR/CreditProof.r1cs"

# Step 3: Groth16 setup (ceremony phase 1 → phase 2)
echo "Running Groth16 setup..."
snarkjs groth16 setup \
  "$BUILD_DIR/CreditProof.r1cs" \
  "$PTAU" \
  "$BUILD_DIR/CreditProof_0000.zkey"

# Step 4: Contribute randomness to the ceremony
echo "Contributing randomness..."
echo "flowlend-hackathon-entropy-$(date +%s)" | \
  snarkjs zkey contribute \
  "$BUILD_DIR/CreditProof_0000.zkey" \
  "$BUILD_DIR/CreditProof_final.zkey" \
  --name="FlowLend Hackathon" \
  -v

# Step 5: Export verification key
echo "Exporting verification key..."
snarkjs zkey export verificationkey \
  "$BUILD_DIR/CreditProof_final.zkey" \
  "$BUILD_DIR/verification_key.json"

# Step 6: Move wasm to build directory
mv "$BUILD_DIR/CreditProof_js/CreditProof.wasm" "$BUILD_DIR/CreditProof.wasm"
rm -rf "$BUILD_DIR/CreditProof_js"

echo ""
echo "✅ ZK circuit compiled successfully"
echo "   WASM:              $BUILD_DIR/CreditProof.wasm"
echo "   Proving key:       $BUILD_DIR/CreditProof_final.zkey"
echo "   Verification key:  $BUILD_DIR/verification_key.json"
echo ""
echo "Next step: run 'npm run start' to use ZK proofs in FlowLend."
