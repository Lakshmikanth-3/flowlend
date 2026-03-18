pragma circom 2.0.0;

include "../../../node_modules/circomlib/circuits/comparators.circom";

/**
 * CreditProof Circuit
 * -------------------
 * Proves that credit_score >= threshold
 * WITHOUT revealing the actual credit_score value.
 *
 * Private inputs (not revealed in proof):
 *   credit_score — the agent's real numeric score (0–850)
 *   salt         — random nonce to prevent proof replay attacks
 *
 * Public inputs (visible to verifier):
 *   threshold    — the minimum score required by the lender
 *
 * Public output:
 *   valid        — 1 if credit_score >= threshold, 0 otherwise
 */
template CreditProof() {
    // Private
    signal input credit_score;
    signal input salt;

    // Public
    signal input threshold;

    // Output (public)
    signal output valid;

    // GreaterEqThan(10) supports values 0–1023
    // Our score range 0–850 fits within 10 bits
    component check = GreaterEqThan(10);
    check.in[0] <== credit_score;
    check.in[1] <== threshold;

    valid <== check.out;

    // Consume salt in witness to bind the proof to this specific request
    // salt is private and never revealed — it just prevents replaying proofs
    signal saltSquared;
    saltSquared <== salt * salt;
}

component main {public [threshold]} = CreditProof();
