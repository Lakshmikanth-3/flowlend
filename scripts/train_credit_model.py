"""
FlowLend Credit Model Training Script
=====================================
Trains a logistic regression model on agent repayment history.
Exports to ONNX format for TypeScript runtime inference.

Requirements:
  pip install scikit-learn pandas numpy skl2onnx onnxruntime

Run:
  python3 scripts/train_credit_model.py

Output:
  models/credit_model.onnx
"""

import os
import json
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from sklearn.metrics import classification_report, roc_auc_score
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType

# ─── 1. Generate realistic training data ──────────────────────────────────────
# In production, replace this with your real on-chain loan history.
# Format: one row per loan application.

np.random.seed(42)
N = 5000

def generate_dataset(n: int) -> pd.DataFrame:
    records = []
    for _ in range(n):
        loans_taken = np.random.randint(0, 50)
        if loans_taken == 0:
            repay_rate = 0.0
            late_rate = 0.0
            default_count = 0
        else:
            repay_rate = np.random.beta(8, 2)          # Most agents repay
            late_rate = np.random.beta(2, 8) * 0.3
            default_count = int(loans_taken * np.random.beta(1, 20))

        task_success = np.random.beta(7, 3)
        wallet_age_days = np.random.randint(1, 365)
        avg_loan_size = np.random.uniform(10, 500)
        consecutive_repays = np.random.randint(0, min(loans_taken + 1, 30))
        revenue_ratio = np.random.uniform(1.1, 4.0)

        # Label: will this agent default on next loan?
        # Higher default rate and recent defaults → higher chance of defaulting
        default_prob = (
            0.02
            + default_count * 0.05
            + late_rate * 0.15
            + (1 - repay_rate) * 0.30
            - task_success * 0.05
            - (consecutive_repays / 30) * 0.03
        )
        default_prob = np.clip(default_prob, 0.01, 0.95)
        will_default = int(np.random.random() < default_prob)

        records.append({
            "loans_taken": loans_taken,
            "repay_rate": repay_rate,
            "default_rate": default_count / max(loans_taken, 1),
            "late_rate": late_rate,
            "task_success_rate": task_success,
            "wallet_age_norm": min(wallet_age_days / 365, 1.0),
            "avg_loan_size_norm": min(avg_loan_size / 500, 1.0),
            "consecutive_repayments": consecutive_repays,
            "will_default": will_default,
        })

    return pd.DataFrame(records)


# ─── 2. Train the model ────────────────────────────────────────────────────────

print("Generating training data...")
df = generate_dataset(N)

feature_cols = [
    "loans_taken",
    "repay_rate",
    "default_rate",
    "late_rate",
    "task_success_rate",
    "wallet_age_norm",
    "avg_loan_size_norm",
    "consecutive_repayments",
]

X = df[feature_cols].values.astype(np.float32)
y = df["will_default"].values

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, random_state=42, stratify=y
)

pipeline = Pipeline([
    ("scaler", StandardScaler()),
    ("clf", LogisticRegression(
        C=1.0,
        max_iter=1000,
        class_weight="balanced",
        random_state=42,
    )),
])

print("Training logistic regression model...")
pipeline.fit(X_train, y_train)

# ─── 3. Evaluate ──────────────────────────────────────────────────────────────

y_pred = pipeline.predict(X_test)
y_prob = pipeline.predict_proba(X_test)[:, 1]

print("\nClassification Report:")
print(classification_report(y_test, y_pred, target_names=["Repay", "Default"]))
print(f"ROC-AUC: {roc_auc_score(y_test, y_prob):.4f}")

# ─── 4. Export to ONNX ────────────────────────────────────────────────────────

os.makedirs("models", exist_ok=True)

initial_type = [("input", FloatTensorType([None, len(feature_cols)]))]
onnx_model = convert_sklearn(
    pipeline,
    initial_types=initial_type,
    target_opset=17,
    options={type(pipeline.steps[-1][1]): {"zipmap": False}},
)

onnx_path = os.path.join("models", "credit_model.onnx")
with open(onnx_path, "wb") as f:
    f.write(onnx_model.SerializeToString())

# Save feature names for runtime reference
meta_path = os.path.join("models", "credit_model_meta.json")
with open(meta_path, "w") as f:
    json.dump({"features": feature_cols, "version": "1.0.0"}, f, indent=2)

print(f"\n✅ ONNX model saved to: {onnx_path}")
print(f"   Model meta saved to: {meta_path}")
print(f"   Features: {feature_cols}")
print(f"\nNext step: run 'npm run start' to use the model in FlowLend.")
