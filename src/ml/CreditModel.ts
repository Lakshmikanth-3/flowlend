import * as ort from "onnxruntime-node";
import * as fs from "fs";
import * as path from "path";
import { CreditHistory, CreditResult } from "../types";

/**
 * CreditModel
 * -----------
 * Runs ONNX inference for default probability prediction.
 *
 * The model is trained by scripts/train_credit_model.py
 * and exported to models/credit_model.onnx.
 *
 * Setup required before use:
 *   python3 scripts/train_credit_model.py
 *
 * No rule-based fallback. The model file must exist.
 */
export class CreditModel {
  private session!: ort.InferenceSession;
  private featureNames!: string[];
  private readonly modelPath: string;
  private readonly metaPath: string;

  constructor() {
    this.modelPath = path.join(process.cwd(), "models", "credit_model.onnx");
    this.metaPath = path.join(process.cwd(), "models", "credit_model_meta.json");
  }

  async load(): Promise<void> {
    if (!fs.existsSync(this.modelPath)) {
      throw new Error(
        `[ML] ONNX model not found at: ${this.modelPath}\n` +
        `Run 'npm run setup:ml' to train and export the model:\n` +
        `  python3 scripts/train_credit_model.py`
      );
    }

    if (!fs.existsSync(this.metaPath)) {
      throw new Error(
        `[ML] Model metadata not found at: ${this.metaPath}\n` +
        `Re-run: python3 scripts/train_credit_model.py`
      );
    }

    this.session = await ort.InferenceSession.create(this.modelPath);

    const meta = JSON.parse(fs.readFileSync(this.metaPath, "utf-8"));
    this.featureNames = meta.features;

    console.log(
      `[ML] Credit model loaded. Version: ${meta.version}. ` +
      `Features: ${this.featureNames.length}`
    );
  }

  /**
   * Predict the probability that an agent will default on their next loan.
   * Returns a value between 0.0 (very safe) and 1.0 (very risky).
   */
  async predictDefault(history: CreditHistory): Promise<number> {
    const features = this.extractFeatures(history);
    
    // Ensure no NaN/Undefined leak into ML inference
    const cleanFeatures = features.map(v => isNaN(v) || v == null ? 0 : v);

    const tensor = new ort.Tensor(
      "float32",
      new Float32Array(cleanFeatures),
      [1, cleanFeatures.length]
    );

    // Map to 'input' as verified by inspector
    const results = await this.session.run({ input: tensor });

    // Output shape: [1, 2] — verified names: label, probabilities
    const probOutput = results["probabilities"];
    if (!probOutput) {
      throw new Error(`[ML] Model output 'probabilities' not found. Available: ${Object.keys(results)}`);
    }

    const probabilities = probOutput.data as Float32Array;
    
    // index 1 is the default (positive) class
    const defaultProbability = probabilities[1];

    return Math.min(Math.max(defaultProbability, 0.0), 1.0);
  }

  /**
   * Calculate a 0–850 credit score from history + ML prediction.
   * Returns full CreditResult including risk band and loan parameters.
   */
  calculateScore(
    history: CreditHistory,
    defaultProbability: number
  ): CreditResult {
    let baseScore = 500;

    if (history.loansTaken > 0) {
      const repayRate = history.loansRepaid / history.loansTaken;
      const defaultRate = history.loansDefaulted / history.loansTaken;
      const lateRate = history.loansLate / history.loansTaken;

      baseScore += repayRate * 200;
      baseScore -= defaultRate * 300;
      baseScore -= lateRate * 50;
    }

    baseScore += Math.min(history.loansTaken * 3, 60);
    baseScore += history.taskSuccessRate * 50;
    baseScore += Math.min(history.consecutiveRepayments * 5, 40);
    baseScore += Math.min(history.walletAgeDays * 0.2, 30);
    baseScore -= defaultProbability * 100;

    const score = Math.min(Math.max(Math.round(baseScore), 0), 850);

    if (score >= 800) {
      return { score, defaultProbability, riskBand: "VERY_LOW", maxLoanAmount: 500, feeRangeMin: 1.5, feeRangeMax: 2.0 };
    } else if (score >= 700) {
      return { score, defaultProbability, riskBand: "LOW", maxLoanAmount: 300, feeRangeMin: 2.0, feeRangeMax: 4.0 };
    } else if (score >= 600) {
      return { score, defaultProbability, riskBand: "MEDIUM", maxLoanAmount: 150, feeRangeMin: 5.0, feeRangeMax: 8.0 };
    } else if (score >= 400) {
      return { score, defaultProbability, riskBand: "HIGH", maxLoanAmount: 50, feeRangeMin: 10.0, feeRangeMax: 15.0 };
    } else {
      return { score, defaultProbability, riskBand: "BLACKLISTED", maxLoanAmount: 0, feeRangeMin: 0, feeRangeMax: 0 };
    }
  }

  private extractFeatures(h: CreditHistory): number[] {
    const repayRate = h.loansTaken > 0 ? h.loansRepaid / h.loansTaken : 0;
    const defaultRate = h.loansTaken > 0 ? h.loansDefaulted / h.loansTaken : 0;
    const lateRate = h.loansTaken > 0 ? h.loansLate / h.loansTaken : 0;

    return [
      h.loansTaken,
      repayRate,
      defaultRate,
      lateRate,
      h.taskSuccessRate,
      Math.min(h.walletAgeDays / 365, 1),
      Math.min(h.avgLoanSize / 500, 1),
      h.consecutiveRepayments,
    ];
  }
}
