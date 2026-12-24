// Lists the installers this server has. Without any, the page keeps its build instructions.
const NAMES = {
  host: ['OrbitDesk Host for Windows', 'For the PC you want to reach'],
  client: ['OrbitDesk for Windows', 'To connect from. A browser works too'],
};

async function loadDownloads() {
  const box = document.getElementById('downloads');
  try {
    const res = await fetch('/api/downloads');
    const { files = [] } = res.ok ? await res.json() : {};
    for (const f of files) {
      const [name, use] = NAMES[f.kind] || [f.name, ''];
      const about = document.createElement('small');
      about.textContent = [use, `${Math.max(1, Math.round(f.size / 1048576))} MB`].filter(Boolean).join(' · ');
      const label = document.createElement('span');
      label.append(name, about);
      const link = document.createElement('a');
      link.className = f.kind === 'host' ? 'btn btn-primary' : 'btn';
      link.href = f.url;
      link.textContent = 'Download';
      link.setAttribute('aria-label', `Download ${name}`);
      const row = document.createElement('div');
      row.append(label, link);
      box.append(row);
    }
  } catch { /* not served by an OrbitDesk server */ }
}
loadDownloads();
