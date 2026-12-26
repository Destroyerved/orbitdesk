// The buttons lead to the newest release on GitHub. Files that this server has itself come from here instead.
async function useOwnDownloads() {
  try {
    const res = await fetch('/api/downloads');
    const { files = [] } = res.ok ? await res.json() : {};
    for (const f of files) {
      const link = document.querySelector(`[data-get="${f.kind}.${f.name.split('.').pop().toLowerCase()}"]`);
      if (link) link.href = f.url;
    }
  } catch { /* not served by an OrbitDesk server */ }
}
useOwnDownloads();
