// Personalized sound engine (WebAudio synth presets + custom uploaded audio file)

export function playReminderSound(settings, sessionCustomAudioUrl, onBlockedToast) {
  let type = settings.soundType || 'chime';
  const vol = Math.max(0, Math.min(1, (settings.volume ?? 75) / 100));
  if (type === 'mute' || vol === 0) return;

  if (type === 'custom') {
    const src = sessionCustomAudioUrl || settings.customAudioData;
    if (src) {
      try {
        const audio = new Audio(src);
        audio.volume = vol;
        audio.play().catch(() => {
          if (onBlockedToast) onBlockedToast('请先点击窗口任意位置以解锁自定义音频播放');
        });
        return;
      } catch (_e) {
        // Fall through to built-in chime if custom data URL failed
      }
    }
    type = 'chime';
  }

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq, startOffset, duration, wave = 'sine', peakGain = 0.22) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * vol), now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.03);
    };

    if (type === 'chime') {
      playTone(783.99, 0.0, 0.55, 'sine', 0.18);
      playTone(1046.5, 0.12, 0.6, 'sine', 0.16);
      playTone(1318.5, 0.24, 0.75, 'sine', 0.14);
    } else if (type === 'dingdong') {
      playTone(659.25, 0.0, 0.45, 'triangle', 0.25);
      playTone(523.25, 0.22, 0.65, 'triangle', 0.25);
    } else if (type === 'retro') {
      playTone(523.25, 0.0, 0.09, 'square', 0.12);
      playTone(659.25, 0.09, 0.09, 'square', 0.12);
      playTone(783.99, 0.18, 0.09, 'square', 0.12);
      playTone(1046.5, 0.27, 0.22, 'square', 0.14);
    } else if (type === 'zen') {
      playTone(220, 0.0, 1.2, 'sine', 0.26);
      playTone(440, 0.0, 0.9, 'sine', 0.08);
      playTone(660, 0.02, 0.12, 'triangle', 0.15);
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1800);
  } catch (_e) {}
}
