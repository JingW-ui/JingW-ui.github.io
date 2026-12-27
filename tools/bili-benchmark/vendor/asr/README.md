# ASR WASM 运行时（浏览器本地离线语音识别）

来源：k2-fsa **sherpa-onnx v2.0.4** 官方发布包 `sherpa-onnx-wasm-2.0.4-vad-asr-sense-voice-int8-silero-vad.tar.bz2`（Apache-2.0 License）。

包含文件：
- `sherpa-onnx-wasm-main-vad-asr.js` / `.wasm`：单线程（不依赖 SharedArrayBuffer，无需 COOP/COEP 跨域隔离头）WASM 运行时。
- `sherpa-onnx-online-stream.js`、`sherpa-onnx-asr.js`、`sherpa-onnx-vad.js`：官方 JS 封装。
- `silero_vad.onnx`（Silero VAD 模型）与 `tokens.txt`（SenseVoice 词表）：从官方 `.data` 预打包文件中按原偏移单独提取，随仓库直接分发，避免浏览器加载 229MB 的 `.data`。

本地修改（仅一处）：将 Emscripten 启动时自动拉取 `.data` 并调用 `loadPackage(...)` 的逻辑替换为 `preRun` 阶段用 `Module["FS_createDataFile"]` 把主线程传入的 `Module.ASR_FILES`（`/sense-voice.onnx`、`/silero_vad.onnx`、`/tokens.txt`）写入内存文件系统。

`sense-voice.onnx`（即官方 `csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17` 仓库中的 `model.int8.onnx`，239,233,841 字节）不入库，由 `bili-asr-ext.js` 在首次使用时经 `hf-mirror.com`（备选 `huggingface.co`）分块并行下载并缓存到浏览器 IndexedDB。
