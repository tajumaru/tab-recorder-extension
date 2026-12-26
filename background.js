// Clicking the action grants access to this tab. Recording starts only in the page.
chrome.action.onClicked.addListener(() => {});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const id = sender.tab?.id;
  if (message?.type !== 'record' || sender.frameId !== 0 ||
      sender.origin !== 'https://chatgpt.com' || !Number.isInteger(id)) return;

  chrome.tabCapture.getMediaStreamId({ targetTabId: id, consumerTabId: id }, streamId => {
    const error = chrome.runtime.lastError?.message;
    reply(error ? { error } : { streamId });
  });
  return true;
});
