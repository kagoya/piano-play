// This online-only entry point is deliberately outside the offline file list.
// It never opens IndexedDB or clears user storage.
const el = id => document.getElementById(id);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function version(worker) {
  const channel = new MessageChannel();
  try {
    const reply = new Promise(resolve => { channel.port1.onmessage = e => resolve(e.data); });
    worker.postMessage('piano-version', [channel.port2]);
    return await Promise.race([reply, pause(1200).then(() => 0)]);
  } finally { channel.port1.close(); }
}
async function update() {
  const sw = navigator.serviceWorker;
  if (!sw || !navigator.onLine) throw Error('offline');
  const reg = await sw.register('./sw.js', {scope:'./', updateViaCache:'none'});
  if (reg.active && !reg.installing && !reg.waiting) await reg.update();
  for (let i=0; i<480; i++) {
    if (!reg.installing && !reg.waiting && reg.active?.state === 'activated' && sw.controller === reg.active) {
      const v = await version(sw.controller);
      if (v >= 53) {
        el('result').textContent = 'v' + v + ' を確認しました。MSCZと166曲版を読み込めます。';
        el('enter').hidden = false;
        return;
      }
      if (i>12) throw Error('older');
    }
    await pause(250);
  }
  throw Error('timeout');
}
el('retry').onclick = () => location.reload();
update().catch(() => {
  el('result').textContent = '更新を確認できませんでした。インターネット接続を確かめてから、もう一度お試しください。';
  el('retry').hidden = false;
});
