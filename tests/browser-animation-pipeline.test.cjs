'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

test('GEED browser pipeline rigs six parts, deforms mesh, syncs lips/audio, and exports a playable two-scene film', { timeout: 120000 }, async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required']
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });

  try {
    await page.addInitScript(() => {
      try { localStorage.clear(); sessionStorage.clear(); } catch {}
    });
    await page.goto('http://127.0.0.1:4173/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#stage', { state: 'visible', timeout: 20000 });
    const runtime = await page.evaluate(() => ({
      readyState: document.readyState,
      title: document.title,
      makeObject: typeof makeObject,
      createManualCharacterRig: typeof createManualCharacterRig,
      createCharacterMeshSkinning: typeof createCharacterMeshSkinning,
      exportVideo: typeof exportVideo,
      inlineScripts: [...document.scripts].map(script => ({ type: script.type, src: script.src || 'inline' }))
    }));
    assert.equal(runtime.makeObject, 'function',
      'editor runtime must initialize: ' + JSON.stringify({ runtime, pageErrors, consoleErrors }));

    const setup = await page.evaluate(async () => {
      sceneIndex = 0;
      frame = 0;
      scenes.splice(1);
      scene().objects.splice(0);
      DURATION = 1;
      MAX = FPS * DURATION;
      scene().durationSeconds = 1;
      scene().workArea = { start: 0, end: MAX };

      const svgData = color => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect x="4" y="4" width="120" height="120" rx="18" fill="' + color + '"/><circle cx="64" cy="52" r="23" fill="#fff" opacity=".28"/></svg>'
      );
      const definitions = [
        ['head', 'manualRigHead', 'Head', '#f4bd79', 640, 150, 90, 100],
        ['torso', 'manualRigTorso', 'Torso', '#4386c8', 640, 330, 120, 170],
        ['leftArm', 'manualRigLeftArm', 'Left arm', '#db8066', 550, 325, 58, 140],
        ['rightArm', 'manualRigRightArm', 'Right arm', '#db8066', 730, 325, 58, 140],
        ['leftLeg', 'manualRigLeftLeg', 'Left leg', '#4c9b75', 610, 525, 65, 150],
        ['rightLeg', 'manualRigRightLeg', 'Right leg', '#4c9b75', 670, 525, 65, 150]
      ];
      const parts = {};
      for (const [key, selector, name, color, x, y, width, height] of definitions) {
        const src = svgData(color);
        const img = new Image();
        img.src = src;
        await img.decode();
        parts[key] = makeObject('image', {
          name, src, dataUrl: src, img, x, y, width, height,
          visible: true, locked: false
        });
        const select = document.getElementById(selector);
        select.innerHTML = '';
        const option = document.createElement('option');
        option.value = parts[key].id;
        option.textContent = name;
        select.append(option);
        select.value = parts[key].id;
      }

      const rigCreated = createManualCharacterRig();
      if (!rigCreated) throw new Error('Manual six-part rig creation returned false');
      const meshCreated = createCharacterMeshSkinning();
      if (!meshCreated) throw new Error('Mesh Skinning creation returned false');
      const character = characterCutoutFindContext(true);
      const meshSummary = character.parts.map(part => ({
        part: part.characterPart,
        enabled: !!part.meshSkinning?.enabled,
        vertices: part.meshSkinning?.vertices?.length || 0,
        columns: part.meshSkinning?.columns || 0,
        rows: part.meshSkinning?.rows || 0
      }));

      const stage = document.getElementById('stage');
      const stageContext = stage.getContext('2d', { willReadFrequently: true });
      const ikReady = activateCharacterIK();
      const beforePixels = stageContext.getImageData(0, 0, stage.width, stage.height).data;
      const leaf = objects().find(item => item.type === 'bone' && item.name === 'leftForearm');
      const chain = getBoneChain(leaf);
      const pose = boneChainPose(chain);
      const beforeTip = boneTipWorld(leaf, frame);
      const target = { x: beforeTip.x + 18, y: beforeTip.y - 14 };
      const ikApplied = solveBoneChainIK({
        boneIds: chain.map(item => item.id),
        pose: pose.points,
        lengths: pose.lengths
      }, target);
      renderAll();
      const afterTip = boneTipWorld(leaf, frame);
      const afterPixels = stageContext.getImageData(0, 0, stage.width, stage.height).data;
      let pixelDiff = 0;
      for (let index = 0; index < beforePixels.length; index += 32) {
        if (beforePixels[index] !== afterPixels[index] ||
            beforePixels[index + 1] !== afterPixels[index + 1] ||
            beforePixels[index + 2] !== afterPixels[index + 2]) pixelDiff++;
      }

      const makeWav = (frequency, amplitude = .38) => {
        const sampleRate = 22050, sampleCount = sampleRate;
        const buffer = new ArrayBuffer(44 + sampleCount * 2);
        const view = new DataView(buffer);
        const write = (offset, value) => {
          for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
        };
        write(0, 'RIFF'); view.setUint32(4, 36 + sampleCount * 2, true); write(8, 'WAVE');
        write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
        view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true);
        view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, sampleCount * 2, true);
        for (let index = 0; index < sampleCount; index++) {
          const envelope = Math.min(1, index / 500, (sampleCount - index) / 500);
          const value = Math.max(-1, Math.min(1, Math.sin(2 * Math.PI * frequency * index / sampleRate) * amplitude * envelope));
          view.setInt16(44 + index * 2, Math.round(value * 32767), true);
        }
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        return 'data:audio/wav;base64,' + btoa(binary);
      };
      const voiceData = makeWav(220);
      const musicData = makeWav(440, .2);
      const voice = makeObject('audio', {
        name: 'Voice test', dataUrl: voiceData, audioStartFrame: 0,
        audioOffsetFrame: 0, outFrame: MAX, volume: .72,
        fadeInFrames: 6, fadeOutFrames: 6
      });
      makeObject('audio', {
        name: 'Music test', dataUrl: musicData, audioStartFrame: 0,
        audioOffsetFrame: 0, outFrame: MAX, volume: .24,
        fadeInFrames: 6, fadeOutFrames: 6
      });
      const face = makeObject('face', {
        name: 'Lip sync test face', x: 960, y: 160, width: 170, height: 170
      });
      const subtitleResult = createSubtitleVisemeKeys(
        face,
        voice.id,
        '1\n00:00:00,000 --> 00:00:01,000\nMình đang thử nghiệm khẩu hình tiếng Việt.'
      );
      const lipResult = await generateFaceLipSync(face, voice.id);
      const visemeCount = face.keys.filter(key => ['A', 'E', 'I', 'O', 'U', 'M', 'F', 'L'].includes(key.state.mouthShape)).length;
      const openMouthCount = face.keys.filter(key => Number(key.state.mouthOpen) > .05).length;
      makeObject('circle', {
        name: 'Scene one marker', x: 180, y: 180, width: 110, height: 110, color: '#ff2020'
      });

      scenes.push({
        name: 'Scene 02',
        objects: [],
        camera: defaultCamera(),
        workArea: { start: 0, end: MAX },
        durationSeconds: 1
      });
      sceneIndex = 1;
      frame = 0;
      DURATION = 1;
      MAX = FPS * DURATION;
      scene().durationSeconds = 1;
      scene().workArea = { start: 0, end: MAX };
      makeObject('rect', {
        name: 'Scene two marker', x: 180, y: 180, width: 110, height: 110, color: '#203cff'
      });
      makeObject('text', {
        name: 'Scene two title', text: 'SCENE TWO', x: 640, y: 100,
        width: 420, height: 80, fontSize: 62, color: '#ffffff'
      });
      makeObject('audio', {
        name: 'Scene two voice', dataUrl: voiceData, audioStartFrame: 0,
        audioOffsetFrame: 0, outFrame: MAX, volume: .68,
        fadeInFrames: 4, fadeOutFrames: 4
      });

      const players = scenes.flatMap(item =>
        item.objects.filter(object => object.type === 'audio').map(createAudioPlayer).filter(Boolean)
      );
      await Promise.all(players.map(player => player.readyState >= 2 ? Promise.resolve() : new Promise(resolve => {
        const done = () => resolve();
        player.addEventListener('canplaythrough', done, { once: true });
        player.addEventListener('error', done, { once: true });
        setTimeout(done, 4000);
      })));
      renderAll();
      document.getElementById('exportVideoFps').value = '24';
      document.getElementById('exportVideoFormat').value = 'webm';
      return {
        rigCreated, meshCreated, ikReady, ikApplied,
        partCount: character.parts.length,
        boneCount: Object.keys(character.rig.bones).length,
        meshSummary, beforeTip, afterTip, target, pixelDiff,
        subtitleCues: subtitleResult.cues,
        lipSyncKeyframes: lipResult.keyframes,
        visemeCount, openMouthCount,
        sceneCount: scenes.length,
        audioPlayerCount: players.length
      };
    });

    assert.equal(setup.rigCreated, true, 'the six-part manual rig is created');
    assert.equal(setup.meshCreated, true, 'Mesh Skinning is created for the complete character');
    assert.equal(setup.partCount, 6);
    assert.equal(setup.boneCount, 11);
    assert.equal(setup.meshSummary.length, 6);
    assert.ok(setup.meshSummary.every(item => item.enabled && item.vertices >= 99),
      'all six parts receive a dense enabled skinning mesh');
    assert.equal(setup.ikReady, true, 'IK Control activates in the editor');
    assert.equal(setup.ikApplied, true, 'the connected arm chain accepts an IK target');
    assert.ok(Math.hypot(setup.afterTip.x - setup.beforeTip.x, setup.afterTip.y - setup.beforeTip.y) > 1,
      'IK changes the actual forearm endpoint');
    assert.ok(setup.pixelDiff > 20, 'posed Mesh Skinning changes rendered character pixels');
    assert.equal(setup.subtitleCues, 1);
    assert.ok(setup.lipSyncKeyframes > 0 && setup.visemeCount > 0 && setup.openMouthCount > 0,
      'Vietnamese visemes and waveform mouth-open keys coexist');
    assert.equal(setup.sceneCount, 2);
    assert.equal(setup.audioPlayerCount, 3, 'voice and music tracks are prepared across both scenes');

    await page.locator('#openVideoPreview').click();
    await page.waitForFunction(() => {
      const dialog = document.getElementById('videoPreviewDialog');
      const video = document.getElementById('finishedVideo');
      return !!dialog?.open && !!video && video.readyState >= 1;
    }, null, { timeout: 20000 });

    const preview = await page.evaluate(() => ({
      duration: document.getElementById('finishedVideo').duration,
      width: document.getElementById('finishedVideo').videoWidth,
      height: document.getElementById('finishedVideo').videoHeight,
      size: finishedPreviewBlob?.size || 0,
      audioInfo: document.getElementById('videoPreviewAudioInfo').textContent,
      videoInfo: document.getElementById('videoPreviewInfo').textContent
    }));
    assert.ok(preview.duration >= 1.8 && preview.duration <= 2.2,
      'the exported video duration matches the sum of both scenes');
    assert.ok(preview.width >= 640 && preview.height >= 360 && preview.size > 10000,
      'the exported video has real dimensions and encoded frame data');
    assert.match(preview.audioInfo, /Có 1 track âm thanh/);
    assert.match(preview.videoInfo, /WebM|MP4/);

    const sceneColors = await page.evaluate(async () => {
      const video = document.getElementById('finishedVideo');
      const sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = video.videoWidth;
      sampleCanvas.height = video.videoHeight;
      const sampleContext = sampleCanvas.getContext('2d', { willReadFrequently: true });
      const sample = async time => {
        video.pause();
        await new Promise(resolve => {
          const done = () => resolve();
          video.addEventListener('seeked', done, { once: true });
          video.currentTime = time;
        });
        sampleContext.drawImage(video, 0, 0);
        return Array.from(sampleContext.getImageData(180, 180, 1, 1).data);
      };
      return { first: await sample(.5), second: await sample(1.5) };
    });
    assert.ok(sceneColors.first[0] > sceneColors.first[2] * 1.5,
      'the first scene marker is red in the first half of the export');
    assert.ok(sceneColors.second[2] > sceneColors.second[0] * 1.5,
      'the second scene marker is blue in the second half of the export');

    const playback = await page.evaluate(async () => {
      const video = document.getElementById('finishedVideo');
      video.pause();
      video.currentTime = .05;
      video.muted = false;
      video.volume = 1;
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      const audioContext = new AudioContextClass();
      const source = audioContext.createMediaElementSource(video);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      analyser.connect(audioContext.destination);
      await audioContext.resume();
      await video.play();
      await new Promise(resolve => setTimeout(resolve, 450));
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      const currentTime = video.currentTime;
      video.pause();
      await audioContext.close();
      return { rms, currentTime };
    });
    assert.ok(playback.currentTime > .2, 'the final video actually plays and advances');
    assert.ok(playback.rms > .0005, 'the final video contains audible mixed voice/music samples');
    assert.deepEqual(pageErrors, [], 'the browser pipeline completes without uncaught JavaScript errors');
  } finally {
    await browser.close();
  }
});
