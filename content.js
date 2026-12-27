(() => {
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;display:flex;align-items:center;gap:10px;padding:6px 8px;max-width:calc(100vw - 24px);background:#17212b;color:white;border-radius:14px;font:15px/1.5 system-ui;box-shadow:0 3px 14px #0003';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.style.cssText = 'max-width:360px;overflow-wrap:anywhere;white-space:pre-wrap;font-variant-numeric:tabular-nums';
  const button = document.createElement('button');
  button.type = 'button';
  button.style.cssText = 'flex:none;height:52px;min-width:120px;border:0;border-radius:10px;color:white;font:bold 17px system-ui;cursor:pointer';
  bar.append(status, button);
  document.body.append(bar);

  let recording;
  let hideControls = false;
  let barVisible = true;
  function showBar(visible) {
    barVisible = visible;
    bar.style.display = visible && !hideControls ? 'flex' : 'none';
  }

  async function updateBadge(active) {
    try {
      const result = await chrome.runtime.sendMessage({ type: 'badge', active });
      if (result?.error) throw new Error(result.error);
    } catch (error) {
      console.error(error);
      button.title = String(error);
      if (!recording) {
        hideControls = false;
        status.textContent += '\n' + error;
        showBar(true);
      }
    }
  }

  function display(text, active = false) {
    showBar(!active);
    status.textContent = text;
    status.hidden = !text;
    const label = active ? '録画停止' : '録画開始';
    button.textContent = label;
    button.setAttribute('aria-label', label);
    button.style.background = active ? '#be263c' : '#08765c';
    button.disabled = false;
  }
  display('');

  const pad = n => String(n).padStart(2, '0');
  function save(chunks, date) {
    const blob = new Blob(chunks, { type: 'video/webm' });
    if (!blob.size) throw new Error('録画データが空です');
    const link = document.createElement('a');
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
    const time = [date.getHours(), date.getMinutes(), date.getSeconds()];
    link.download = 'rec-' + day.map(pad).join('') + '-' + time.map(pad).join('') + '.webm';
    const url = URL.createObjectURL(blob);
    link.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    link.click();
  }

  function createRecorder(stream) {
    const errors = [];
    for (const mimeType of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) {
      try {
        if (!MediaRecorder.isTypeSupported(mimeType)) {
          errors.push(mimeType + ' は未対応です');
          continue;
        }
        return new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5000000 });
      } catch (error) {
        errors.push(String(error));
      }
    }
    throw new Error(errors.join('\n'));
  }

  async function start() {
    status.hidden = false;
    status.textContent = '準備中';
    let stream, audio, timer, failure;
    const hover = new AbortController();
    const release = () => {
      hover.abort();
      clearInterval(timer);
      stream?.getTracks().forEach(track => track.stop());
      audio?.close().catch(error => { status.textContent += '\n' + error; });
      if (recording) updateBadge(false);
      recording = undefined;
    };
    try {
      const result = await chrome.runtime.sendMessage({ type: 'record' });
      if (!result?.streamId) {
        throw new Error((result?.error || '録画用IDを取得できません') +
          '\nこのタブで拡張アイコンを押してから再試行してください。');
      }
      // Hide before capture so the first frame does not include the controls.
      showBar(false);
      const mandatory = { chromeMediaSource: 'tab', chromeMediaSourceId: result.streamId };
      stream = await navigator.mediaDevices.getUserMedia({
        video: { mandatory }, audio: { mandatory }
      });
      // Tab capture silences local playback. Restore it for the listener.
      audio = new AudioContext();
      audio.createMediaStreamSource(stream).connect(audio.destination);
      const recorder = createRecorder(stream);
      const chunks = [];
      const date = new Date();
      const started = performance.now();
      function updateTime() {
        const seconds = Math.floor((performance.now() - started) / 1000);
        status.textContent = '録画中 ' + pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
      }
      const options = { capture: true, signal: hover.signal };
      window.addEventListener('mousemove', event => {
        if (hideControls) return;
        const inside = event.clientX >= window.innerWidth - 300 && event.clientY < 100;
        if (inside && bar.style.display === 'none') updateTime();
        showBar(inside);
      }, options);
      document.documentElement.addEventListener('mouseleave', () => showBar(false), {
        signal: hover.signal
      });
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onerror = event => {
        hideControls = false;
        hover.abort();
        clearInterval(timer);
        showBar(true);
        failure = String(event.error);
        status.textContent = failure;
      };
      recorder.onstop = () => {
        release();
        try {
          save(chunks, date);
          display(failure || '保存しました');
        } catch (error) {
          hideControls = false;
          display([failure, String(error)].filter(Boolean).join('\n'));
        }
      };
      stream.getVideoTracks()[0].onended = () => {
        if (recorder.state === 'recording') recorder.stop();
      };
      recorder.start(1000);
      recording = recorder;
      updateBadge(true);
      display('録画中 00:00', true);
      timer = setInterval(updateTime, 1000);
    } catch (error) {
      release();
      hideControls = false;
      display(String(error));
    }
  }

  function toggleRecording() {
    if (button.disabled) return;
    button.disabled = true;
    if (!recording) return start();
    try {
      recording.stop();
    } catch (error) {
      hideControls = false;
      display(String(error), true);
      showBar(true);
    }
  }

  button.addEventListener('click', toggleRecording);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (location.origin !== 'https://chatgpt.com') return;
    if (message?.type === 'toggle-controls') {
      hideControls = !hideControls;
      showBar(recording ? !hideControls : barVisible);
      reply(true);
      return;
    }
    if (message?.type !== 'toggle-recording') return;
    reply(true);
    toggleRecording();
  });
})();
