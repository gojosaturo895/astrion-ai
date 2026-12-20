/**
 * Client-side Web Audio API synthesizer fallback that produces a musical WAV backing track
 * matching the requested BPM and mood if cloud vocal/music GPUs are temporarily queued.
 */
function encodeWavMonoOrStereo(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channels = Array.from({ length: numChannels }, (_, c) =>
    buffer.getChannelData(c)
  );
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([ab], { type: "audio/wav" });
}

export async function renderSynthBackingTrack(options: {
  bpm: number;
  mood: string;
  durationSec?: number;
}): Promise<string> {
  const durationSec = Math.min(35, Math.max(12, options.durationSec ?? 22));
  const bpm = Math.min(165, Math.max(70, options.bpm || 110));
  const beatDur = 60 / bpm;
  const sampleRate = 44100;
  const offline = new OfflineAudioContext(2, Math.floor(durationSec * sampleRate), sampleRate);

  const master = offline.createGain();
  master.gain.value = 0.72;
  master.connect(offline.destination);

  const isMinor = /sad|melanchol|dark|emotional|trap|phonk|drill/i.test(
    options.mood
  );
  // 4-bar chord progressions in Hz
  const chords = isMinor
    ? [
        [220.0, 261.63, 329.63, 392.0], // Am7
        [174.61, 220.0, 261.63, 329.63], // Fmaj7
        [196.0, 246.94, 293.66, 392.0], // G6
        [164.81, 196.0, 246.94, 329.63], // Em7
      ]
    : [
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [196.0, 246.94, 293.66, 392.0], // G
        [220.0, 261.63, 329.63, 392.0], // Am7
        [174.61, 220.0, 261.63, 349.23], // Fmaj7
      ];

  const melodyScale = isMinor
    ? [440, 523.25, 587.33, 659.25, 783.99, 880]
    : [523.25, 587.33, 659.25, 783.99, 880, 1046.5];

  const totalBeats = Math.floor(durationSec / beatDur);

  // Warm pad chords every 4 beats
  for (let b = 0; b < totalBeats; b += 4) {
    const start = b * beatDur;
    const dur = Math.min(4 * beatDur, durationSec - start);
    const chord = chords[Math.floor(b / 4) % chords.length];

    for (const freq of chord) {
      const osc = offline.createOscillator();
      const gain = offline.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.09, start + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }

    // Sub bass root
    const bassOsc = offline.createOscillator();
    const bassGain = offline.createGain();
    bassOsc.type = "sine";
    bassOsc.frequency.setValueAtTime(chord[0] / 2, start);
    bassGain.gain.setValueAtTime(0.001, start);
    bassGain.gain.linearRampToValueAtTime(0.24, start + 0.05);
    bassGain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    bassOsc.connect(bassGain);
    bassGain.connect(master);
    bassOsc.start(start);
    bassOsc.stop(start + dur + 0.02);
  }

  // Kick, snare, and arpeggiated lead per beat
  for (let b = 0; b < totalBeats; b++) {
    const t = b * beatDur;
    if (b % 2 === 0) {
      const kickOsc = offline.createOscillator();
      const kickGain = offline.createGain();
      kickOsc.type = "sine";
      kickOsc.frequency.setValueAtTime(145, t);
      kickOsc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      kickGain.gain.setValueAtTime(0.45, t);
      kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      kickOsc.connect(kickGain);
      kickGain.connect(master);
      kickOsc.start(t);
      kickOsc.stop(t + 0.2);
    } else {
      // Snare / clap noise burst
      const noiseLen = Math.floor(sampleRate * 0.11);
      const noiseBuf = offline.createBuffer(1, noiseLen, sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) data[i] = Math.random() * 2 - 1;
      const src = offline.createBufferSource();
      src.buffer = noiseBuf;
      const filter = offline.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = 1100;
      const snareGain = offline.createGain();
      snareGain.gain.setValueAtTime(0.16, t);
      snareGain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      src.connect(filter);
      filter.connect(snareGain);
      snareGain.connect(master);
      src.start(t);
    }

    // Melody pluck
    const noteFreq = melodyScale[(b * 3 + Math.floor(b / 4)) % melodyScale.length];
    const leadOsc = offline.createOscillator();
    const leadGain = offline.createGain();
    leadOsc.type = "sine";
    leadOsc.frequency.setValueAtTime(noteFreq, t);
    leadGain.gain.setValueAtTime(0.001, t);
    leadGain.gain.linearRampToValueAtTime(0.11, t + 0.02);
    leadGain.gain.exponentialRampToValueAtTime(0.001, t + beatDur * 0.75);
    leadOsc.connect(leadGain);
    leadGain.connect(master);
    leadOsc.start(t);
    leadOsc.stop(t + beatDur * 0.8);
  }

  const rendered = await offline.startRendering();
  const wavBlob = encodeWavMonoOrStereo(rendered);
  return URL.createObjectURL(wavBlob);
}
