import { resolve } from 'node:path';
import { env, pipeline } from '@huggingface/transformers';
import { getLlama, LlamaChatSession } from 'node-llama-cpp';
import type { Generate } from './answer.js';
import type { Embed } from './search.js';

const folder = () => resolve(process.env.MODELS_DIR ?? '../data/models');

export async function loadEmbedder(): Promise<Embed> {
  env.allowRemoteModels = false; // only the files in the folder, so nothing is fetched while running
  env.localModelPath = folder();
  const run = await pipeline('feature-extraction', 'all-MiniLM-L6-v2', { dtype: 'q8' });
  return async (texts) => (await run(texts, { pooling: 'mean', normalize: true })).tolist() as number[][];
}

/** Runs on the processor, so the graphics card stays free for the cameras. */
export async function loadWriter(): Promise<Generate> {
  const llama = await getLlama({ gpu: false, build: 'never' });
  const model = await llama.loadModel({ modelPath: resolve(folder(), 'qwen2.5-1.5b/qwen2.5-1.5b-instruct-q4_k_m.gguf') });
  const context = await model.createContext({ contextSize: 2048 });
  return async (system, prompt) => {
    const sequence = context.getSequence();
    try {
      const session = new LlamaChatSession({ contextSequence: sequence, systemPrompt: system });
      return await session.prompt(prompt, { temperature: 0, maxTokens: 160 });
    } finally {
      sequence.dispose();
    }
  };
}
