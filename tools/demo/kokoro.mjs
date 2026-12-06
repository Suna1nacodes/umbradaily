// Narration with Kokoro, an open text-to-speech model that runs locally. The first run downloads
// the model (about 330 MB) from Hugging Face; later runs use the cached copy.
//
// Usage from the recorder: await speak([{ id, text }], outDir) writes <id>.wav for each line.
// Usage on its own: node tools/demo/kokoro.mjs "Some words" out.wav
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KokoroTTS } from 'kokoro-js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_VOICE = process.env.KOKORO_VOICE ?? 'af_heart';

let loading = null;
function model() {
  loading ??= KokoroTTS.from_pretrained(MODEL, { dtype: 'fp32', device: 'cpu' });
  return loading;
}

/** Speaks each line with Kokoro and writes <id>.wav into outDir. */
export async function speak(lines, outDir, { voice = KOKORO_VOICE, speed = 1 } = {}) {
  const tts = await model();
  for (const line of lines) {
    const audio = await tts.generate(line.text, { voice, speed: line.speed ?? speed });
    await audio.save(path.join(outDir, `${line.id}.wav`));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [text = 'Every shadow hides a shape.', out = 'kokoro-test.wav'] = process.argv.slice(2);
  await speak([{ id: path.basename(out, '.wav'), text }], path.dirname(path.resolve(out)));
  console.log(`Saved ${out} with voice ${KOKORO_VOICE}`);
}
