# FlowLend ZK Circuit Compilation Script (Windows PowerShell)
# Compiles the CreditProof Circom circuit and generates:
#   - CreditProof.wasm  (witness generator)
#   - CreditProof_final.zkey (proving key)
#   - verification_key.json (verifier)

$ErrorActionPreference = "Stop"

$ZK_DIR = "src/zk"
$BUILD_DIR = "$ZK_DIR/build"
$CIRCUIT = "$ZK_DIR/circuits/CreditProof.circom"
$PTAU = "$ZK_DIR/powersOfTau28_hez_final_12.ptau"

Write-Host "══════════════════════════════════════" -ForegroundColor Cyan
Write-Host "  FlowLend ZK Circuit Compilation" -ForegroundColor Cyan
Write-Host "══════════════════════════════════════" -ForegroundColor Cyan

if (-not (Test-Path $BUILD_DIR)) {
    New-Item -ItemType Directory -Path $BUILD_DIR | Out-Null
}

# Step 1: Download powers of tau if not present or corrupted
if (-not (Test-Path $PTAU) -or (Get-Item $PTAU).Length -lt 100000) {
    Write-Host "Downloading powers of tau ceremony file..."
    # Using Google Cloud mirror for reliability
    $ptauUrl = "https://storage.googleapis.com/zkevm/ptau/powersOfTau28_hez_final_12.ptau"
    & curl.exe -L $ptauUrl -o $PTAU
    Write-Host "Powers of tau downloaded."
}

# Step 2: Compile Circom circuit → R1CS + WASM + symbols
Write-Host "Compiling CreditProof.circom..."
& circom $CIRCUIT --r1cs --wasm --sym --output $BUILD_DIR -l node_modules

Write-Host "Circuit compiled. Constraints:"
& npx snarkjs r1cs info (Join-Path $BUILD_DIR "CreditProof.r1cs")

# Step 3: Groth16 setup (ceremony phase 1 → phase 2)
Write-Host "Running Groth16 setup..."
& npx snarkjs groth16 setup (Join-Path $BUILD_DIR "CreditProof.r1cs") $PTAU (Join-Path $BUILD_DIR "CreditProof_0000.zkey")

# Step 4: Contribute randomness to the ceremony
Write-Host "Contributing randomness..."
$entropy = "flowlend-hackathon-entropy-$(Get-Date -UFormat %s)"
Write-Output $entropy | & npx snarkjs zkey contribute (Join-Path $BUILD_DIR "CreditProof_0000.zkey") (Join-Path $BUILD_DIR "CreditProof_final.zkey") --name="FlowLend Hackathon" -v

# Step 5: Export verification key and solidity verifier
Write-Host "Exporting verification key..."
& npx snarkjs zkey export verificationkey (Join-Path $BUILD_DIR "CreditProof_final.zkey") (Join-Path $BUILD_DIR "verification_key.json")
& npx snarkjs zkey export solidityverifier (Join-Path $BUILD_DIR "CreditProof_final.zkey") "contracts/Verifier.sol"

# Step 6: Move wasm to build directory
Write-Host "Finalizing artifacts..."
$wasmSource = Join-Path $BUILD_DIR "CreditProof_js\CreditProof.wasm"
$wasmDest = Join-Path $BUILD_DIR "CreditProof.wasm"
if (Test-Path $wasmSource) {
    Move-Item -Path $wasmSource -Destination $wasmDest -Force
    Remove-Item -Path (Join-Path $BUILD_DIR "CreditProof_js") -Recurse -Force
}

Write-Host ""
Write-Host "✅ ZK circuit compiled successfully" -ForegroundColor Green
Write-Host "   WASM:              $BUILD_DIR/CreditProof.wasm"
Write-Host "   Proving key:       $BUILD_DIR/CreditProof_final.zkey"
Write-Host "   Verification key:  $BUILD_DIR/verification_key.json"
Write-Host "   Verifier contract: contracts/Verifier.sol"
Write-Host ""
Write-Host "Next step: run 'npx hardhat compile' then 'npm run deploy:zk-verifier'."
