(() => {
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;display:flex;align-items:center;gap:10px;padding:6px 8px;max-width:calc(100vw - 24px);background:#17212b;color:white;border-radius:14px;font:15px/1.5 system-ui;box-shadow:0 3px 14px #0003';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.style.cssText = 'max-width:360px;overflow-wrap:anywhere;white-space:pre-wrap;font-variant-numeric:tabular-nums';
  const button = document.createElement('button');
  button.type = 'button';
  button.style.cssText = 'flex:none;height:52px;min-width:120px;border:0;border-radius:10px;color:white;font:bold 17px system-ui;cursor:pointer';
  bar.id = 'tab-recorder-controls';
  bar.style.gridTemplateColumns = 'minmax(0,1fr) auto';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'タブ録画');
  status.id = 'tab-recorder-status';
  const extra = document.createElement('div');
  extra.style.cssText = 'display:none;gap:8px;grid-column:1/-1;justify-content:flex-end';
  const pause = button.cloneNode();
  const mark = button.cloneNode();
  function label(control, text) {
    control.textContent = text;
    control.setAttribute('aria-label', text);
  }
  label(mark, 'マーカー追加');
  for (const control of [pause, mark]) control.style.background = '#225988';
  extra.append(pause, mark);
  const retry = button.cloneNode();
  label(retry, 'マーカー保存');
  retry.style.cssText += ';display:none;background:#225988;grid-column:1/-1';
  button.style.justifySelf = 'end';
  const demo = button.cloneNode();
  label(demo, '審査用録画開始');
  demo.style.cssText += ';grid-column:1/-1;background:#225988;padding:0 12px';
  const test = demo.cloneNode();
  label(test, '8秒リハーサル');
  const logo = document.createElement('span');
  logo.style.cssText = 'grid-column:1/-1;font-size:13px';
  logo.setAttribute('role', 'status');
  bar.append(status, button, extra, demo, test, retry, logo);

  // Only inspect the newest sent app mention. Composer icons can be unrelated.
  function checkSentLogo() {
    const links = Array.from(document.querySelectorAll('a[href*="/plugins/plugin_asdk_app_"]'))
      .filter(el => !el.closest('nav, aside, form, [contenteditable="true"], [data-message-author-role="assistant"]'));
    const link = links[links.length - 1];
    const image = link?.querySelector('img') || link?.parentElement?.querySelector(':scope > img');
    const result = !link ? '' : !image ? '確認できません' :
      !image.complete ? '読み込み中' : image.naturalWidth ? '読み込み済み' : '画像エラー';
    const text = result ? '送信済みのアプリ画像：' + result : '';
    if (logo.textContent !== text) {
      logo.textContent = text;
      bar.dataset.appImage = result;
    }
    logo.hidden = !text || bar.dataset.state !== 'idle';
  }
  setInterval(checkSentLogo, 1500);
  document.body.append(bar);
  const state = document.createElement('span');
  state.style.cssText = 'position:fixed;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;pointer-events:none';
  state.setAttribute('role', 'status');
  document.body.append(state);
  const guide = 'このタブでChrome右上の拡張機能（パズルのアイコン）から「ChatGPT タブ録画」を押してください。';
  const readyText = '録画準備OK';
  function readiness(value) {
    bar.dataset.ready = value;
  }
  readiness('unknown');
  function setState(value, text) {
    bar.dataset.state = value;
    logo.hidden = value !== 'idle' || !logo.textContent;
    const ready = value === 'idle' && bar.dataset.ready === 'true' && text !== readyText;
    state.textContent = 'タブ録画状態：' + text + (ready ? '。' + readyText : '');
  }

  let recording;
  let review;
  let previousHidden;
  let edit;
  let hideControls = false;
  let barVisible = true;
  function showBar(visible) {
    barVisible = visible;
    bar.style.display = visible && !hideControls ? 'grid' : 'none';
  }

  async function updateBadge(text) {
    try {
      const result = await chrome.runtime.sendMessage({ type: 'badge', text });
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
    demo.style.display = active ? 'none' : 'block';
    test.style.display = demo.style.display;
    test.disabled = active;
    demo.disabled = active;
    setState(active ? 'recording' : 'idle', active ? '録画中' : text || '待機中');
    extra.style.display = active ? 'flex' : 'none';
    showBar(!active);
    status.textContent = text;
    status.hidden = !text;
    label(button, active ? '録画停止' : '録画開始');
    button.style.background = active ? '#be263c' : '#08765c';
    button.disabled = false;
  }
  display('準備未確認｜右上の拡張アイコンを押してください');

  const pad = n => String(n).padStart(2, '0');
  function download(blob, name) {
    const link = document.createElement('a');
    link.download = name;
    const url = URL.createObjectURL(blob);
    link.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    link.click();
  }

  function save(chunks, date, markers, isReview) {
    const blob = new Blob(chunks, { type: 'video/webm' });
    if (!blob.size) throw new Error('録画データが空です');
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
    const time = [date.getHours(), date.getMinutes(), date.getSeconds()];
    const title = Array.from(document.title.replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, ' ').trim()).slice(0, 48).join('').replace(/[. ]+$/, '') || 'ChatGPT';
    const base = 'rec-' + day.map(pad).join('') + '-' + time.map(pad).join('') + '-' + (isReview || title);
    const parts = [blob];
    if (markers.length) {
      const lines = markers.map(({ms, note}) => {
        const sec = Math.floor(ms / 1000);
        return [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map(pad).join(':')
          + '.' + String(ms % 1000).padStart(3, '0') + '\t' + note;
      });
      const file = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
      retry.onclick = () => download(file, base + '.txt');
      retry.style.display = 'block';
      // EBML Void is skipped by WebM players. The footer locates the UTF-8 notes
      // without loading the entire recording in the local converter.
      const footer = new Uint8Array(12);
      new DataView(footer.buffer).setUint32(0, file.size);
      footer.set(new TextEncoder().encode('TABMARK1'), 4);
      const size = file.size + footer.length;
      if (size >= 0x0fffffff) throw new Error('マーカーデータが大きすぎます');
      const header = new Uint8Array([0xec, 0, 0, 0, 0]);
      new DataView(header.buffer).setUint32(1, 0x10000000 + size);
      parts.push(header, file, footer);
    }
    download(new Blob(parts, { type: 'video/webm' }), base + '.webm');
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

  async function start(isReview = false) {
    demo.disabled = test.disabled = true;
    const rehearsal = isReview === 'rehearsal';
    status.hidden = false;
    retry.style.display = 'none';
    retry.onclick = null;
    setState('countdown', 'カウントダウン中');
    let stream, audio, timer, failure, feedback, cutoff;
    const hover = new AbortController();
    const release = () => {
      if (review) {
        review.end();
        review = undefined;
        hideControls = previousHidden;
      }
      hover.abort();
      clearInterval(timer);
      stream?.getTracks().forEach(track => track.stop());
      audio?.close().catch(error => { status.textContent += '\n' + error; });
      clearTimeout(feedback);
      clearTimeout(cutoff);
      updateBadge('');
      edit = undefined;
      recording = undefined;
    };
    try {
      if (isReview) {
        previousHidden = hideControls;
        review = createReview(bar);
        setState('checking', '画像確認中');
        status.textContent = '画像確認中';
        await review.begin();
      }
      for (let n = 3; n > 0; n--) {
        setState('countdown', '録画開始まで ' + n + '秒');
        status.textContent = '録画開始まで ' + n + '秒' + (isReview ? '｜F8 で停止' : '');
        updateBadge(String(n));
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      if (review) {
        const { broken, pending } = review.inspect();
        if (broken || pending) {
          throw new Error('録画を開始できません。画像エラー' + broken + '件、読込中' + pending + '件。画像を確認して再試行してください。');
        }
        hideControls = true;
      }
      status.textContent = '準備中';
      setState('preparing', '準備中');
      const result = await chrome.runtime.sendMessage({ type: 'record' });
      if (!result?.streamId) {
        readiness('false');
        const reason = result?.error || '録画用IDを取得できません';
        const hint = /not been invoked|activeTab|permission/i.test(reason)
          ? 'このタブの録画許可を確認できません。' + guide + '\n「録画準備OK」が出たら、もう一度開始してください。'
          : '録画を開始できません。他の録画が実行中でないか確認してください。';
        throw new Error(hint + '\n詳細：' + reason);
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
      const markers = [];
      let manual = 0;
      let previousBroken = 0;
      let started = performance.now();
      let elapsed = 0;
      const position = () => elapsed + (recorder.state === 'recording' ? performance.now() - started : 0);
      const badge = () => updateBadge(recorder.state === 'paused' ? 'II' : 'REC');
      function updateTime() {
        if (recorder.state === 'inactive') return;
        if (review && recorder.state === 'recording') {
          const count = Number(bar.dataset.brokenImages || 0);
          if (count > previousBroken) {
            markers.push({ms: Math.floor(position()), note: '画像エラー ' + count + '件'});
          }
          previousBroken = count;
        }
        const seconds = Math.floor(position() / 1000);
        status.textContent = (recorder.state === 'paused' ? '一時停止中 ' : '録画中 ')
          + pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
          + (markers.length ? '  🚩' + markers.length : '');
      }
      edit = command => {
        if (button.disabled || recorder.state === 'inactive') return;
        clearTimeout(feedback);
        if (command === 'add-marker') {
          markers.push({ms: Math.floor(position()), note: 'マーカー ' + (++manual)});
          setState(recorder.state, (recorder.state === 'paused' ? '一時停止中' : '録画中') + ' マーカー' + markers.length + '件');
          updateBadge('M');
          feedback = setTimeout(badge, 700);
        } else if (!rehearsal) {
          if (recorder.state === 'recording') {
            const at = position();
            recorder.pause();
            elapsed = at;
          } else {
            recorder.resume();
            started = performance.now();
          }
          setState(recorder.state, recorder.state === 'paused' ? '一時停止中' : '録画中');
          label(pause, recorder.state === 'paused' ? '録画再開' : '一時停止');
          badge();
          showBar(false);
        }
        updateTime();
      };
      const options = { capture: true, signal: hover.signal };
      window.addEventListener('mousemove', event => {
        if (hideControls) return;
        const inside = bar.contains(event.target) ||
          (event.clientX >= window.innerWidth - 300 && event.clientY < 140);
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
          save(chunks, date, markers, isReview);
          display(failure || ('保存しました' + (markers.length ? '（マーカー' + markers.length + '件）' : '')));
        } catch (error) {
          hideControls = false;
          display([failure, String(error)].filter(Boolean).join('\n'));
        }
      };
      stream.getVideoTracks()[0].onended = () => {
        if (recorder.state !== 'inactive') recorder.stop();
      };
      recorder.start(1000);
      readiness('true');
      recording = recorder;
      if (rehearsal) {
        cutoff = setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop();
        }, 8000);
      }
      pause.disabled = rehearsal;
      started = performance.now();
      label(pause, '一時停止');
      badge();
      display('録画中 00:00', true);
      timer = setInterval(updateTime, 250);
    } catch (error) {
      release();
      hideControls = false;
      if (error.name === 'NotAllowedError') {
        readiness('false');
        display(guide + '\n詳細：' + error);
      } else {
        display(error.message || String(error));
      }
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

  function beginReview(event) {
    if (!event.isTrusted || recording || button.disabled) return;
    button.disabled = true;
    start(event.currentTarget === test ? 'rehearsal' : 'review');
  }
  demo.addEventListener('click', beginReview);
  test.addEventListener('click', beginReview);
  // Page-level keys for automation clients unable to send browser shortcuts.
  window.addEventListener('keydown', event => {
    if (!recording || !event.isTrusted || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || !['F8', 'F9', 'F10'].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.key === 'F8') toggleRecording();
    else edit?.(event.key === 'F9' ? 'toggle-pause' : 'add-marker');
  }, true);
  button.addEventListener('click', toggleRecording);
  pause.addEventListener('click', () => edit?.('toggle-pause'));
  mark.addEventListener('click', () => edit?.('add-marker'));
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (location.origin !== 'https://chatgpt.com') return;
    if (message?.type === 'action-invoked') {
      if (recording && !button.disabled) {
        hideControls = false;
        showBar(true);
      } else if (!button.disabled) {
        readiness('true');
        display(readyText);
      }
      reply(true);
      return;
    }
    if (message?.type === 'toggle-pause' || message?.type === 'add-marker') {
      reply(true);
      edit?.(message.type);
      return;
    }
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
