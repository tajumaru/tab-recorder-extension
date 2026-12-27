// Runs in Chrome's isolated extension world. No conversation text is stored.
function createReview(controls) {
  const profile = [
    '#stage-slideover-sidebar', '#stage-sidebar-tiny-bar',
    '[data-testid="accounts-profile-button"]', '[data-testid="profile-button"]',
    'nav[aria-label*="履歴"]', 'nav[aria-label*="Chat history"]',
    'body:not(:has([data-message-author-role])) main h1',
    'body:not(:has([data-message-author-role])) main h2',
    'body:not(:has([data-message-author-role])) main [data-testid="welcome-message"]',
    '[data-testid="sidebar"]', 'a[href^="/c/"]:not(main a)'
  ].join(',');
  const style = document.createElement('style');
  style.textContent = profile + '{opacity:0!important;pointer-events:none!important}' +
    '::highlight(recorder-private){background-color:#42474f!important;color:#42474f!important}';
  const info = document.createElement('span');
  info.setAttribute('role', 'status');
  info.style.cssText = 'position:fixed;width:1px;height:1px;clip-path:inset(50%);pointer-events:none;overflow:hidden';
  const privateText = new Highlight();
  const pattern = /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)(?:0[789]0[-ー ]?\d{4}[-ー ]?\d{4}|0\d{1,4}-\d{1,4}-\d{4})(?!\d)/gi;
  let timer, last, changedAt, frame;
  function mask() {
    frame = 0;
    privateText.clear();
    const emptyChat = !document.querySelector('[data-message-author-role]');
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      if (node.parentElement.closest('script,style,noscript') || controls.contains(node)) continue;
      if (emptyChat && /さん[、！!。]|お会いできて|welcome back|good to see you/i.test(node.data)) {
        const range = new Range();
        range.selectNodeContents(node.parentElement);
        privateText.add(range);
        continue;
      }
      if (!node.data.includes('@') && !node.data.includes('0')) continue;
      for (const match of node.data.matchAll(pattern)) {
        const range = new Range();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        privateText.add(range);
      }
    }
  }
  const observer = new MutationObserver(records => {
    if (!frame && records.some(r => !controls.contains(r.target) && !info.contains(r.target))) {
      frame = requestAnimationFrame(mask);
    }
  });
  function images() {
    let broken = 0, pending = 0;
    for (const image of document.images) {
      if (image.closest(profile) || !(image.currentSrc || image.getAttribute('src') || image.srcset)) continue;
      const rect = image.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight ||
          rect.right <= 0 || rect.left >= innerWidth || !image.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue;
      if (!image.complete) pending++;
      else if (!image.naturalWidth) broken++;
    }
    return { broken, pending };
  }
  function inspect() {
    const turns = document.querySelectorAll('[data-message-author-role]');
    const turn = turns[turns.length - 1];
    const busy = document.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="生成を停止"]');
    const text = turn?.textContent || '';
    if (busy || !last || turn !== last.turn || last.text !== text) changedAt = performance.now();
    last = { turn, text };
    const answer = busy ? '回答中' : !turn ? '待機中' :
      turn.dataset.messageAuthorRole !== 'assistant' || !text.trim() ? '回答待ち' :
      performance.now() - changedAt >= 2500 ? '回答完了の目安' : '回答確認中';
    const { broken, pending } = images();
    const message = answer + '、画像エラー' + broken + '件、読込中' + pending + '件';
    if (info.textContent !== message) {
      info.textContent = message;
      controls.dataset.answer = answer;
      controls.dataset.brokenImages = String(broken);
    }
    return { broken, pending };
  }
  return {
    async begin() {
      document.head.append(style);
      document.body.append(info);
      CSS.highlights.set('recorder-private', privateText);
      mask();
      observer.observe(document.body, { childList:true, characterData:true, subtree:true });
      let result = inspect();
      for (let i = 0; result.pending && i < 10; i++) {
        await new Promise(resolve => setTimeout(resolve, 300));
        result = inspect();
      }
      timer = setInterval(inspect, 500);
      return result;
    },
    inspect,
    end() {
      clearInterval(timer);
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
      last = undefined;
      privateText.clear();
      CSS.highlights.delete('recorder-private');
      style.remove();
      info.remove();
      delete controls.dataset.answer;
      delete controls.dataset.brokenImages;
    }
  };
}
