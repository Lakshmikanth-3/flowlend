import * as ort from "onnxruntime-node";
import * as path from "path";

async function main() {
  const modelPath = path.join(process.cwd(), "models", "credit_model.onnx");
  const session = await ort.InferenceSession.create(modelPath);
  console.log("Input Names:", session.inputNames);
  console.log("Output Names:", session.outputNames);
}

main();
