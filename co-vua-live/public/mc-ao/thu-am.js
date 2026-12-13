/*
 * THU ÂM trên bảng điều khiển (dùng chung cho "Thu giọng của tôi" và "Thu tiếng cười").
 *  - decodeToWav(arrayBuffer) : file ghi âm bất kỳ (wav, mp3, m4a, webm...) -> WAV mono 16-bit, cắt khoảng lặng đầu/cuối
 *  - recordMic(maxSec, onTick) : thu micro, trả về { stop(), done: Promise<ArrayBuffer> }
 */

export function toWav(buf, { maxSec = 30, normalize = false } = {}) {
  const sr = buf.sampleRate;
  const n = Math.min(buf.length, Math.round(sr * maxSec));
  const mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels;
  }
  // cắt khoảng lặng đầu / cuối
  let a = 0;
  let b = n;
  while (a < n && Math.abs(mono[a]) < 0.01) a++;
  while (b > a && Math.abs(mono[b - 1]) < 0.01) b--;
  a = Math.max(0, a - Math.round(sr * 0.15));
  b = Math.min(n, b + Math.round(sr * 0.25));
  const pcm = mono.subarray(a, b);
  if (normalize) {
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    if (peak > 0.02) for (let i = 0; i < pcm.length; i++) pcm[i] *= 0.9 / peak;
  }
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o, s) => [...s].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + pcm.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, sr, true);
  out.setUint32(28, sr * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return { blob: new Blob([out.buffer], { type: 'audio/wav' }), sec: pcm.length / sr };
}

export async function decodeToWav(arrayBuf, opts) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const audio = await ctx.decodeAudioData(arrayBuf.slice(0));
    return toWav(audio, opts);
  } finally {
    ctx.close();
  }
}

export async function recordMic(maxSec, onTick) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const chunks = [];
  const rec = new MediaRecorder(stream);
  let left = maxSec;
  let timer = null;
  const done = new Promise((resolve) => {
    rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
    rec.onstop = async () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      resolve(await new Blob(chunks).arrayBuffer());
    };
  });
  const stop = () => rec.state !== 'inactive' && rec.stop();
  rec.start();
  const tick = () => {
    if (onTick) onTick(left);
    if (left-- <= 0) stop();
  };
  tick();
  timer = setInterval(tick, 1000);
  return { stop, done };
}
