// Clicking the action grants access to this tab. Recording starts only in the page.
chrome.action.onClicked.addListener(() => {});

chrome.commands.onCommand.addListener((command, tab) => {
  if (!['toggle-recording', 'toggle-controls', 'toggle-pause', 'add-marker'].includes(command) ||
      !tab?.active || !Number.isInteger(tab.id)) return;
  // Without tabs permission the URL may be unavailable. Only ChatGPT has a receiver.
  if (tab.url && !tab.url.startsWith('https://chatgpt.com/')) return;
  chrome.tabs.sendMessage(tab.id, { type: command }, { frameId: 0 }).catch(error => {
    if (!error.message.includes('Receiving end does not exist')) console.error(error);
  });
});

// Also clear the badge if the page disappears before MediaRecorder stops.
chrome.tabCapture.onStatusChanged.addListener(({ tabId, status }) => {
  if (status === 'stopped' || status === 'error') {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(error => {
      if (!error.message.includes('No tab with id')) console.error(error);
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const id = sender.tab?.id;
  if (sender.frameId !== 0 ||
      sender.origin !== 'https://chatgpt.com' || !Number.isInteger(id)) return;
  if (message?.type === 'badge') {
    const text = ['', '1', '2', '3', 'REC', 'II', 'M'].includes(message.text) ? message.text : '';
    Promise.all([
      chrome.action.setBadgeBackgroundColor({ tabId: id, color: text === 'REC' ? '#c00020' : '#155693' }),
      chrome.action.setBadgeText({ tabId: id, text })
    ]).then(() => reply({}), error => reply({ error: String(error) }));
    return true;
  }
  if (message?.type !== 'record') return;

  chrome.tabCapture.getMediaStreamId({ targetTabId: id, consumerTabId: id }, streamId => {
    const error = chrome.runtime.lastError?.message;
    reply(error ? { error } : { streamId });
  });
  return true;
});
