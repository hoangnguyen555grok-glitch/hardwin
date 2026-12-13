const MIN_GAIN = 0.25;
const MAX_GAIN = 4;
const DEFAULT_PEAK = 0.88;

export function encodePcmWav(audioBuffer, targetPeak = DEFAULT_PEAK) {
  const channels = Number(audioBuffer?.numberOfChannels);
  const frames = Number(audioBuffer?.length);
  const sampleRate = Number(audioBuffer?.sampleRate);
  if (!Number.isInteger(channels) || channels < 1 || channels > 2 ||
      !Number.isInteger(frames) || frames < 1 ||
      !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new TypeError("Dữ liệu âm thanh không hợp lệ để xuất WAV.");
  }
  const peakTarget = Number.isFinite(targetPeak) ? Math.max(0.1, Math.min(0.98, targetPeak)) : DEFAULT_PEAK;
  const channelData = Array.from({ length: channels }, (_, channel) => audioBuffer.getChannelData(channel));
  if (channelData.some(samples => !samples || samples.length !== frames)) {
    throw new TypeError("Số mẫu âm thanh không khớp.");
  }

  let peak = 0;
  for (const samples of channelData) {
    for (let i = 0; i < frames; i += 1) {
      const value = Number.isFinite(samples[i]) ? samples[i] : 0;
      peak = Math.max(peak, Math.abs(value));
    }
  }
  const gain = peak > 0 ? Math.max(MIN_GAIN, Math.min(MAX_GAIN, peakTarget / peak)) : 1;
  const dataBytes = frames * channels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset, value) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const raw = Number.isFinite(channelData[channel][frame]) ? channelData[channel][frame] : 0;
      const sample = Math.max(-1, Math.min(1, raw * gain));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return buffer;
}

export async function enhanceSpeechBlob(blob) {
  if (!blob || typeof blob.arrayBuffer !== "function" || blob.size < 1) {
    throw new TypeError("Không có file âm thanh hợp lệ để làm rõ.");
  }
  const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
  const OfflineContextCtor = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!AudioContextCtor || !OfflineContextCtor) {
    throw new Error("Trình duyệt chưa hỗ trợ xử lý âm thanh nâng cao.");
  }

  const decoder = new AudioContextCtor();
  let decoded;
  try {
    decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  } finally {
    try {
      if (typeof decoder.close === "function") await decoder.close();
    } catch {
      // Some browsers reject close() if decoding already closed the context.
    }
  }
  if (!decoded?.length || decoded.numberOfChannels < 1 || decoded.numberOfChannels > 2) {
    throw new Error("Định dạng âm thanh này chưa được hỗ trợ để làm rõ.");
  }

  const offline = new OfflineContextCtor(decoded.numberOfChannels, decoded.length, decoded.sampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;

  // Gentle voice-focused EQ: remove low rumble/mud and add a little consonant presence.
  const highPass = offline.createBiquadFilter();
  highPass.type = "highpass";
  highPass.frequency.value = 78;
  highPass.Q.value = 0.707;

  const mudCut = offline.createBiquadFilter();
  mudCut.type = "peaking";
  mudCut.frequency.value = 250;
  mudCut.Q.value = 0.9;
  mudCut.gain.value = -1.5;

  const presence = offline.createBiquadFilter();
  presence.type = "peaking";
  presence.frequency.value = 2800;
  presence.Q.value = 0.85;
  presence.gain.value = 2.2;

  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -23;
  compressor.knee.value = 12;
  compressor.ratio.value = 2.1;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.14;

  source.connect(highPass);
  highPass.connect(mudCut);
  mudCut.connect(presence);
  presence.connect(compressor);
  compressor.connect(offline.destination);
  source.start(0);

  const rendered = await offline.startRendering();
  return new Blob([encodePcmWav(rendered)], { type: "audio/wav" });
}
