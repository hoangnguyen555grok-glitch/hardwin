'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

function makeWavBuffer(frequency, amplitude = .38) {
  const sampleRate = 22050, sampleCount = sampleRate;
  const buffer = Buffer.alloc(44 + sampleCount * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + sampleCount * 2, 4);
  buffer.write('WAVE', 8); buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(sampleCount * 2, 40);
  for (let index = 0; index < sampleCount; index++) {
    const envelope = Math.min(1, index / 500, (sampleCount - index) / 500);
    const value = Math.max(-1, Math.min(1,
      Math.sin(2 * Math.PI * frequency * index / sampleRate) * amplitude * envelope
    ));
    buffer.writeInt16LE(Math.round(value * 32767), 44 + index * 2);
  }
  return buffer;
}

test('GEED browser pipeline rigs six parts, deforms mesh, syncs lips/audio, and exports a playable two-scene film', { timeout: 180000 }, async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required']
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  try {
    await page.addInitScript(() => {
      try { localStorage.clear(); sessionStorage.clear(); } catch {}
    });
    await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#stage', { state: 'visible', timeout: 20000 });
    await page.waitForFunction(() => !!window.GeedHardwinBridge, null, { timeout: 20000 }).catch(() => {});
    const bridgeReady = await page.evaluate(() => !!window.GeedHardwinBridge);
    assert.equal(bridgeReady, true, 'the editor bridge initializes in the real browser');

    const svg = color => Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect x="4" y="4" width="120" height="120" rx="18" fill="' + color + '"/><circle cx="64" cy="52" r="23" fill="#fff" opacity=".28"/></svg>'
    );
    const imageParts = [
      ['head.svg', '#f4bd79', 640, 150, 90, 100],
      ['torso.svg', '#4386c8', 640, 330, 120, 170],
      ['left-arm.svg', '#db8066', 550, 325, 58, 140],
      ['right-arm.svg', '#db8066', 730, 325, 58, 140],
      ['left-leg.svg', '#4c9b75', 610, 525, 65, 150],
      ['right-leg.svg', '#4c9b75', 670, 525, 65, 150]
    ];
    await page.evaluate(() => {
      const initialLayers = window.GeedHardwinBridge.getStatus().layers;
      for (const layer of initialLayers) {
        if (!window.GeedHardwinBridge.getStatus().layers.some(item => item.id === layer.id)) continue;
        window.GeedHardwinBridge.selectLayer({ layerId: layer.id });
        window.GeedHardwinBridge.deleteSelected();
      }
      window.GeedHardwinBridge.setTimeline({ durationSeconds: 1, fps: 60 });
    });
    for (let index = 0; index < imageParts.length; index++) {
      const [name, color] = imageParts[index];
      await page.locator('#imageInput').setInputFiles({
        name, mimeType: 'image/svg+xml', buffer: svg(color)
      });
      await page.waitForFunction(expected => {
        const status = window.GeedHardwinBridge.getStatus();
        return status.layers.filter(layer => layer.type === 'image').length >= expected;
      }, index + 1, { timeout: 10000 });
    }

    const imageIds = await page.evaluate(() => {
      const status = window.GeedHardwinBridge.getStatus();
      return {
        head: status.layers.find(layer => /head/i.test(layer.name))?.id,
        torso: status.layers.find(layer => /torso/i.test(layer.name))?.id,
        leftArm: status.layers.find(layer => /left-arm/i.test(layer.name))?.id,
        rightArm: status.layers.find(layer => /right-arm/i.test(layer.name))?.id,
        leftLeg: status.layers.find(layer => /left-leg/i.test(layer.name))?.id,
        rightLeg: status.layers.find(layer => /right-leg/i.test(layer.name))?.id
      };
    });
    assert.ok(Object.values(imageIds).every(Boolean), 'all six test image parts are present');

    const transforms = [
      ['head', 640, 150, 90, 100],
      ['torso', 640, 330, 120, 170],
      ['leftArm', 550, 325, 58, 140],
      ['rightArm', 730, 325, 58, 140],
      ['leftLeg', 610, 525, 65, 150],
      ['rightLeg', 670, 525, 65, 150]
    ];
    for (const [part, x, y, width, height] of transforms) {
      await page.evaluate(({ id, x, y, width, height }) => {
        window.GeedHardwinBridge.selectLayer({ layerId: id });
        window.GeedHardwinBridge.transformSelected({ x, y, width, height });
      }, { id: imageIds[part], x, y, width, height });
    }

    const rigAttempt = await page.evaluate(ids => {
      try {
        return { ok: true, result: window.GeedHardwinBridge.manualCharacterRig({
          headId: ids.head, torsoId: ids.torso, leftArmId: ids.leftArm,
          rightArmId: ids.rightArm, leftLegId: ids.leftLeg, rightLegId: ids.rightLeg
        }) };
      } catch (error) {
        return {
          ok: false, error: error.message,
          toast: document.getElementById('toast')?.textContent || '',
          layers: window.GeedHardwinBridge.getStatus().layers
        };
      }
    }, imageIds);
    assert.equal(rigAttempt.ok, true, 'manual rig diagnostic: ' + JSON.stringify(rigAttempt));
    const rig = rigAttempt.result;
    assert.equal(rig.created.partCount, 6);
    assert.equal(rig.created.boneCount, 11);

    const mesh = await page.evaluate(() => window.GeedHardwinBridge.meshSkinning());
    assert.equal(mesh.created.meshCount, 6);
    const ikReady = await page.evaluate(() => window.GeedHardwinBridge.activateCharacterIK());
    assert.equal(ikReady.ok, true);
    const afterMesh = await page.evaluate(() => {
      const stage = document.getElementById('stage');
      return Array.from(stage.getContext('2d', { willReadFrequently: true })
        .getImageData(0, 0, stage.width, stage.height).data);
    });
    const leafId = await page.evaluate(() =>
      window.GeedHardwinBridge.getStatus().bones.find(bone => bone.name.includes('leftForearm'))?.id
    );
    assert.ok(leafId, 'left forearm IK endpoint exists');
    const ik = await page.evaluate(id => window.GeedHardwinBridge.solveBoneIK({
      boneId: id, targetX: 560, targetY: 360
    }), leafId);
    assert.equal(ik.ok, true);
    assert.ok(Math.hypot(ik.actualTip.x - 560, ik.actualTip.y - 360) < 12,
      'IK places the connected chain close to its requested target');
    const afterIK = await page.evaluate(() => {
      const stage = document.getElementById('stage');
      return Array.from(stage.getContext('2d', { willReadFrequently: true })
        .getImageData(0, 0, stage.width, stage.height).data);
    });
    let pixelDiff = 0;
    for (let index = 0; index < Math.min(afterMesh.length, afterIK.length); index += 32) {
      if (afterMesh[index] !== afterIK[index] ||
          afterMesh[index + 1] !== afterIK[index + 1] ||
          afterMesh[index + 2] !== afterIK[index + 2]) pixelDiff++;
    }
    assert.ok(pixelDiff > 20, 'IK motion changes the rendered skinned character pixels');

    await page.evaluate(id => window.GeedHardwinBridge.selectLayer({ layerId: id }), imageIds.head);
    await page.locator('#addFaceRig').click();
    await page.waitForFunction(() =>
      window.GeedHardwinBridge.getStatus().layers.some(layer => layer.type === 'face'),
      null, { timeout: 10000 }
    );
    const faceId = await page.evaluate(() =>
      window.GeedHardwinBridge.getStatus().layers.find(layer => layer.type === 'face')?.id
    );
    const voiceWav = makeWavBuffer(220, .38);
    const musicWav = makeWavBuffer(440, .2);
    await page.locator('#audioInput').setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: voiceWav });
    await page.waitForFunction(() => window.GeedHardwinBridge.getStatus().audioTracks.length >= 1);
    const voiceId = await page.evaluate(() => window.GeedHardwinBridge.getStatus().audioTracks[0].id);
    await page.locator('#audioInput').setInputFiles({ name: 'music.wav', mimeType: 'audio/wav', buffer: musicWav });
    await page.waitForFunction(() => window.GeedHardwinBridge.getStatus().audioTracks.length >= 2);

    const musicId = await page.evaluate(() => window.GeedHardwinBridge.getStatus().audioTracks[1].id);
    const waveformAction = await page.evaluate(id => window.GeedHardwinBridge.executeAgentAction({
      tool: 'analyzeAudioWaveform', args: { layerId: id, buckets: 64 }
    }), voiceId);
    assert.equal(waveformAction.verified, true, 'MCP waveform analysis is verified by the browser bridge');
    assert.equal(waveformAction.result.samples.length, 64);
    assert.ok(waveformAction.result.durationSeconds >= .99);
    await page.waitForFunction(() => [...document.querySelectorAll('.audio-waveform')].some(canvas => canvas.width > 0));
    const mixAction = await page.evaluate(({ voiceId, musicId }) => window.GeedHardwinBridge.executeAgentAction({
      tool: 'applyAudioMix',
      args: { tracks: [
        { layerId: voiceId, volume: .72, fadeInSeconds: .2, fadeOutSeconds: .3 },
        { layerId: musicId, volume: .55, fadeInSeconds: .1, fadeOutSeconds: .1 }
      ], master: { enabled: true, gain: 1, thresholdDb: -6, ratio: 2, kneeDb: 12, attackSeconds: .003, releaseSeconds: .25 } }
    }), { voiceId, musicId });
    assert.equal(mixAction.verified, true, 'batch multi-track mix is verified as one action');
    assert.equal(mixAction.result.updatedTracks.length, 2);
    assert.equal(mixAction.result.updatedTracks.find(track => track.layerId === voiceId).volume, .72);
    assert.equal(mixAction.result.updatedTracks.find(track => track.layerId === musicId).volume, .55);
    assert.equal(mixAction.result.masterSettings.enabled, true);
    assert.equal(mixAction.result.masterSettings.ratio, 2);

    await page.route('**/lib/korvatts-browser.mjs', route => route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `export async function loadKorvaTts(){return {backend:"TEST-WASM",sampleRate:22050,async synthesize(){const rate=22050,count=rate,buffer=new ArrayBuffer(44+count*2),view=new DataView(buffer);const str=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i))};str(0,"RIFF");view.setUint32(4,36+count*2,true);str(8,"WAVE");str(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,"data");view.setUint32(40,count*2,true);for(let i=0;i<count;i++)view.setInt16(44+i*2,Math.round(Math.sin(2*Math.PI*220*i/rate)*9000),true);return new Blob([buffer],{type:"audio/wav"})}}}`
    }));
    const ttsAction = await page.evaluate(() => window.GeedHardwinBridge.executeAgentAction({
      tool: 'generateVoiceTrack', args: { text: 'Xin chào, đây là giọng đọc thử nghiệm.', speed: 1.05, steps: 8 }
    }));
    assert.equal(ttsAction.verified, true, 'local TTS creates and verifies a normal timeline audio layer');
    assert.ok(ttsAction.result.trackId);
    assert.equal(ttsAction.result.backend, 'TEST-WASM');
    assert.ok(ttsAction.result.durationSeconds >= .99);

    await page.evaluate(id => window.GeedHardwinBridge.selectLayer({ layerId: id }), faceId);
    await page.waitForSelector('#faceAudioSource', { state: 'visible', timeout: 10000 });
    await page.waitForFunction(id => {
      const select = document.getElementById('faceAudioSource');
      return !!select && [...select.options].some(option => option.value === id);
    }, voiceId, { timeout: 10000 });
    await page.locator('#faceAudioSource').selectOption(voiceId);
    await page.locator('#faceTranscript').fill('Mình đang thử nghiệm khẩu hình tiếng Việt.');
    await page.locator('#faceGenerateVisemes').click();
    await page.locator('#faceSubtitleText').fill(
      '1\n00:00:00,000 --> 00:00:01,000\nMình đang thử nghiệm khẩu hình tiếng Việt.'
    );
    await page.locator('#faceGenerateSubtitles').click();
    await page.locator('#faceGenerateLipSync').click();
    await page.waitForFunction(() => {
      const button = document.getElementById('faceGenerateLipSync');
      return !!button && !button.disabled && button.textContent.includes('Tạo khẩu hình theo thoại');
    }, null, { timeout: 15000 });
    const faceStatus = await page.evaluate(id => {
      const layer = window.GeedHardwinBridge.getStatus().layers.find(item => item.id === id);
      return { keyframes: layer?.keyframes?.length || 0 };
    }, faceId);
    assert.ok(faceStatus.keyframes > 5, 'the face rig receives subtitle visemes and audio waveform keyframes');

    await page.evaluate(() => window.GeedHardwinBridge.createCircle({
      name: 'Scene one marker', x: 180, y: 180, radius: 55, color: '#ff2020'
    }));
    await page.locator('#addScene').click();
    await page.evaluate(() => window.GeedHardwinBridge.setTimeline({ durationSeconds: 1, fps: 60 }));
    await page.evaluate(() => window.GeedHardwinBridge.createCircle({
      name: 'Scene two marker', x: 180, y: 180, radius: 55, color: '#203cff'
    }));
    await page.locator('#audioInput').setInputFiles({ name: 'scene-two-voice.wav', mimeType: 'audio/wav', buffer: voiceWav });
    await page.waitForFunction(() => window.GeedHardwinBridge.getStatus().audioTracks.length === 1);
    const projectStatus = await page.evaluate(() => window.GeedHardwinBridge.getStatus());
    assert.equal(projectStatus.sceneCount, 2);
    const sceneDurations = projectStatus.sceneDurations.map(item => item.durationSeconds);
    assert.equal(sceneDurations.length, 2);
    assert.ok(sceneDurations.every(duration => duration >= 1));
    const expectedDuration = sceneDurations.reduce((sum, duration) => sum + duration, 0);
    assert.equal(projectStatus.totalDurationSeconds, expectedDuration);
    assert.equal(projectStatus.audioTracks.length, 1, 'the active scene has its own audio track');

    await page.evaluate(() => {
      document.getElementById('exportVideoFormat').value = 'webm';
      document.getElementById('exportVideoFps').value = '24';
      document.getElementById('exportScale').value = '0.5';
      document.getElementById('exportQuality').value = 'compact';
    });
    await page.locator('#openVideoPreview').click();
    await page.waitForFunction(() => {
      const dialog = document.getElementById('videoPreviewDialog');
      const video = document.getElementById('finishedVideo');
      return !!dialog?.open && !!video && video.readyState >= 1;
    }, null, { timeout: 60000 });

    const preview = await page.evaluate(async () => {
      const video = document.getElementById('finishedVideo');
      return {
        duration: video.duration,
        seekableEnd: video.seekable.length ? video.seekable.end(video.seekable.length - 1) : null,
        width: video.videoWidth,
        height: video.videoHeight,
        size: await fetch(video.currentSrc).then(response => response.blob()).then(blob => blob.size),
        audioInfo: document.getElementById('videoPreviewAudioInfo').textContent,
        videoInfo: document.getElementById('videoPreviewInfo').textContent,
        exportTrace: window.__geedLastExportSceneTrace || [],
        exportFps: window.__geedLastExportFps || 0
      };
    });
    assert.ok(preview.width >= 640 && preview.height >= 360 && preview.size > 10000,
      'exported video contains encoded frames at a valid resolution');
    assert.match(preview.audioInfo, /Có 1 track âm thanh/);
    assert.match(preview.videoInfo, /WebM|MP4/);
    assert.deepEqual(preview.exportTrace.map(item => item.index), [0, 1],
      'the exporter renders every scene exactly once and in order: ' + JSON.stringify(preview.exportTrace));
    assert.ok(preview.exportTrace[0].markers.some(item => item.name === 'Scene one marker' && item.color === '#ff2020'));
    assert.ok(preview.exportTrace[1].markers.some(item => item.name === 'Scene two marker' && item.color === '#203cff'));
    assert.ok(preview.exportFps >= 1 && preview.exportFps <= 24, 'the preview reports a valid effective export frame rate');

    const playback = await page.evaluate(async sceneDurations => {
      const video = document.getElementById('finishedVideo');
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioContext.createMediaElementSource(video);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser); analyser.connect(audioContext.destination);
      const waitUntil = async target => {
        const deadline = performance.now() + 15000;
        while (video.currentTime + .015 < target && performance.now() < deadline) {
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        if (video.currentTime + .015 < target) {
          throw new Error('Video playback did not reach ' + target + 's; current=' + video.currentTime);
        }
      };
      const pixel = () => {
        context.drawImage(video, 0, 0);
        return Array.from(context.getImageData(90, 90, 1, 1).data);
      };
      const mouthRegion = () => {
        context.drawImage(video, 0, 0);
        return context.getImageData(300, 55, 40, 45).data;
      };
      const frameAudit = [];
      let auditActive = true;
      const auditNextFrame = () => {
        if (!auditActive || typeof video.requestVideoFrameCallback !== 'function') return;
        video.requestVideoFrameCallback((_now, metadata) => {
          if (!auditActive) return;
          context.drawImage(video, 0, 0);
          const sample = context.getImageData(0, 0, 8, 8).data;
          let checksum = 0;
          for (let index = 0; index < sample.length; index += 4) checksum += sample[index] + sample[index + 1] + sample[index + 2];
          const marker = Array.from(context.getImageData(90, 90, 1, 1).data);
          const mouth = context.getImageData(300, 55, 40, 45).data;
          let mouthChecksum = 0;
          for (let index = 0; index < mouth.length; index += 4) mouthChecksum += mouth[index] + mouth[index + 1] + mouth[index + 2];
          frameAudit.push({ mediaTime: metadata.mediaTime, checksum, marker, mouthChecksum });
          auditNextFrame();
        });
      };
      video.pause(); video.currentTime = 0; video.muted = false; video.volume = 1;
      await audioContext.resume();
      await video.play();
      auditNextFrame();
      await waitUntil(.12);
      const firstScenePixel = pixel();
      const mouthStart = mouthRegion();
      await waitUntil(.3);
      analyser.fftSize = 8192;
      const audioSamples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(audioSamples);
      const rms = Math.sqrt(audioSamples.reduce((sum, value) => sum + value * value, 0) / audioSamples.length);
      const frequencySamples = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(frequencySamples);
      const frequencyResolution = audioContext.sampleRate / analyser.fftSize;
      const peakNear = target => {
        let peak = -Infinity;
        const first = Math.max(0, Math.floor((target - 24) / frequencyResolution));
        const last = Math.min(frequencySamples.length - 1, Math.ceil((target + 24) / frequencyResolution));
        for (let bin = first; bin <= last; bin++) peak = Math.max(peak, frequencySamples[bin]);
        return peak;
      };
      const voicePeakDb = peakNear(220);
      const musicPeakDb = peakNear(440);
      await waitUntil(.72);
      const mouthEnd = mouthRegion();
      let mouthDiff = 0;
      for (let index = 0; index < mouthStart.length; index += 4) {
        if (mouthStart[index] !== mouthEnd[index] ||
            mouthStart[index + 1] !== mouthEnd[index + 1] ||
            mouthStart[index + 2] !== mouthEnd[index + 2]) mouthDiff++;
      }
      const secondSceneTime = Math.max(.12, video.duration - .08);
      await waitUntil(secondSceneTime);
      const secondScenePixel = pixel();
      const endedTime = await new Promise(resolve => {
        if (video.ended) { resolve(video.currentTime); return; }
        const timer = setTimeout(() => resolve(null), 15000);
        video.addEventListener('ended', () => {
          clearTimeout(timer);
          resolve(video.currentTime);
        }, { once: true });
      });
      const currentTime = video.currentTime;
      const durationProperty = video.duration;
      auditActive = false;
      video.pause();
      await audioContext.close();
      return { rms, voicePeakDb, musicPeakDb, mouthDiff, firstScenePixel, secondScenePixel, endedTime, currentTime, durationProperty, frameAudit };
    }, sceneDurations);
    assert.ok(Number.isFinite(playback.endedTime) &&
      Math.abs(playback.endedTime - expectedDuration) <= .25,
      'actual playback duration mismatch: ' + JSON.stringify({ preview, playback, expectedDuration, sceneDurations }));
    assert.ok(playback.firstScenePixel[0] > playback.firstScenePixel[2] * 1.5,
      'the first scene marker is visible before the second scene');
    assert.ok(playback.secondScenePixel[2] > playback.secondScenePixel[0] * 1.5,
      'the second scene marker appears after the first scene');
    assert.ok(playback.mouthDiff > 10,
      'the exported character face changes mouth/viseme pixels during the spoken line');
    assert.ok(playback.rms > .0005, 'the exported soundtrack contains audible mixed samples: ' + JSON.stringify({ preview, playback }));
    assert.ok(playback.voicePeakDb > -55, 'the dialogue frequency is present in the exported mix: ' + JSON.stringify(playback));
    assert.ok(playback.musicPeakDb > -55, 'the music frequency is present alongside dialogue: ' + JSON.stringify(playback));
    console.log('GEED acceptance metrics:', JSON.stringify({ exportFps: preview.exportFps, videoDuration: playback.durationProperty, decodedFrames: playback.frameAudit.length, audioRms: playback.rms, dialoguePeakDb: playback.voicePeakDb, musicPeakDb: playback.musicPeakDb, mouthDiff: playback.mouthDiff, sceneTrace: preview.exportTrace }));
    assert.ok(playback.currentTime > .2, 'the exported video actually plays and advances');
    assert.ok(playback.frameAudit.length >= 2, 'the complete exported film presents multiple decoded frames');
    assert.ok(playback.frameAudit.every((item, index, all) => index === 0 || item.mediaTime >= all[index - 1].mediaTime),
      'decoded film frames remain in chronological order');
    const redFrame = playback.frameAudit.find(item => item.marker[0] > item.marker[2] * 1.5);
    const blueFrame = playback.frameAudit.find(item => item.marker[2] > item.marker[0] * 1.5);
    assert.ok(redFrame && blueFrame, 'the decoded film contains both scene markers in its frame stream');
    assert.ok(redFrame.mediaTime < blueFrame.mediaTime, 'the second scene appears after the first in the exported film');
    assert.deepEqual(pageErrors, [], 'the browser pipeline has no uncaught JavaScript errors');
  } finally {
    await browser.close();
  }
});
