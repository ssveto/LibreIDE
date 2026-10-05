This directory holds the optional bundled embedding model used by semantic
search. It is empty in the repository on purpose: model weights are large and
carry their own license, so they are NOT committed to git.

The default model is the INT8-quantized `bge-small-en-v1.5` ONNX export
(`onnx/model_quantized.onnx`, ~34 MB — about 4x smaller than the ~133 MB FP32
export, with a retrieval-quality delta that is negligible once fused with
lexical search), plus its `tokenizer.json` (~695 KB) for real tokenization. The
pinned source URLs and SHA-256s live in `manifest.json`; keep its `id` in sync
with `DEFAULT_MODEL.id` in `main/embed/model.js`, because that `id` names both
the on-disk directory and the vector store's `modelId`.

Two supported delivery paths:

1. Bundled (offline out of the box)
   Run `npm run fetch:model` to download the model and tokenizer into
   `resources/models/<model-id>/`. It uses the pinned URLs/checksums from
   `manifest.json` unless `MODEL_URL`/`MODEL_SHA256`/`TOKENIZER_URL`/
   `TOKENIZER_SHA256` are set. electron-builder copies this tree into the
   packaged app via `extraResources`, and the app resolves it through
   `process.resourcesPath`.

2. First-run download (smaller install)
   Leave this directory empty. The app downloads the model on demand into
   `userData/models/` after SHA-256 verification, driven by the
   `download-semantic-model` IPC. It downloads `tokenizer.json` too, but that is
   best-effort: a tokenizer failure still leaves the model usable.

Layout expected by `main/embed/model.js`:

  resources/models/<model-id>/model.onnx
  resources/models/<model-id>/tokenizer.json   (optional)

The on-disk filename is always `model.onnx`, even when the upstream artifact is
named `model_quantized.onnx`.
