// background.js — service worker

chrome.runtime.onInstalled.addListener(() => {
  console.log('Table → LaTeX extension installed.');
});
